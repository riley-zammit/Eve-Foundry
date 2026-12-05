import {
    DEFAULT_MODEL,
    ORCHESTRATOR_SLOT,
    PLUGINS,
    referencesNoteFor,
    RUN_CODE_SKILL,
    RUN_CODE_TOOL,
    type AgentConfig,
    type PrebuiltTool,
    type ServiceId,
    type ToolGate,
} from "@foundry/factory";
import { defineAgent, defineDynamic, type DynamicModelContext } from "eve";
import type { SessionContext } from "eve/context";
import { defineInstructions, defineDynamic as defineDynamicInstructions } from "eve/instructions";
import { defineSkill, defineDynamic as defineDynamicSkills } from "eve/skills";
import { defineDynamic as defineDynamicTools, defineTool, type ToolDefinition } from "eve/tools";
import type { ApprovalPolicy } from "eve/tools/approval";
import webFetch from "eve/tools/web_fetch";
import { browserToolEntries } from "./plugins/browser";
import { decideTool } from "./prebuilt/decide";
import { reviewedRunApproval, runPolicy } from "./gates";
import { gmailTools } from "./services/gmail";
import { googleApi } from "./services/google-api";
import { calendarTools } from "./services/google-calendar";
import { sheetsTools } from "./services/google-sheets";
import { withLongResults } from "./long-results";
import { isVisibleMcp, mcpToolEntries } from "./mcp-tools";
import { generateImageTool, generateVideoTool } from "./prebuilt/media";
import { cliTool } from "./plugins/cli";
import { reviewedDecide, reviewedGenerateImage, reviewedGenerateVideo } from "./prebuilt/reviewed-tools";
import { runCodeTool } from "./run-code";
import { webSearchTool } from "./plugins/web-search";

// Every catalog template needs an entry here, or typecheck fails. `tool` takes the library tool's
// model for templates that call one. `reviewed` is the workflow version used when a person accepts the
// result after it runs; its step reads the model itself.
const PREBUILT_TOOL_DEFS = {
    decide: {
        tool: (model: string | null) => decideTool(model),
        reviewed: reviewedDecide,
    },
    generate_image: {
        tool: (model: string | null) => generateImageTool(model),
        reviewed: reviewedGenerateImage,
    },
    generate_video: {
        tool: (model: string | null) => generateVideoTool(model),
        reviewed: reviewedGenerateVideo,
    },
} satisfies Record<PrebuiltTool, unknown>;

// The Web Search plugin's tools, under the names its catalog entry lists.
const WEB_SEARCH_TOOLS = {
    web_search: webSearchTool,
    web_fetch: webFetch,
};

// Every service needs an entry here too. Each one's tools call its API with the connection's sign-in.
const SERVICE_TOOL_DEFS = {
    gmail: gmailTools,
    "google-calendar": calendarTools,
    "google-sheets": sheetsTools,
} satisfies Record<ServiceId, unknown>;

// Every factory runs on this one agent. The eve channel pins the session's factory into
// the initiator's auth attributes; each dynamic file below rebuilds that factory's agent.

