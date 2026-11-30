import type { AgentConfig } from "@foundry/factory";
import type { McpCallResult, McpServerTool } from "@foundry/factory/mcp";
import type { DynamicModelContext } from "eve";
import type { JsonObject } from "eve/events";
import { defineTool, toolOutput, toolOutputPart, type ToolContext, type ToolDefinition } from "eve/tools";
import { fitResult } from "./long-results";

// MCP connections become tools of our own instead of eve connections, because eve has no hook
// for a connection tool's result, and long results have to be cut and saved like every other
// tool's. They keep eve's names, `<connection>__<tool>`, and stay out of the tool list until the
// model finds them with eve__search.

type Mcp = AgentConfig["mcps"][number];

type McpImage = {
    mediaType: string;
    base64: string;
};

// Model-facing tool names: ASCII letters, digits, `_` and `-`, up to 64 characters.
const MAX_TOOL_NAME_LENGTH = 64;

export type McpToolEntry = {
    name: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each tool has its own input and output
    tool: ToolDefinition<any, any>;
    // The gate's key, or null for a server that couldn't list its tools.
    gateKey: string | null;
};

// An empty allow list exposes nothing, so the connection stays off until a tool is added back.
export function isVisibleMcp(mcp: Mcp) {
    return mcp.allowedTools === null || mcp.allowedTools.length > 0;
}

// Listed once per turn, so tools a server adds show up on the next message.
export async function mcpToolEntries(ctx: DynamicModelContext, factoryId: string, mcp: Mcp): Promise<McpToolEntry[]> {
    const listing = await ctx.memo(["mcp-tools", factoryId, mcp.id, mcp.url, mcp.signedInAt, ctx.turn?.id ?? null], () => listTools(factoryId, mcp));
    if ("error" in listing) {
        return [unavailableEntry(mcp, listing.error)];
    }
    const allowed = listing.tools.filter((tool) => mcp.allowedTools === null || mcp.allowedTools.includes(tool.name));
    const entries: McpToolEntry[] = [];
    for (const serverTool of allowed) {
        const toolSlug = serverTool.name.replace(/[^\w-]+/g, "_");
        const name = `${mcp.name}__${toolSlug}`;
        const isTaken = entries.some((entry) => entry.name === name);
        if (name.length > MAX_TOOL_NAME_LENGTH || isTaken) {
            continue;
        }
        entries.push({
            name,
            tool: mcpTool(factoryId, mcp, serverTool),
            gateKey: `${mcp.id}:${serverTool.name}`,
        });
    }
    return entries;
}

async function listTools(factoryId: string, mcp: Mcp): Promise<{ tools: McpServerTool[] } | { error: string }> {
    const { listMcpServerTools, McpUnauthorizedError } = await import("@foundry/factory/mcp");
    try {
        const { headers, keys } = await keyHeaders(factoryId, mcp);
        const token = await mcpToken(factoryId, mcp);
        try {
            const tools = await listMcpServerTools(mcp.url, withToken(headers, token));
            return { tools };
        } catch (error) {
            if (error instanceof McpUnauthorizedError) {
                return { error: refusedMessage(mcp, keys) };
            }
            throw error;
        }
    } catch (error) {
        const message = error instanceof Error ? error.message : "Its tools couldn't be listed.";
        return { error: message };
    }
}

function mcpTool(factoryId: string, mcp: Mcp, serverTool: McpServerTool) {
    return defineTool({
        description: serverTool.description || `${serverTool.name} from ${mcp.name}.`,
        // The server's JSON Schema, sent to the model as is.
        inputSchema: serverTool.inputSchema as JsonObject,
        deferred: true,
        async execute(input: Record<string, unknown>, ctx: ToolContext) {
            const result = await callWithSignIn(factoryId, mcp, serverTool.name, input, ctx.abortSignal);
            const { value, images } = mcpToolOutput(result);
            const content = await fitResult(value, ctx);
            return {
                content,
                images,
            };
        },
        toModelOutput(output: { content: unknown; images: McpImage[] }) {
            const text = typeof output.content === "string" ? output.content : JSON.stringify(output.content);
            if (output.images.length === 0) {
                return typeof output.content === "string" ? toolOutput.text(text) : toolOutput.json(output.content);
            }
            const imageParts = output.images.map((image) => toolOutputPart.file(image.base64, { mediaType: image.mediaType }));
            return toolOutput.content([toolOutputPart.text(text), ...imageParts]);
        },
    });
}

// Stands in for a server whose tools couldn't be listed, so the model can say what's wrong.
function unavailableEntry(mcp: Mcp, error: string): McpToolEntry {
    const tool = defineTool({
        description: `${mcp.name} (MCP server). Its tools couldn't be listed: ${error}`,
        inputSchema: {
            type: "object",
            properties: {},
        },
        deferred: true,
        async execute(): Promise<string> {
            throw new Error(`${mcp.name} isn't available: ${error}`);
        },
    });
    return {
        name: mcp.name,
        tool,
        gateKey: null,
    };
}

