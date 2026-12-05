// Shapes and rules shared by the builder (apps/web) and the runtime (agent/).

import { RUN_CODE_TOOL } from "./code";
import { PLUGINS, pluginToolNames, type PluginId, type PluginSkill } from "./plugins";
import { PREBUILT_TOOLS, type PrebuiltTool } from "./prebuilt-tools";
import type { ServiceId } from "./services";

export * from "./code";
export * from "./plugins";
export * from "./prebuilt-tools";
export * from "./references";
export * from "./services";

// Header the web chat sends to tell the shared eve agent which factory to run.
export const FACTORY_HEADER = "x-foundry-factory";

// Slot 0 is the orchestrator. The runtime declares agent/subagents/subagent_1..3.
export const ORCHESTRATOR_SLOT = 0;
export const SUBAGENT_SLOTS = [1, 2, 3];

// Names a library tool can't take. Subagents are listed because eve gives them tool names too.
export function reservedToolNames() {
    const pluginNames = Object.values(PLUGINS).flatMap(pluginToolNames);
    const subagentNames = SUBAGENT_SLOTS.map((slot) => `subagent_${slot}`);
    return [RUN_CODE_TOOL, ...pluginNames, ...subagentNames];
}

// How a tool asks a person. `run` is before the call. `result` is after it returns.
export const RUN_APPROVALS = ["never", "once", "always", "auto"] as const;
export type RunApproval = (typeof RUN_APPROVALS)[number];
export const RESULT_APPROVALS = ["never", "always"] as const;
export type ResultApproval = (typeof RESULT_APPROVALS)[number];
export type ToolGate = {
    run: RunApproval;
    result: ResultApproval;
    // What `auto` checks the call against. Empty uses eve's built-in risk review.
    criterion: string;
};

export function isRunApproval(value: string): value is RunApproval {
    return (RUN_APPROVALS as readonly string[]).includes(value);
}

export function isResultApproval(value: string): value is ResultApproval {
    return (RESULT_APPROVALS as readonly string[]).includes(value);
}

export function toolGate(run: string | null | undefined, result: string | null | undefined, criterion: string | null | undefined): ToolGate {
    return {
        run: run && isRunApproval(run) ? run : "never",
        result: result && isResultApproval(result) ? result : "never",
        criterion: criterion ?? "",
    };
}

export const CHANNEL_KINDS = ["web", "discord", "telegram"];

// Channels on Foundry's own bot for a platform, shared by every factory. Each one answers in the
// place it's linked to. Web chat is the builder's. Only platforms where anyone can add the bot
// themselves: Slack and Teams need an install flow per workspace.
export const BOT_CHANNEL_KINDS = ["discord", "telegram"] as const;
export type BotChannelKind = (typeof BOT_CHANNEL_KINDS)[number];

export function isBotChannelKind(value: string): value is BotChannelKind {
    return (BOT_CHANNEL_KINDS as readonly string[]).includes(value);
}

// What a bot channel links to on each platform.
export const BOT_CHANNEL_PLACES: Record<BotChannelKind, string> = {
    discord: "Discord server",
    telegram: "Telegram chat",
};

// --- Builder data: what the builder loads and saves, one entity at a time ---

export type AgentData = {
    id: string;
    slot: number;
    name: string;
    description: string;
    model: string;
    instructions: string;
    plugins: string[];
    skillIds: string[];
    toolIds: string[];
    connectionIds: string[];
    // Per attached connection: null exposes every tool the server publishes.
    // An array is an allow list, and an empty array exposes none.
    toolAllow: Record<string, string[] | null>;
    y: number;
};

export type SkillData = {
    id: string;
    name: string;
    description: string;
    content: string;
};

export type ConnectionData = {
    id: string;
    name: string;
    // An MCP server's URL. Empty for a service.
    url: string;
    // Set when the connection is created, and never changed. Null for an MCP server.
    service: ServiceId | null;
    // Sent with every request to the server. Set when the connection is created, from the plugin or
    // catalog listing it came from, and never changed. Empty for a service.
    headers: HeaderTemplates;
    // Read-only here, like signIn: the API keys in `headers` that have a value. The values never
    // leave the server.
    savedKeys: string[];
    // Read-only here: the sign-in flow sets it, and saves ignore it. Null when nobody has signed in
    // to the current URL, which is fine for a public server.
    signIn: SignInStatus | null;
};

// How a connection signed in. src/auth explains each method.
export const SIGN_IN_METHODS = ["vercel-connect", "client-metadata", "dynamic-registration", "google"] as const;
export type SignInMethod = (typeof SIGN_IN_METHODS)[number];

export function isSignInMethod(value: string): value is SignInMethod {
    return (SIGN_IN_METHODS as readonly string[]).includes(value);
}