// Each file passes its agent's slot: 0 is the orchestrator, 1-3 are agent/subagents/subagent_N.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- takes any built-in tool
function withRunApproval<T extends ToolDefinition<any, any>>(tool: T, gate: ToolGate, name: string) {
    if (gate.run === "never") {
        return tool;
    }
    return defineTool({
        ...tool,
        approval: runPolicy(gate, name),
    } as T);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- takes any built-in tool
function withDescription<T extends ToolDefinition<any, any>>(tool: T, description: string) {
    return defineTool({
        ...tool,
        description,
    } as T);
}

export function factoryIdOf(ctx: { session: Pick<SessionContext["session"], "auth"> }) {
    const factoryId = ctx.session.auth.initiator?.attributes.factoryId;
    if (typeof factoryId !== "string") {
        return null;
    }
    // A place can be linked to another factory while its old threads keep their sessions. A message
    // routed to the new factory mustn't run the old one.
    const turnFactoryId = ctx.session.auth.current?.attributes.factoryId;
    if (typeof turnFactoryId === "string" && turnFactoryId !== factoryId) {
        return null;
    }
    return factoryId;
}

// Loads the factory once per turn, so builder edits apply from the next turn on.
async function loadAgentConfig(ctx: DynamicModelContext, slot: number) {
    const factoryId = factoryIdOf(ctx);
    if (!factoryId) {
        return null;
    }
    const agents = await ctx.memo(["factory", factoryId, ctx.turn?.id ?? null], async () => {
        const { loadFactoryConfig } = await import("@foundry/factory/db");
        return loadFactoryConfig(factoryId);
    });
    return agents.find((agent) => agent.slot === slot) ?? null;
}

// OpenAI models only stream readable reasoning when asked for a summary. The builder's
// Advanced tab shows it. Other providers ignore the option.
const MODEL_OPTIONS = {
    providerOptions: {
        openai: { reasoningSummary: "auto" },
    },
};

export function factoryModel() {
    return defineDynamic(async (ctx: DynamicModelContext) => {
        // UI tests run every factory on a deterministic model, so no turn calls a provider.
        if (process.env.FOUNDRY_E2E === "1") {
            const { mockModel } = await import("eve/evals");
            const { e2eReply, E2E_CONTEXT_WINDOW_TOKENS } = await import("./e2e-model");
            return {
                model: mockModel(e2eReply),
                modelContextWindowTokens: E2E_CONTEXT_WINDOW_TOKENS,
                modelOptions: MODEL_OPTIONS,
            };
        }
        const agent = await loadAgentConfig(ctx, ORCHESTRATOR_SLOT);
        return {
            model: agent?.model || DEFAULT_MODEL,
            modelOptions: MODEL_OPTIONS,
        };
    });
}

export function factorySubagent(slot: number) {
    return defineDynamic(async (ctx) => {
        const agent = await loadAgentConfig(ctx, slot);
        if (!agent) {
            return null;
        }
        return defineAgent({
            description: `${agent.name}: ${agent.description}`,
            model: agent.model || DEFAULT_MODEL,
            modelOptions: MODEL_OPTIONS,
        });
    });
}

export function factoryInstructions(slot: number) {
    return defineDynamicInstructions(async (ctx) => {
        const agent = await loadAgentConfig(ctx, slot);
        if (!agent) {
            return null;
        }
        const sections = [agent.instructions, connectionsNote(agent), referencesNote(agent)];
        const content = sections.filter(Boolean).join("\n\n");
        if (!content) {
            return null;
        }
        return defineInstructions({ content });
    });
}

// MCP tools are deferred, so the model learns which connections it has from here.
function connectionsNote(agent: AgentConfig) {
    const visible = agent.mcps.filter(isVisibleMcp);
    if (visible.length === 0) {
        return "";
    }
    const names = visible.map((mcp) => mcp.name);
    return `## Connections\nYou're connected to ${names.join(", ")}. Their tools aren't in your tool list: find them with eve__search, then call them with eve__tool.`;
}

function referencesNote(agent: AgentConfig) {
    const skillContents = agent.skills.map((skill) => skill.content);
    return referencesNoteFor([agent.instructions, ...skillContents]);
}

// A plugin skill comes after the factory's own skills, so it wins a name clash. Every agent can
// run code, so every agent gets its skill.
export function factorySkills(slot: number) {
    return defineDynamicSkills(async (ctx) => {
        const agent = await loadAgentConfig(ctx, slot);
        if (!agent) {
            return null;
        }
        const pluginSkills = agent.plugins.flatMap((pluginId) => PLUGINS[pluginId].skills);
        const skills = [...agent.skills, ...pluginSkills, RUN_CODE_SKILL];
        const skillEntries = skills.map((skill) => [
            skill.name,
            defineSkill({
                description: skill.description,
                content: skill.content,
            }),
        ]);
        return Object.fromEntries(skillEntries);
    });
}

export function factoryTools(slot: number) {
    return defineDynamicTools(async (ctx) => {
        const factoryId = factoryIdOf(ctx);
        const agent = await loadAgentConfig(ctx, slot);
        if (!factoryId || !agent) {
            return null;
        }
        // A library tool runs its template's code under its own name, description, model, and gate.
        const libraryEntries = agent.tools.map(({ id, name, template, description, model }) => {
            const gate = gateFor(agent.toolGates, id);
            const { tool, reviewed } = PREBUILT_TOOL_DEFS[template];
            if (gate.result === "always") {
                // The spread keeps eve's workflow brand and entry point, so every tool made from a
                // template runs its one compiled workflow. The gate is read when the call starts,
                // never in the workflow.
                const approval: ApprovalPolicy = (ctx) => reviewedRunApproval(ctx, id);
                const configuredReviewed = {
                    ...reviewed,
                    description,
                    approval,
                };
                return [name, configuredReviewed] as const;
            }
            const described = withDescription(tool(model), description);
            return [name, withRunApproval(described, gate, name)] as const;
        });
        // Plugin tools only pause before they run; there's no reviewed version yet.
        const cliTools = agent.plugins.flatMap((pluginId) => {
            const { clis } = PLUGINS[pluginId];
            return clis.map((cli) => [cli.name, cliTool(cli, pluginId, factoryId)] as const);
        });
        const webTools = agent.plugins.includes("web_search") ? Object.entries(WEB_SEARCH_TOOLS) : [];
        const browserTools = agent.plugins.includes("browser") ? await browserToolEntries(PLUGINS.browser.tools) : [];
        const pluginTools = [...cliTools, ...webTools, ...browserTools];
        const pluginEntries = pluginTools.map(([name, tool]) => {
            const gate = gateFor(agent.toolGates, name);
            return [name, withRunApproval(tool, gate, name)] as const;
        });
        // It reaches only package mirrors and works only on sandbox files, so it never asks.
        const codeEntry = [RUN_CODE_TOOL, runCodeTool] as const;
        const serviceEntries = agent.services.flatMap((connection) => serviceToolEntries(factoryId, connection, agent.toolGates));
        const visibleMcps = agent.mcps.filter(isVisibleMcp);
        const mcpLists = await Promise.all(visibleMcps.map((mcp) => mcpToolEntries(ctx, factoryId, mcp)));
        const mcpEntries = mcpLists.flat().map(({ name, tool, gateKey }) => {
            if (!gateKey) {
                return [name, tool] as const;
            }
            const gate = gateFor(agent.toolGates, gateKey);
            return [name, withRunApproval(tool, gate, name)] as const;
        });
        const toolEntries = [codeEntry, ...libraryEntries, ...pluginEntries, ...serviceEntries, ...mcpEntries];
        return Object.fromEntries(toolEntries);
    });
}

// A service connection's tools, named and gated like an MCP server's: `<connection>__<tool>`, with
// the gate keyed `connectionId:tool`. Unlike MCP tools, they're always listed.
function serviceToolEntries(factoryId: string, connection: AgentConfig["services"][number], gates: Record<string, ToolGate>) {
    const google = googleApi(factoryId, connection);
    const tools = SERVICE_TOOL_DEFS[connection.service](google);
    const allowed = Object.entries(tools).filter(([tool]) => connection.allowedTools === null || connection.allowedTools.includes(tool));
    return allowed.map(([tool, definition]) => {
        const name = `${connection.name}__${tool}`;
        const gate = gateFor(gates, `${connection.id}:${tool}`);
        const fitted = withLongResults(definition);
        return [name, withRunApproval(fitted, gate, name)] as const;
    });
}

function gateFor(gates: Record<string, ToolGate>, toolKey: string): ToolGate {
    return gates[toolKey] ?? {
        run: "never",
        result: "never",
        criterion: "",
    };
}