// What eve did with a connection's result: structured content when the server sends it, else
// its text, parsed as JSON when it is JSON. Images go to the model as files.
export function mcpToolOutput(result: McpCallResult) {
    const blocks = result.content.filter(isRecord);
    const texts = blocks.flatMap(blockText);
    const text = texts.join("\n");
    if (result.isError) {
        throw new Error(text || "The tool failed.");
    }
    const images = blocks.flatMap(blockImage);
    const value = result.structuredContent ?? parseJson(text) ?? text;
    return {
        value,
        images,
    };
}

function blockText(block: Record<string, unknown>) {
    if (block.type === "text" && typeof block.text === "string") {
        return [block.text];
    }
    if (block.type === "resource" && isRecord(block.resource) && typeof block.resource.text === "string") {
        return [block.resource.text];
    }
    if (block.type === "resource_link" && typeof block.uri === "string") {
        return [`Link: ${block.uri}`];
    }
    return [];
}

function blockImage(block: Record<string, unknown>): McpImage[] {
    if (block.type !== "image" || typeof block.data !== "string" || typeof block.mimeType !== "string") {
        return [];
    }
    return [
        {
            mediaType: block.mimeType,
            base64: block.data,
        },
    ];
}

function parseJson(text: string): unknown {
    const trimmed = text.trim();
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
        return null;
    }
    try {
        return JSON.parse(trimmed);
    } catch {
        return null;
    }
}

// A rejected token gets one retry with a fresh one, as eve's connections did.
async function callWithSignIn(factoryId: string, mcp: Mcp, toolName: string, input: Record<string, unknown>, signal: AbortSignal) {
    const { callMcpServerTool, McpUnauthorizedError } = await import("@foundry/factory/mcp");
    const { headers, keys } = await keyHeaders(factoryId, mcp);
    const token = await mcpToken(factoryId, mcp);
    try {
        return await callMcpServerTool(mcp.url, withToken(headers, token), toolName, input, signal);
    } catch (error) {
        if (!(error instanceof McpUnauthorizedError)) {
            throw error;
        }
        if (!token) {
            throw new Error(refusedMessage(mcp, keys));
        }
    }
    const { forgetConnectionToken } = await import("@foundry/factory/auth");
    await forgetConnectionToken(factoryId, mcp.id).catch(() => undefined);
    const freshToken = await mcpToken(factoryId, mcp);
    try {
        return await callMcpServerTool(mcp.url, withToken(headers, freshToken), toolName, input, signal);
    } catch (error) {
        if (error instanceof McpUnauthorizedError) {
            throw new Error(signedOutMessage(mcp));
        }
        throw error;
    }
}

// The connection's own headers, with its API keys filled in. Read for each request, like tokens,
// and never memoized.
async function keyHeaders(factoryId: string, mcp: Mcp) {
    const { loadConnectionHeaders } = await import("@foundry/factory/secrets");
    const { headers, keys, missing } = await loadConnectionHeaders({
        factoryId,
        connectionId: mcp.id,
        url: mcp.url,
    });
    if (missing.length > 0) {
        throw new Error(`${mcp.name} needs ${missing.join(" and ")}. Someone needs to set it on the connection in the Foundry builder.`);
    }
    return {
        headers,
        keys,
    };
}

// A sign-in's token replaces any authorization header the connection sends.
function withToken(headers: Record<string, string>, token: string | undefined) {
    if (!token) {
        return headers;
    }
    return {
        ...headers,
        authorization: `Bearer ${token}`,
    };
}

// Tokens come from the builder's sign-in (@foundry/factory/auth), read for each call and only
// for the URL they were issued for. They're the factory's, not the person chatting's, so
// scheduled turns can use them too.
async function mcpToken(factoryId: string, mcp: Mcp) {
    if (!mcp.signedInAt) {
        return undefined;
    }
    const { connectionToken, isNotSignedIn } = await import("@foundry/factory/auth");
    try {
        const { token } = await connectionToken({
            factoryId,
            connectionId: mcp.id,
            url: mcp.url,
        });
        return token;
    } catch (error) {
        if (isNotSignedIn(error)) {
            throw new Error(signedOutMessage(mcp));
        }
        throw error;
    }
}

// Nobody can sign in from a chat, so the model says so.
function signedOutMessage(mcp: Mcp) {
    return `${mcp.name} needs a sign-in. Someone needs to sign in to it from the connection in the Foundry builder.`;
}

// The server turned down a request that had no token.
function refusedMessage(mcp: Mcp, keys: string[]) {
    if (keys.length === 0) {
        return signedOutMessage(mcp);
    }
    return `${mcp.name} turned down its API key. Someone needs to check ${keys.join(" and ")} on the connection in the Foundry builder.`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
