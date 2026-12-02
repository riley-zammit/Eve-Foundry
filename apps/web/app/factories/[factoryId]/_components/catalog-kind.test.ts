import { describe, expect, it } from "vitest";
import { catalogEntries } from "../../catalog";
import type { CatalogConnector } from "../../connector-catalog";
import type { CatalogPlugin } from "../../plugin-catalog";
import { entriesOfKind } from "./catalog-kind";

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
    it("counts a connection that comes with a plugin as a connection", () => {
        const connections = entriesOfKind(entries, "connections");

        expect(titlesOf(connections)).toEqual(["Gmail", "Sentry"]);
    });

    it("shows only plugins without a connection as plugins", () => {
        const plugins = entriesOfKind(entries, "plugins");

        expect(titlesOf(plugins)).toEqual(["Hookify"]);
    });
});
