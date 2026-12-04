import { getDb } from "@foundry/factory/db";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signUpWithCookie } from "../../../../test/support/accounts";
import { actAs } from "../../../../test/support/actions";
import { resetDatabase } from "../../../../test/support/database";
import { seedFactory } from "../../../../test/support/seed";
import { addPlugin } from "../../app/factories/actions";

vi.mock("next/headers", async () => (await import("../../../../test/support/actions")).nextHeaders);
vi.mock("next/navigation", async () => (await import("../../../../test/support/actions")).nextNavigation);
// The catalog is cached under Next. Outside it, there's no cache to set a lifetime on.
vi.mock("next/cache", () => ({ cacheLife: () => {} }));

// Adding a plugin from the catalog, through the real action and a real database. GitHub and
// ClawHub are third parties, so MSW serves one marketplace repo and takes ClawHub down.

const OFFICIAL_REPO = "anthropics/claude-plugins-official";
const KNOWLEDGE_WORK_REPO = "anthropics/knowledge-work-plugins";

// GitHub's plugin only points at GitHub's MCP server, which reads a token from a header.
const GITHUB_SERVERS = {
    github: {
        type: "http",
        url: "https://api.githubcopilot.com/mcp/",
        headers: { Authorization: "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}" },
    },
};

const SENTRY_SERVERS = {
    sentry: {
        type: "http",
        url: "https://mcp.sentry.dev/mcp",
        headers: { Authorization: "Bearer ${SENTRY_TOKEN}" },
    },
};

const SENTRY_SKILL = "---\nname: triage-issues\ndescription: Sort new Sentry issues.\n---\n\nSort them.\n";

// The official marketplace's files, by path in its repo.
const OFFICIAL_FILES: Record<string, string> = {
    ".claude-plugin/marketplace.json": JSON.stringify({
        owner: { name: "Anthropic" },
        plugins: [
            {
                name: "github",
                displayName: "GitHub",
                description: "Official GitHub MCP server.",
                source: "./external_plugins/github",
            },
            {
                name: "sentry",
                displayName: "Sentry",
                description: "Sentry's MCP server and skills.",
                source: "./external_plugins/sentry",
            },
        ],
    }),
    "external_plugins/github/.mcp.json": JSON.stringify(GITHUB_SERVERS),
    "external_plugins/sentry/.mcp.json": JSON.stringify(SENTRY_SERVERS),
    "external_plugins/sentry/skills/triage-issues/SKILL.md": SENTRY_SKILL,
};

const github = setupServer(
    http.get(`https://raw.githubusercontent.com/${OFFICIAL_REPO}/HEAD/*`, ({ request }) => {
        const prefix = `/${OFFICIAL_REPO}/HEAD/`;
        const path = decodeURIComponent(new URL(request.url).pathname.slice(prefix.length));
        const text = OFFICIAL_FILES[path];
        if (text === undefined) {
            return new HttpResponse(null, { status: 404 });
        }
        return HttpResponse.text(text);
    }),
    http.get(`https://raw.githubusercontent.com/${KNOWLEDGE_WORK_REPO}/HEAD/.claude-plugin/marketplace.json`, () => {
        return HttpResponse.json({ plugins: [] });
    }),
    http.get(`https://api.github.com/repos/${OFFICIAL_REPO}/git/trees/HEAD`, () => {
        const paths = Object.keys(OFFICIAL_FILES);
        const tree = paths.map((path) => ({
            path,
            type: "blob",
        }));
        return HttpResponse.json({
            truncated: false,
            tree,
        });
    }),
    http.all("https://clawhub.ai/*", () => new HttpResponse(null, { status: 500 })),
);

beforeAll(() => {
    github.listen({ onUnhandledFrame: "error" });
});

afterAll(() => {
    github.close();
});

afterEach(() => {
    github.resetHandlers();
});

let factoryId: string;

beforeEach(async () => {
    await resetDatabase();
    const ada = await signUpWithCookie("ada@example.com");
    const factory = await seedFactory({
        name: "Support Desk",
        ownerId: ada.userId,
    });
    factoryId = factory.id;
    actAs(ada.cookie);
});

describe("addPlugin", () => {
    it("adds a plugin whose only server needs an API key, keeping the key's header", async () => {
        const result = await addPlugin(factoryId, "claude-plugins-official/github");

        expect(result).toMatchObject({
            plugin: {
                sourceId: "claude-plugins-official/github",
                servers: [
                    {
                        name: "github",
                        url: "https://api.githubcopilot.com/mcp/",
                        headers: { authorization: "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}" },
                    },
                ],
            },
        });
        const installed = await getDb().installedPlugin.findMany({ where: { factoryId } });
        const sourceIds = installed.map((plugin) => plugin.sourceId);
        expect(sourceIds).toEqual(["claude-plugins-official/github"]);
    });

    it("adds a plugin with skills and a server that needs an API key", async () => {
        const result = await addPlugin(factoryId, "claude-plugins-official/sentry");

        expect(result).toMatchObject({
            plugin: {
                sourceId: "claude-plugins-official/sentry",
                servers: [
                    {
                        name: "sentry",
                        headers: { authorization: "Bearer ${SENTRY_TOKEN}" },
                    },
                ],
            },
        });
        const installed = await getDb().installedPlugin.findMany({ where: { factoryId } });
        const sourceIds = installed.map((plugin) => plugin.sourceId);
        expect(sourceIds).toEqual(["claude-plugins-official/sentry"]);
    });
});
