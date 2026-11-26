import { clawhubPluginFiles, loadClawHubPlugins } from "./clawhub";
import { githubPluginFiles, KNOWLEDGE_WORK_MARKETPLACE, loadMarketplace, OFFICIAL_MARKETPLACE } from "./github";
import { pluginContents, withoutDuplicatePlugins, type CatalogPlugin } from "./marketplace";

// The plugin catalog: plugins people can add to a factory, from Anthropic's two marketplaces and
// ClawHub. A plugin in more than one keeps Anthropic's listing (./marketplace.ts).

export type { CatalogPlugin } from "./marketplace";

export type PluginCatalog = {
    items: CatalogPlugin[];
    error: string | null;
};

// When a source is down, the list still has the others.
export async function listCatalogPlugins(): Promise<PluginCatalog> {
    const [official, knowledgeWork, clawhub] = await Promise.allSettled([
        loadMarketplace(OFFICIAL_MARKETPLACE),
        loadMarketplace(KNOWLEDGE_WORK_MARKETPLACE),
        loadClawHubPlugins(),
    ]);
    const loaded = [official, knowledgeWork, clawhub].map((result) => (result.status === "fulfilled" ? result.value : []));
    const hasFailure = [official, knowledgeWork, clawhub].some((result) => result.status === "rejected");
    const plugins = withoutDuplicatePlugins(loaded.flat());
    const sorted = plugins.toSorted((left, right) => left.title.localeCompare(right.title));
    return {
        items: sorted,
        error: hasFailure ? "Some plugins couldn't load. Try again later." : null,
    };
}

// Reads the plugin's files now, so a factory gets the version that's listed today.
export async function loadPluginContents(plugin: CatalogPlugin) {
    const { source } = plugin;
    if (source.kind === "clawhub") {
        const files = await clawhubPluginFiles(source);
        return pluginContents(files, {
            skillDirs: null,
            mcpServers: null,
        });
    }
    const files = await githubPluginFiles(source);
    return pluginContents(files, source);
}
