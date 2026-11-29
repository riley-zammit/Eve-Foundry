import { listCatalogConnectors, type CatalogConnector } from "./connector-catalog";
import { listCatalogPlugins, type CatalogPlugin } from "./plugin-catalog";
import { nameKey } from "./plugin-catalog/marketplace";

// The builder's one list of what agents can use: services to connect and plugins to add, searched
// together, so people find a service whichever kind it is. A service that's both, like Sentry, is
// one entry that can do either.

export type CatalogEntry = {
    id: string;
    title: string;
    summary: string;
    category: string;
    icon: string | null;
    detailsUrl: string | null;
    connector: CatalogConnector | null;
    plugin: CatalogPlugin | null;
};

export type Catalog = {
    entries: CatalogEntry[];
    error: string | null;
};

// Neither list throws. When a source is down, the entries have the rest.
export async function listCatalog(): Promise<Catalog> {
    const [connectorCatalog, pluginCatalog] = await Promise.all([listCatalogConnectors(), listCatalogPlugins()]);
    const entries = catalogEntries(connectorCatalog.connectors, pluginCatalog.items);
    const hasError = connectorCatalog.error !== null || pluginCatalog.error !== null;
    return {
        entries,
        error: hasError ? "Some of the catalog couldn't load. Try again later." : null,
    };
}

// A plugin joins the connector with its name. The entry describes the connector's service, which
// has an icon, while a plugin's description is often about its skills.
export function catalogEntries(connectors: CatalogConnector[], plugins: CatalogPlugin[]): CatalogEntry[] {
    const pluginsByName = new Map<string, CatalogPlugin>();
    for (const plugin of plugins) {
        for (const key of [nameKey(plugin.name), nameKey(plugin.title)]) {
            if (!pluginsByName.has(key)) {
                pluginsByName.set(key, plugin);
            }
        }
    }
    const matched = new Set<CatalogPlugin>();
    const entries: CatalogEntry[] = [];
    for (const connector of connectors) {
        const found = pluginsByName.get(nameKey(connector.title)) ?? pluginsByName.get(nameKey(connector.name));
        const plugin = found && !matched.has(found) ? found : null;
        if (plugin) {
            matched.add(plugin);
        }
        entries.push({
            id: `connector:${connector.id}`,
            title: connector.title,
            summary: connector.summary,
            category: connector.category,
            icon: connector.icon,
            detailsUrl: connector.detailsUrl,
            connector,
            plugin,
        });
    }
    const pluginsOnly = plugins.filter((plugin) => !matched.has(plugin));
    for (const plugin of pluginsOnly) {
        entries.push({
            id: `plugin:${plugin.id}`,
            title: plugin.title,
            summary: plugin.summary,
            category: plugin.category,
            icon: null,
            detailsUrl: plugin.detailsUrl,
            connector: null,
            plugin,
        });
    }
    return entries.toSorted((left, right) => left.title.localeCompare(right.title));
}
