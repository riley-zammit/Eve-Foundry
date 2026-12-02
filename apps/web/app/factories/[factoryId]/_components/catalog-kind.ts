import type { CatalogEntry } from "../../catalog";

// The builder opens the catalog for connections or for plugins. A connection is a service to
// connect, and some, like Sentry, come with a plugin too. A plugin on its own has no service to
// connect: it's just skills or tools to add.

export type CatalogKind = "connections" | "plugins";

export function entriesOfKind(entries: CatalogEntry[], kind: CatalogKind) {
    if (kind === "connections") {
        return entries.filter((entry) => entry.connector !== null);
    }
    return entries.filter((entry) => entry.connector === null);
}
