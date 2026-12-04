import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DynamicModelContext } from "eve";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { signUpWithCookie } from "../../support/accounts";
import { resetDatabase } from "../../support/database";
import { seedFactory } from "../../support/seed";
import { mcpToolEntries, mcpToolOutput } from "../../../agent/lib/mcp-tools";

// MCP servers are third parties, so a local HTTP server plays one that wants an API key.

const API_KEY = "docs-key";

const receivedHeaders: IncomingHttpHeaders[] = [];
let server: Server;
let url: string;

beforeAll(async () => {
    server = createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
            chunks.push(chunk as Buffer);
        }
        const request = JSON.parse(Buffer.concat(chunks).toString());
        receivedHeaders.push(req.headers);
        if (req.headers["x-api-key"] !== API_KEY) {
            res.writeHead(401).end();
            return;
        }
        if (request.id === undefined) {
            res.writeHead(202).end();
            return;
        }
        const result = request.method === "tools/list" ? { tools: [{ name: "search" }] } : {};
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
            jsonrpc: "2.0",
            id: request.id,
            result,
        }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    url = `http://127.0.0.1:${port}/mcp`;
});

afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
});

describe("mcpToolEntries", () => {
    // Only memo and the turn are read when listing.
    const ctx = {
        memo: (_key: unknown, compute: () => unknown) => compute(),
        turn: null,
    } as unknown as DynamicModelContext;

    beforeEach(async () => {
        await resetDatabase();
        receivedHeaders.length = 0;
    });

    async function seedDocs(keys: Record<string, string>) {
        const owner = await signUpWithCookie("ada@example.com");
        const factory = await seedFactory({
            name: "Acme",
            ownerId: owner.userId,
            connections: [
                {
                    name: "docs",
                    url,
                    headers: { "x-api-key": "${DOCS_KEY}" },
                    keys,
                },
            ],
        });
        const mcp = {
            id: factory.connections.docs,
            name: "docs",
            url,
            signedInAt: null,
            allowedTools: null,
        };
        return {
            factoryId: factory.id,
            mcp,
        };
    }

    it("sends the connection's API key and lists its tools", async () => {
        const { factoryId, mcp } = await seedDocs({ DOCS_KEY: API_KEY });

        const entries = await mcpToolEntries(ctx, factoryId, mcp);

        expect(entries.map((entry) => entry.name)).toEqual(["docs__search"]);
        const apiKeys = receivedHeaders.map((headers) => headers["x-api-key"]);
        // initialize, notifications/initialized, tools/list
        expect(apiKeys).toEqual([API_KEY, API_KEY, API_KEY]);
    });

    it("tells the model which key is missing, without calling the server", async () => {
        const { factoryId, mcp } = await seedDocs({});

        const entries = await mcpToolEntries(ctx, factoryId, mcp);

        const [entry] = entries;
        expect(entries).toHaveLength(1);
        expect(entry.gateKey).toBeNull();
        expect(entry.tool.description).toContain("docs needs DOCS_KEY.");
        expect(receivedHeaders).toEqual([]);
    });
});

describe("mcpToolOutput", () => {
    it("prefers structured content", () => {
        const output = mcpToolOutput({
            content: [{ type: "text", text: "3 contacts" }],
            structuredContent: { count: 3 },
            isError: false,
        });

        expect(output).toEqual({
            value: { count: 3 },
            images: [],
        });
    });

    it("parses text that is JSON", () => {
        const output = mcpToolOutput({
            content: [{ type: "text", text: " [{\"name\": \"Ada\"}] " }],
            structuredContent: null,
            isError: false,
        });

        expect(output.value).toEqual([{ name: "Ada" }]);
    });

    it("joins plain text blocks and embedded resources", () => {
        const output = mcpToolOutput({
            content: [
                { type: "text", text: "First" },
                {
                    type: "resource",
                    resource: {
                        uri: "file:///notes.md",
                        text: "Second",
                    },
                },
                {
                    type: "resource_link",
                    uri: "https://example.com/report",
                },
            ],
            structuredContent: null,
            isError: false,
        });

        expect(output.value).toBe("First\nSecond\nLink: https://example.com/report");
    });

    it("hands images to the model as files", () => {
        const output = mcpToolOutput({
            content: [
                { type: "text", text: "Chart" },
                {
                    type: "image",
                    data: "aGVsbG8=",
                    mimeType: "image/png",
                },
            ],
            structuredContent: null,
            isError: false,
        });

        expect(output.images).toEqual([
            {
                mediaType: "image/png",
                base64: "aGVsbG8=",
            },
        ]);
    });

    it("fails the call with the server's error text", () => {
        const failing = {
            content: [{ type: "text", text: "Rate limited" }],
            structuredContent: null,
            isError: true,
        };

        expect(() => mcpToolOutput(failing)).toThrow("Rate limited");
    });
});
