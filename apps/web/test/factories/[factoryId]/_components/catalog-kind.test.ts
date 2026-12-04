import { describe, expect, it } from "vitest";
import { catalogEntries } from "../../../../app/factories/catalog";
import type { CatalogConnector } from "../../../../app/factories/connector-catalog";
import type { CatalogPlugin } from "../../../../app/factories/plugin-catalog";
import { entriesOfKind, searchEntries } from "../../../../app/factories/[factoryId]/_components/catalog-kind";

function connector(title: string): CatalogConnector {
    const name = title.toLowerCase();
    return {
        id: name,
        name,
        title,
        summary: `${title}'s MCP server.`,
        category: "Developer tools",
        icon: null,
        url: `https://mcp.${name}.example/mcp`,
        service: null,
        headers: {},
        auth: "oauth",
        detailsUrl: null,
    };
}

function plugin(name: string): CatalogPlugin {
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
    };
}

// Gmail is only a connection, Sentry is a connection with a plugin, and Hookify is only a plugin.
const entries = catalogEntries([connector("Gmail"), connector("Sentry")], [plugin("sentry"), plugin("hookify")]);

function titlesOf(kindEntries: typeof entries) {
    return kindEntries.map((entry) => entry.title);
}

describe("entriesOfKind", () => {
    it("lists every service under connections", () => {
        const connections = entriesOfKind(entries, "connections");

        expect(titlesOf(connections)).toEqual(["Gmail", "Sentry"]);
    });

    it("lists every plugin under plugins, including one that comes with a service", () => {
        const plugins = entriesOfKind(entries, "plugins");

        expect(titlesOf(plugins)).toEqual(["Hookify", "Sentry"]);
    });
});

describe("searchEntries", () => {
    it("matches the title, summary, or author, ignoring case and spaces", () => {
        expect(titlesOf(searchEntries(entries, " GMAIL "))).toEqual(["Gmail"]);
        expect(titlesOf(searchEntries(entries, "MCP server"))).toEqual(["Gmail", "Sentry"]);
        expect(titlesOf(searchEntries(entries, "anthropic"))).toEqual(["Hookify", "Sentry"]);
    });
});