// What the builder knows about a sign-in. The tokens never leave the server.
export type SignInStatus = {
    method: SignInMethod;
    signedInAt: number;
    // The server rejected a refresh, so calls fail until someone signs in again.
    needsReconnect: boolean;
};

// The sign-in popup reports to the builder on this BroadcastChannel. A channel still works when
// the server's pages cut the popup off from `window.opener`.
export const SIGN_IN_CHANNEL = "foundry:sign-in";
export type SignInMessage = {
    connectionId: string;
    signIn: SignInStatus;
};

// A library tool: a catalog template under its own name and settings. Agents attach it by id,
// and the model calls it by `name`. Empty `description` and `model` use the template's.
export type ToolData = {
    id: string;
    template: PrebuiltTool;
    name: string;
    description: string;
    model: string;
};

// The description and model a tool actually runs with.
export function effectiveToolSettings({ template, description, model }: Pick<ToolData, "template" | "description" | "model">) {
    const spec = PREBUILT_TOOLS[template];
    return {
        description: description || spec.description,
        model: model || spec.model?.default || null,
    };
}

export type ChannelData = {
    id: string;
    kind: string;
    enabled: boolean;
    y: number;
    // Read-only here: linking sets it, and saves ignore it. Null until a bot channel is linked.
    placeId: string | null;
};

export type ScheduleData = {
    id: string;
    name: string;
    cron: string;
    task: string;
    enabled: boolean;
    y: number;
};

// A conversation with the orchestrator, as the builder lists it. Read-only: the agent records them.
export type ChatSummary = {
    sessionId: string;
    // A channel kind (CHANNEL_KINDS).
    channel: string;
    // Its first message's text. Empty when that message had none, like a lone file.
    title: string;
    lastMessageAt: Date;
};

// Library sections that can hold folders. Folders only organize the builder's sidebar;
// agents never see them. An item sits in at most one folder of its own section.
export const FOLDER_COLLECTIONS = ["skills", "plugins", "tools", "connections"] as const;
export type FolderCollection = (typeof FOLDER_COLLECTIONS)[number];

export type LibraryFolder = {
    id: string;
    collection: FolderCollection;
    name: string;
    itemIds: string[];
};

// Folders arrive as JSON from the database or the builder, so drop anything malformed.
export function parseFolders(value: unknown): LibraryFolder[] {
    if (!Array.isArray(value)) {
        return [];
    }
    return value.flatMap((folder) => {
        const isFolder = folder
            && typeof folder.id === "string"
            && typeof folder.name === "string"
            && FOLDER_COLLECTIONS.includes(folder.collection)
            && Array.isArray(folder.itemIds);
        if (!isFolder) {
            return [];
        }
        const itemIds: string[] = folder.itemIds.filter((id: unknown) => typeof id === "string");
        return [{
            id: folder.id,
            collection: folder.collection,
            name: folder.name.slice(0, 80),
            itemIds,
        }];
    });
}

// An MCP server a catalog plugin's skills are written for. Adding it to the factory makes a
// connection: to its URL, or to one of Foundry's services when the plugin names one without a
// URL, like Gmail.
export type PluginServer = {
    name: string;
    url: string;
    service: ServiceId | null;
    // Copied to the connection. Each `${NAME}` in them is an API key set after it's added.
    headers: HeaderTemplates;
};

// A plugin added from the plugin catalog. Its skills are a copy taken when it was added: each
// SKILL.md only, never the scripts or references next to it. Agents list its id in `plugins`,
// next to built-in plugin ids.
export type InstalledPluginData = {
    id: string;
    // The catalog listing it came from, so the catalog can show it as added.
    sourceId: string;
    title: string;
    description: string;
    author: string;
    // An https page about the plugin. Null when the listing has none.
    detailsUrl: string | null;
    skills: PluginSkill[];
    servers: PluginServer[];
    // What the plugin has that Foundry leaves out, in words, like "4 scripts".
    leftOut: string[];
};

export type FactoryData = {
    id: string;
    name: string;
    agents: AgentData[];
    skills: SkillData[];
    connections: ConnectionData[];
    channels: ChannelData[];
    schedules: ScheduleData[];
    tools: ToolData[];
    // Keyed by library tool id, plugin tool name, or `${connectionId}:${toolName}`.
    toolGates: Record<string, ToolGate>;
    // Per plugin id, the env var names that have a value. Values never leave the server.
    pluginSecrets: Record<string, string[]>;
    installedPlugins: InstalledPluginData[];
    folders: LibraryFolder[];
};

// --- Runtime config: what the eve agent reads each turn ---

