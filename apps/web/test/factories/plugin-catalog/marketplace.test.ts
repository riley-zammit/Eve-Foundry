import { describe, expect, it } from "vitest";
import {
    marketplaceListings,
    MAX_SKILL_CHARS,
    parseSkillMarkdown,
    pluginContents,
    withoutDuplicatePlugins,
    type CatalogPlugin,
    type Marketplace,
    type PluginFiles,
} from "../../../app/factories/plugin-catalog/marketplace";

const OFFICIAL: Marketplace = {
    id: "claude-plugins-official",
    repo: "anthropics/claude-plugins-official",
    ownCategory: "Other",
};

const KNOWLEDGE_WORK: Marketplace = {
    id: "knowledge-work-plugins",
    repo: "anthropics/knowledge-work-plugins",
    ownCategory: "Business roles",
};

const NO_HINTS = {
    skillDirs: null,
    mcpServers: null,
};

// A plugin's files in memory, the way GitHub or ClawHub would serve them.
function pluginFiles(files: Record<string, string>): PluginFiles {
    return {
        paths: Object.keys(files),
        read: async (path) => {
            const text = files[path];
            if (text === undefined) {
                throw new Error(`No file at ${path}`);
            }
            return text;
        },
    };
}

function skillMarkdown(name: string, description: string, body = "Do the thing.") {
    return `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;
}

function listing(overrides: Partial<CatalogPlugin> & Pick<CatalogPlugin, "id" | "name">): CatalogPlugin {
    return {
        title: overrides.name,
        summary: "",
        category: "Other",
        author: "",
        detailsUrl: null,
        source: {
            kind: "github",
            repo: `someone/${overrides.name}`,
            ref: "HEAD",
            path: "",
            skillDirs: null,
            mcpServers: null,
        },
        ...overrides,
    };
}

describe("marketplaceListings", () => {
    const marketplace = {
        name: "claude-plugins-official",
        owner: { name: "Anthropic" },
        plugins: [
            {
                name: "commit-commands",
                description: "Git commit workflows.",
                category: "development",
                source: "./plugins/commit-commands",
            },
            {
                name: "asana",
                description: "Asana project management.",
                source: "./external_plugins/asana",
            },
            {
                name: "sentry",
                displayName: "Sentry",
                description: "Sentry error monitoring.",
                category: "monitoring",
                homepage: "https://github.com/getsentry/plugin-claude",
                source: {
                    source: "url",
                    url: "https://github.com/getsentry/plugin-claude.git",
                    sha: "abc123",
                },
            },
            {
                name: "aws-serverless",
                description: "AWS serverless.",
                author: { name: "Amazon Web Services" },
                source: {
                    source: "git-subdir",
                    url: "https://github.com/awslabs/agent-plugins.git",
                    path: "plugins/aws-serverless",
                    ref: "main",
                },
            },
            {
                name: "gopls-lsp",
                description: "Go language server.",
                source: "./plugins/gopls-lsp",
                lspServers: { gopls: { command: "gopls" } },
            },
            {
                name: "local-only",
                description: "Installed by a command.",
                source: { source: "command", command: "npx something" },
            },
            {
                name: "escapes",
                description: "Climbs out of the repo.",
                source: "../elsewhere",
            },
            {
                name: "sneaky",
                description: "Has a script link.",
                homepage: "javascript:alert(1)",
                source: "./plugins/sneaky",
            },
        ],
    };

    const listings = marketplaceListings(OFFICIAL, marketplace);
    const byName = (name: string) => listings.find((item) => item.name === name);

    it("lists plugins on GitHub, and skips language servers and plugins it can't read", () => {
        const names = listings.map((item) => item.name);
        expect(names).toEqual(["commit-commands", "asana", "sentry", "aws-serverless", "sneaky"]);
    });

    it("reads a plugin in the marketplace's own repo at HEAD", () => {
        expect(byName("commit-commands")).toMatchObject({
            id: "claude-plugins-official/commit-commands",
            title: "Commit Commands",
            category: "Development",
            author: "Anthropic",
            detailsUrl: "https://github.com/anthropics/claude-plugins-official/tree/HEAD/plugins/commit-commands",
            source: {
                kind: "github",
                repo: "anthropics/claude-plugins-official",
                ref: "HEAD",
                path: "plugins/commit-commands",
            },
        });
    });

    it("pins a plugin in another repo to its commit", () => {
        expect(byName("sentry")).toMatchObject({
            title: "Sentry",
            author: "getsentry",
            detailsUrl: "https://github.com/getsentry/plugin-claude",
            source: {
                repo: "getsentry/plugin-claude",
                ref: "abc123",
                path: "",
            },
        });
        expect(byName("aws-serverless")).toMatchObject({
            author: "Amazon Web Services",
            source: {
                repo: "awslabs/agent-plugins",
                ref: "main",
                path: "plugins/aws-serverless",
            },
        });
    });

    it("doesn't credit the marketplace's owner for other people's plugins in its repo", () => {
        expect(byName("asana")?.author).toBe("");
    });

    it("only links to https pages", () => {
        expect(byName("sneaky")?.detailsUrl).toBe("https://github.com/anthropics/claude-plugins-official/tree/HEAD/plugins/sneaky");
    });

    it("files the marketplace's own uncategorized plugins under its own category", () => {
        const knowledgeWork = marketplaceListings(KNOWLEDGE_WORK, {
            owner: { name: "Anthropic" },
            plugins: [
                {
                    name: "sales",
                    source: "./sales",
                },
                {
                    name: "miro",
                    source: {
                        source: "url",
                        url: "https://github.com/miroapp/miro-ai.git",
                    },
                },
            ],
        });
        const categories = knowledgeWork.map((item) => item.category);
        expect(categories).toEqual(["Business roles", "Other"]);
    });

    it("lists nothing for a file that isn't a marketplace", () => {
        expect(marketplaceListings(OFFICIAL, { hello: "world" })).toEqual([]);
        expect(marketplaceListings(OFFICIAL, null)).toEqual([]);
    });
});

describe("withoutDuplicatePlugins", () => {
    it("keeps Anthropic's listing of a plugin, even when another comes first", () => {
        const astronomer = listing({
            id: "claude-plugins-official/data",
            name: "data",
            author: "astronomer",
        });
        const anthropic = listing({
            id: "knowledge-work-plugins/data",
            name: "data",
            author: "Anthropic",
        });

        const kept = withoutDuplicatePlugins([astronomer, anthropic]);

        expect(kept.map((item) => item.id)).toEqual(["knowledge-work-plugins/data"]);
    });

    it("keeps the Anthropic marketplaces' listing over ClawHub's, matching names loosely", () => {
        const official = listing({
            id: "claude-plugins-official/posthog",
            name: "posthog",
            author: "PostHog",
        });
        const clawhub = listing({
            id: "clawhub/@openclaw/posthog",
            name: "@openclaw/posthog",
            author: "openclaw",
            source: {
                kind: "clawhub",
                name: "@openclaw/posthog",
                version: "1.0.0",
            },
        });

        const kept = withoutDuplicatePlugins([official, clawhub]);

        expect(kept.map((item) => item.id)).toEqual(["claude-plugins-official/posthog"]);
    });

    it("drops a listing whose files another listing already has", () => {
        const first = listing({
            id: "claude-plugins-official/zoom-plugin",
            name: "zoom-plugin",
        });
        const renamed = listing({
            id: "knowledge-work-plugins/zoom",
            name: "zoom",
            source: first.source,
        });

        const kept = withoutDuplicatePlugins([first, renamed]);

        expect(kept).toEqual([first]);
    });

    it("keeps different plugins", () => {
        const sentry = listing({
            id: "a/sentry",
            name: "sentry",
        });
        const stripe = listing({
            id: "a/stripe",
            name: "stripe",
        });

        expect(withoutDuplicatePlugins([sentry, stripe])).toEqual([sentry, stripe]);
    });
});

describe("parseSkillMarkdown", () => {
    it("reads plain, quoted, and folded values", () => {
        const markdown = [
            "---",
            "name: \"account-research\"",
            "description: >",
            "  Research a company",
            "  before a call.",
            "metadata:",
            "  owner: sales",
            "---",
            "",
            "# Account research",
        ].join("\r\n");

        const parsed = parseSkillMarkdown(markdown);

        expect(parsed).toEqual({
            name: "account-research",
            description: "Research a company before a call.",
            content: "# Account research",
        });
    });

    it("keeps a single-quoted value's apostrophes", () => {
        const parsed = parseSkillMarkdown("---\nname: x\ndescription: 'It''s handy'\n---\nBody");
        expect(parsed.description).toBe("It's handy");
    });

    it("treats a file without frontmatter as all content", () => {
        const parsed = parseSkillMarkdown("# Just markdown");
        expect(parsed).toEqual({
            name: "",
            description: "",
            content: "# Just markdown",
        });
    });
});

describe("pluginContents", () => {
    it("copies each SKILL.md and counts what it leaves out", async () => {
        const files = pluginFiles({
            ".claude-plugin/plugin.json": "{\"name\": \"sales\"}",
            "README.md": "# Sales",
            "skills/account-research/SKILL.md": skillMarkdown("account-research", "Research a company."),
            "skills/account-research/references/sources.md": "Sources",
            "skills/forecast/SKILL.md": skillMarkdown("forecast", "Build a forecast."),
            "skills/forecast/scripts/forecast.py": "print('hi')",
            "commands/call-prep.md": "Prep a call",
            "agents/researcher.md": "An agent",
            "hooks/hooks.json": "{}",
            "node_modules/x/SKILL.md": skillMarkdown("vendored", "Not a skill."),
        });

        const contents = await pluginContents(files, NO_HINTS);

        expect(contents.skills).toEqual([
            {
                name: "account-research",
                description: "Research a company.",
                content: "Do the thing.\n",
            },
            {
                name: "forecast",
                description: "Build a forecast.",
                content: "Do the thing.\n",
            },
        ]);
        expect(contents.leftOut).toEqual(["1 script", "1 reference file", "1 command", "1 agent definition", "hooks"]);
    });

    it("turns names into valid, unique skill names", async () => {
        const files = pluginFiles({
            "skills/Deal Review/SKILL.md": skillMarkdown("Deal Review", "Review a deal."),
            "skills/deal-review-2/SKILL.md": skillMarkdown("Deal Review", "Review another deal."),
            "skills/unnamed/SKILL.md": "Just instructions.",
        });

        const contents = await pluginContents(files, NO_HINTS);

        const names = contents.skills.map((skill) => skill.name);
        expect(names).toEqual(["deal_review", "deal_review_2", "unnamed"]);
        expect(contents.skills[2].description).toBe("Load when relevant.");
    });

    it("only copies the skills a marketplace entry names, when it names them", async () => {
        const files = pluginFiles({
            "skills/one/SKILL.md": skillMarkdown("one", "First."),
            "skills/two/SKILL.md": skillMarkdown("two", "Second."),
        });

        const contents = await pluginContents(files, {
            skillDirs: ["./skills/two"],
            mcpServers: null,
        });

        expect(contents.skills.map((skill) => skill.name)).toEqual(["two"]);
    });

    it("leaves out a skill too large to copy", async () => {
        const huge = "x".repeat(MAX_SKILL_CHARS);
        const files = pluginFiles({
            "skills/huge/SKILL.md": skillMarkdown("huge", "Too big.", huge),
            "skills/small/SKILL.md": skillMarkdown("small", "Fine."),
        });

        const contents = await pluginContents(files, NO_HINTS);

        expect(contents.skills.map((skill) => skill.name)).toEqual(["small"]);
        expect(contents.leftOut).toEqual(["1 skill too large to copy"]);
    });

    it("keeps the MCP servers Foundry can reach, with their headers", async () => {
        const mcp = {
            mcpServers: {
                hubspot: {
                    type: "http",
                    url: "https://mcp.hubspot.com/anthropic",
                },
                "google calendar": {
                    type: "http",
                    url: "",
                },
                "google drive": {
                    type: "http",
                    url: "",
                },
                github: {
                    type: "http",
                    url: "https://api.githubcopilot.com/mcp/",
                    headers: { Authorization: "Bearer ${GITHUB_TOKEN}" },
                },
                posthog: {
                    type: "http",
                    url: "https://mcp.posthog.com/mcp",
                    headers: { "x-posthog-mcp-consumer": "plugin" },
                },
                "needs-settings": {
                    type: "http",
                    url: "https://mcp.example.com/mcp",
                    headers: { "x-region": "${user_config.region}" },
                },
                "old-transport": {
                    type: "sse",
                    url: "https://mcp.example.com/sse",
                },
                local: {
                    command: "npx",
                    args: ["some-server"],
                },
                templated: {
                    type: "http",
                    url: "https://${TENANT}.example.com/mcp",
                },
                internal: {
                    type: "http",
                    url: "http://localhost:3000/mcp",
                },
            },
        };
        const files = pluginFiles({ ".mcp.json": JSON.stringify(mcp) });

        const contents = await pluginContents(files, NO_HINTS);

        expect(contents.servers).toEqual([
            {
                name: "hubspot",
                url: "https://mcp.hubspot.com/anthropic",
                service: null,
                headers: {},
            },
            {
                name: "google calendar",
                url: "",
                service: "google-calendar",
                headers: {},
            },
            {
                name: "github",
                url: "https://api.githubcopilot.com/mcp/",
                service: null,
                headers: { authorization: "Bearer ${GITHUB_TOKEN}" },
            },
            {
                name: "posthog",
                url: "https://mcp.posthog.com/mcp",
                service: null,
                headers: { "x-posthog-mcp-consumer": "plugin" },
            },
        ]);
        expect(contents.leftOut).toEqual(["6 MCP servers Foundry can't reach"]);
    });

    it("reads servers from the marketplace entry and the manifest before .mcp.json", async () => {
        const manifest = {
            name: "linear",
            mcpServers: "./config/servers.json",
        };
        const files = pluginFiles({
            ".claude-plugin/plugin.json": JSON.stringify(manifest),
            "config/servers.json": JSON.stringify({ linear: { url: "https://mcp.linear.app/manifest" } }),
            ".mcp.json": JSON.stringify({ mcpServers: { linear: { url: "https://mcp.linear.app/dotfile" } } }),
        });

        const fromManifest = await pluginContents(files, NO_HINTS);
        const fromEntry = await pluginContents(files, {
            skillDirs: null,
            mcpServers: { linear: { url: "https://mcp.linear.app/entry" } },
        });

        expect(fromManifest.servers.map((server) => server.url)).toEqual(["https://mcp.linear.app/manifest"]);
        expect(fromEntry.servers.map((server) => server.url)).toEqual(["https://mcp.linear.app/entry"]);
    });

    it("ignores a broken .mcp.json", async () => {
        const files = pluginFiles({
            ".mcp.json": "{ not json",
            "skills/one/SKILL.md": skillMarkdown("one", "First."),
        });

        const contents = await pluginContents(files, NO_HINTS);

        expect(contents.servers).toEqual([]);
        expect(contents.skills).toHaveLength(1);
    });
});
