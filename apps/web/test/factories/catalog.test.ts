import { describe, expect, it } from "vitest";
import { catalogEntries } from "../../app/factories/catalog";
import type { CatalogConnector } from "../../app/factories/connector-catalog";
import type { CatalogPlugin } from "../../app/factories/plugin-catalog";

function connector(title: string, overrides: Partial<CatalogConnector> = {}): CatalogConnector {
    const name = title.toLowerCase();
    return {
        id: name,
        name,
        title,
        summary: `${title}'s MCP server.`,
        category: "Developer tools",
        icon: `/connector-icons/${name}`,
        url: `https://mcp.${name}.example/mcp`,
        service: null,
        headers: {},
        auth: "oauth",
        detailsUrl: null,
        ...overrides,
    };
}

function plugin(name: string, overrides: Partial<CatalogPlugin> = {}): CatalogPlugin {
    return {
        id: `claude-plugins-official/${name}`,
        name,
        title: name.charAt(0).toUpperCase() + name.slice(1),
        summary: `Skills for ${name}.`,
        category: "Development",
        author: "Anthropic",
        detailsUrl: null,
        source: {
            kind: "github",
            repo: "anthropics/claude-plugins-official",
            ref: "HEAD",
            path: `external_plugins/${name}`,
            skillDirs: null,
            mcpServers: null,
        },
        ...overrides,
    };
}

describe("catalogEntries", () => {
    it("lists connectors and plugins in one list, by title", () => {
        const gmail = connector("Gmail");
        const github = plugin("github", { title: "GitHub" });

        const entries = catalogEntries([gmail], [github]);

        const titles = entries.map((entry) => entry.title);
        expect(titles).toEqual(["GitHub", "Gmail"]);
        expect(entries[0]).toMatchObject({
            connector: null,
            plugin: github,
            icon: null,
        });
        expect(entries[1]).toMatchObject({
            connector: gmail,
            plugin: null,
        });
    });

    it("makes a service that's both a connector and a plugin one entry, described by the connector", () => {
        const sentry = connector("Sentry");
        const sentryPlugin = plugin("sentry", { summary: "Triage Sentry issues in Claude Code." });

        const entries = catalogEntries([sentry], [sentryPlugin]);

        expect(entries).toEqual([{
            id: "connector:sentry",
            title: "Sentry",
            summary: "Sentry's MCP server.",
            category: "Developer tools",
            icon: "/connector-icons/sentry",
            detailsUrl: null,
            connector: sentry,
            plugin: sentryPlugin,
        }]);
    });

    it("matches names across domains and scopes, and joins a plugin to one connector only", () => {
        const monday = connector("monday.com");
        const mondayAgain = connector("Monday", { id: "clawhub-monday" });
        const mondayPlugin = plugin("@acme/monday");

        const entries = catalogEntries([monday, mondayAgain], [mondayPlugin]);

        const plugins = entries.map((entry) => entry.plugin);
        expect(plugins.filter((found) => found === mondayPlugin)).toHaveLength(1);
        expect(entries).toHaveLength(2);
    });
});
