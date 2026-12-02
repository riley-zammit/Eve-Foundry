import type { CatalogEntry } from "../../catalog";

// The builder opens the catalog for connections or for plugins. A service that's both, like
// Sentry, is in each list, since the catalog can't tell up front which plugins bring a server.

export type CatalogKind = "connections" | "plugins";

export function otherKind(kind: CatalogKind): CatalogKind {
    return kind === "connections" ? "plugins" : "connections";
}

export function entriesOfKind(entries: CatalogEntry[], kind: CatalogKind) {
    if (kind === "connections") {
        return entries.filter((entry) => entry.connector !== null);
    }
    return entries.filter((entry) => entry.plugin !== null);
}

export function searchEntries(entries: CatalogEntry[], query: string) {
    const needle = query.trim().toLowerCase();
    return entries.filter((entry) => {
        const haystack = `${entry.title} ${entry.summary} ${entry.plugin?.author ?? ""}`.toLowerCase();
        return haystack.includes(needle);
    });
}
