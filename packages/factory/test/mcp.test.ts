import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { callMcpServerTool, listMcpServerTools, McpUnauthorizedError } from "../src/mcp";

// MCP servers are third parties, so a local HTTP server plays one. The client's real requests go
// over the network to it.

const TOKEN = "secret-token";
const HEADERS = { authorization: `Bearer ${TOKEN}` };
const SESSION_ID = "session-1";

type RpcRequest = {
    id?: number;
    method: string;
    params?: Record<string, unknown>;
};

const received: { request: RpcRequest; headers: IncomingMessage["headers"] }[] = [];
let respondWithSse = false;
let server: Server;
let url: string;

const TOOL_PAGES: Record<string, { tools: unknown[]; nextCursor?: string }> = {
    first: {
        tools: [
            {
                name: "search_contacts",
                description: "Search contacts.",
                inputSchema: {
                    type: "object",
                    properties: { query: { type: "string" } },
                },
            },
        ],
        nextCursor: "second",
    },
    second: {
        tools: [
            { name: "no_schema" },
            { description: "No name, so it's skipped." },
        ],
    },
};

function result(request: RpcRequest) {
    if (request.method === "initialize") {
        return { protocolVersion: "2025-03-26" };
    }
    if (request.method === "tools/list") {
        const cursor = typeof request.params?.cursor === "string" ? request.params.cursor : "first";
        return TOOL_PAGES[cursor];
    }
    if (request.method === "tools/call" && request.params?.name === "search_contacts") {
        return {
            content: [{ type: "text", text: "[{\"name\":\"Ada\"}]" }],
        };
    }
    return null;
}

async function handle(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
        chunks.push(chunk as Buffer);
    }
    const request: RpcRequest = JSON.parse(Buffer.concat(chunks).toString());
    received.push({
        request,
        headers: req.headers,
    });
    if (req.url === "/redirect") {
        res.writeHead(307, { location: "https://elsewhere.example.com/mcp" }).end();
        return;
    }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
        res.writeHead(401).end();
        return;
    }
    if (request.id === undefined) {
        res.writeHead(202).end();
        return;
    }
    const answer = result(request);
    const message = answer ? { jsonrpc: "2.0", id: request.id, result: answer } : { jsonrpc: "2.0", id: request.id, error: { code: -32601, message: `Unknown tool ${String(request.params?.name)}` } };
    if (respondWithSse) {
        const progress = { jsonrpc: "2.0", method: "notifications/progress", params: { progress: 1 } };
        res.writeHead(200, {
            "content-type": "text/event-stream",
            "mcp-session-id": SESSION_ID,
        });
        res.end(`event: message\ndata: ${JSON.stringify(progress)}\n\nevent: message\ndata: ${JSON.stringify(message)}\n\n`);
        return;
    }
    res.writeHead(200, {
        "content-type": "application/json",
        "mcp-session-id": SESSION_ID,
    });
    res.end(JSON.stringify(message));
}

beforeAll(async () => {
    server = createServer((req, res) => {
        void handle(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    url = `http://127.0.0.1:${port}/mcp`;
});

afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
    received.length = 0;
    respondWithSse = false;
});

describe("listMcpServerTools", () => {
    it("lists every page of tools, in one session", async () => {
        const tools = await listMcpServerTools(url, HEADERS);

        expect(tools).toEqual([
            {
                name: "search_contacts",
                description: "Search contacts.",
                inputSchema: {
                    type: "object",
                    properties: { query: { type: "string" } },
                },
            },
            {
                name: "no_schema",
                description: "",
                inputSchema: { type: "object" },
            },
        ]);
        const methods = received.map(({ request }) => request.method);
        expect(methods).toEqual(["initialize", "notifications/initialized", "tools/list", "tools/list"]);
        const laterSessionIds = received.slice(1).map(({ headers }) => headers["mcp-session-id"]);
        expect(laterSessionIds).toEqual([SESSION_ID, SESSION_ID, SESSION_ID]);
    });

    it("reads answers sent as server-sent events", async () => {
        respondWithSse = true;

        const tools = await listMcpServerTools(url, HEADERS);

        expect(tools.map((tool) => tool.name)).toEqual(["search_contacts", "no_schema"]);
    });

    it("sends the connection's headers with every request", async () => {
        await listMcpServerTools(url, {
            ...HEADERS,
            "x-api-key": "key-1",
        });

        const apiKeys = received.map(({ headers }) => headers["x-api-key"]);
        expect(apiKeys).toEqual(["key-1", "key-1", "key-1", "key-1"]);
    });

    it("says when the server wants a sign-in", async () => {
        await expect(listMcpServerTools(url, { authorization: "Bearer wrong-token" })).rejects.toBeInstanceOf(McpUnauthorizedError);
    });

    it("refuses to follow a redirect", async () => {
        const redirectUrl = url.replace("/mcp", "/redirect");

        await expect(listMcpServerTools(redirectUrl, HEADERS)).rejects.toThrow("The MCP server redirected.");
    });
});

describe("callMcpServerTool", () => {
    it("calls a tool with its arguments", async () => {
        const signal = AbortSignal.timeout(5000);

        const callResult = await callMcpServerTool(url, HEADERS, "search_contacts", { query: "Ada" }, signal);

        expect(callResult).toEqual({
            content: [{ type: "text", text: "[{\"name\":\"Ada\"}]" }],
            structuredContent: null,
            isError: false,
        });
        const call = received.find(({ request }) => request.method === "tools/call");
        expect(call?.request.params).toEqual({
            name: "search_contacts",
            arguments: { query: "Ada" },
        });
    });

    it("passes on the server's error", async () => {
        const signal = AbortSignal.timeout(5000);

        await expect(callMcpServerTool(url, HEADERS, "made_up", {}, signal)).rejects.toThrow("Unknown tool made_up");
    });
});
