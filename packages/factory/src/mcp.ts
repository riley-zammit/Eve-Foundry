// A small Streamable HTTP MCP client, opening one session per operation. The builder lists a
// server's tools with it, and the agent lists and calls them. Callers check the URL with
// isAllowedMcpUrl first, and pass the connection's headers: its own, with API keys filled in, and
// the sign-in's token.

const PROTOCOL_VERSION = "2025-03-26";
const REQUEST_TIMEOUT_MS = 8000;
const LIST_TIMEOUT_MS = 30_000;
// Pages of tools/list to follow before giving up on a server that never stops paging.
const MAX_TOOL_PAGES = 10;

export type McpServerTool = {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
};

// What tools/call returns. `content` holds text, image, audio, and resource blocks.
export type McpCallResult = {
    content: unknown[];
    structuredContent: unknown;
    isError: boolean;
};

// The server wants a sign-in or an API key, or rejected the one it got.
export class McpUnauthorizedError extends Error {
    constructor() {
        super("The MCP server needs a sign-in or an API key.");
        this.name = "McpUnauthorizedError";
    }
}

type Session = {
    url: string;
    headers: Record<string, string>;
};

type Message = Record<string, unknown>;

export async function listMcpServerTools(url: string, headers: Record<string, string>): Promise<McpServerTool[]> {
    const signal = AbortSignal.timeout(LIST_TIMEOUT_MS);
    const session = await openSession(url, headers, signal);
    const tools: McpServerTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_TOOL_PAGES; page++) {
        const params = cursor ? { cursor } : {};
        const result = await request(session, page + 2, "tools/list", params, signal);
        if (!Array.isArray(result.tools)) {
            throw new Error("The server didn't return a tool list.");
        }
        const pageTools = result.tools.flatMap(serverTool);
        tools.push(...pageTools);
        if (typeof result.nextCursor !== "string" || !result.nextCursor) {
            break;
        }
        cursor = result.nextCursor;
    }
    return tools;
}

export async function callMcpServerTool(url: string, headers: Record<string, string>, name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<McpCallResult> {
    const session = await openSession(url, headers, signal);
    const result = await request(session, 2, "tools/call", {
        name,
        arguments: args,
    }, signal);
    return {
        content: Array.isArray(result.content) ? result.content : [],
        structuredContent: result.structuredContent ?? null,
        isError: result.isError === true,
    };
}

// initialize, then the initialized notification. Later requests carry the session id it returns.
async function openSession(url: string, connectionHeaders: Record<string, string>, signal: AbortSignal): Promise<Session> {
    const headers = {
        ...connectionHeaders,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
    };
    const initialize = await post(url, headers, {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: {
                name: "foundry",
                version: "0.0.0",
            },
        },
    }, signal);
    resultOf(initialize.messages, 1);
    const sessionHeaders = initialize.sessionId ? { ...headers, "mcp-session-id": initialize.sessionId } : headers;
    await post(url, sessionHeaders, {
        jsonrpc: "2.0",
        method: "notifications/initialized",
    }, signal);
    return {
        url,
        headers: sessionHeaders,
    };
}

async function request(session: Session, id: number, method: string, params: Record<string, unknown>, signal: AbortSignal) {
    const response = await post(session.url, session.headers, {
        jsonrpc: "2.0",
        id,
        method,
        params,
    }, signal);
    return resultOf(response.messages, id);
}

async function post(url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal) {
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
    // Calls can run long, so only the caller's signal limits them.
    const isCall = isRecord(body) && body.method === "tools/call";
    const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        redirect: "manual",
        signal: isCall ? signal : requestSignal,
    });
    if (response.status >= 300 && response.status < 400) {
        throw new Error("The MCP server redirected. Foundry only talks to the URL you saved.");
    }
    if (response.status === 401) {
        throw new McpUnauthorizedError();
    }
    if (!response.ok && response.status !== 202) {
        throw new Error(`The MCP server returned ${response.status}.`);
    }
    const text = await response.text();
    return {
        sessionId: response.headers.get("mcp-session-id"),
        messages: readMessages(text, response.headers.get("content-type") ?? ""),
    };
}

// A JSON body is one message. An SSE body can carry progress notifications before the response.
export function readMessages(text: string, contentType: string): Message[] {
    if (!text.trim()) {
        return [];
    }
    const isStream = contentType.includes("text/event-stream") || /^data:/m.test(text);
    const payloads = isStream ? sseData(text) : [text];
    return payloads.flatMap((payload) => {
        const parsed: unknown = JSON.parse(payload);
        const items = Array.isArray(parsed) ? parsed : [parsed];
        return items.filter(isRecord);
    });
}

function sseData(text: string) {
    const lines = text.split(/\r?\n/);
    const dataLines = lines.filter((line) => line.startsWith("data:"));
    const payloads = dataLines.map((line) => line.slice(5).trim());
    return payloads.filter((payload) => payload && payload !== "[DONE]");
}

function resultOf(messages: Message[], id: number) {
    const response = messages.find((message) => message.id === id);
    if (!response) {
        throw new Error("The MCP server didn't answer.");
    }
    if (isRecord(response.error)) {
        const message = typeof response.error.message === "string" ? response.error.message : "The MCP server rejected the request.";
        throw new Error(message);
    }
    if (!isRecord(response.result)) {
        throw new Error("The MCP server sent an empty answer.");
    }
    return response.result;
}

function serverTool(value: unknown): McpServerTool[] {
    if (!isRecord(value) || typeof value.name !== "string" || !value.name) {
        return [];
    }
    const inputSchema = isRecord(value.inputSchema) ? value.inputSchema : {};
    return [
        {
            name: value.name,
            description: typeof value.description === "string" ? value.description : "",
            inputSchema: {
                ...inputSchema,
                type: "object",
            },
        },
    ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