export type AgentConfig = {
    slot: number;
    name: string;
    description: string;
    model: string;
    instructions: string;
    skills: {
        name: string;
        description: string;
        content: string;
    }[];
    // Library tools. The gate is keyed by `id`. `description` and `model` already have the
    // template's defaults filled in.
    tools: {
        id: string;
        name: string;
        template: PrebuiltTool;
        description: string;
        model: string | null;
    }[];
    plugins: PluginId[];
    mcps: {
        id: string;
        name: string;
        url: string;
        // When someone last signed in to this URL. Null for a public server.
        signedInAt: number | null;
        allowedTools: string[] | null;
    }[];
    // Service connections. Their tools run in the agent, named `<name>__<tool>` like MCP tools.
    services: {
        id: string;
        name: string;
        service: ServiceId;
        allowedTools: string[] | null;
    }[];
    toolGates: Record<string, ToolGate>;
};

// eve names for tools and skills: lowercase ASCII letters, digits, `_` and `-`, starting with a letter.
export function toSlug(raw: string) {
    const lowered = raw.toLowerCase();
    const safeChars = lowered.replace(/[^a-z0-9_-]+/g, "_");
    const startsWithLetter = safeChars.replace(/^[^a-z]+/, "");
    return startsWithLetter.slice(0, 36);
}

// eve connection names don't allow `_`. A connection's tools are named `<connection>__<tool>`,
// so this also keeps the `__` between them unambiguous.
export function toConnectionSlug(raw: string) {
    return toSlug(raw).replaceAll("_", "-");
}

// User-supplied MCP URLs: https only, and no localhost or IP literals (basic SSRF guard).
// TODO: resolve DNS and reject private ranges to cover rebinding.
export function isAllowedMcpUrl(value: string) {
    if (!URL.canParse(value)) {
        return false;
    }
    const { protocol, hostname } = new URL(value);
    if (protocol !== "https:") {
        return false;
    }
    const isIpLiteral = /^[\d.]+$/.test(hostname) || hostname.startsWith("[");
    const isLocal = hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal");
    return !isIpLiteral && !isLocal;
}

// --- Headers a connection sends ---

// Headers sent with every request to a connection's MCP server, by lowercase name, so a template
// can't send a second copy of a header the client sets. A value can hold `${NAME}` placeholders:
// each is an API key set on the connection after it's added, and stored encrypted
// (src/secrets.ts). `${NAME:-default}` falls back to the default while the key isn't set.
export type HeaderTemplates = Record<string, string>;

const HEADER_NAME = /^[a-z0-9!#$%&'*+.^_`|~-]+$/;
const PLACEHOLDER = /\$\{([A-Za-z_]\w*)(?::-([^}]*))?\}/g;
// The MCP client sets these itself.
const CLIENT_HEADERS = ["accept", "content-type", "content-length", "host", "mcp-session-id", "mcp-protocol-version"];
const MAX_HEADER_LENGTH = 1024;

// A listing's `headers` as templates. Null when Foundry can't send them: a placeholder it can't
// fill, like `${user_config.region}`, or a header name the client sets or that isn't valid.
export function toHeaderTemplates(value: unknown): HeaderTemplates | null {
    if (value === undefined || value === null) {
        return {};
    }
    if (typeof value !== "object" || Array.isArray(value)) {
        return null;
    }
    const templates: HeaderTemplates = {};
    for (const [rawName, template] of Object.entries(value)) {
        const name = rawName.toLowerCase();
        if (typeof template !== "string" || !isSendableHeader(name, template)) {
            return null;
        }
        templates[name] = template;
    }
    return templates;
}

function isSendableHeader(name: string, template: string) {
    const isOwnHeader = HEADER_NAME.test(name) && !CLIENT_HEADERS.includes(name);
    const hasLineBreak = /[\r\n]/.test(template);
    // Anything left that looks like a placeholder is one Foundry can't fill.
    const hasUnfillable = template.replace(PLACEHOLDER, "").includes("${");
    return isOwnHeader && !hasLineBreak && !hasUnfillable && template.length <= MAX_HEADER_LENGTH;
}

// The API keys a connection's headers need, by placeholder name.
export function headerKeys(templates: HeaderTemplates) {
    const keys: string[] = [];
    for (const template of Object.values(templates)) {
        for (const [, name] of template.matchAll(PLACEHOLDER)) {
            if (!keys.includes(name)) {
                keys.push(name);
            }
        }
    }
    return keys;
}

// Fills each placeholder with its key's value, else its default. `missing` names the keys with
// neither. A header that ends up empty isn't sent.
export function fillHeaders(templates: HeaderTemplates, values: Record<string, string>) {
    const headers: Record<string, string> = {};
    const missing: string[] = [];
    for (const [name, template] of Object.entries(templates)) {
        const value = template.replace(PLACEHOLDER, (_placeholder, key: string, fallback: string | undefined) => {
            const filled = Object.hasOwn(values, key) ? values[key] : fallback;
            if (filled === undefined && !missing.includes(key)) {
                missing.push(key);
            }
            return filled ?? "";
        });
        if (value.trim() !== "") {
            headers[name] = value;
        }
    }
    return {
        headers,
        missing,
    };
}
