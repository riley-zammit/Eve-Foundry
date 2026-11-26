import { cacheLife } from "next/cache";
import { CLAWHUB, clawhubFetch, clawhubJson, officialPackages } from "../connector-catalog/clawhub";
import { categoryLabel, type CatalogPlugin, type PluginFiles, type PluginSource } from "./marketplace";

// OpenClaw's official bundle plugins on ClawHub, in the same format as Anthropic's. Most only
// wrap an MCP server, and those are already in the connector catalog, so only bundles with
// skills are listed here. The same terms apply as for connectors: cache, and link back.

type VersionFiles = {
    version: { files: { path: string }[] };
};

// A failed load throws, so only a complete list is cached.
export async function loadClawHubPlugins(): Promise<CatalogPlugin[]> {
    "use cache: remote";
    cacheLife("hours");
    const packages = await officialPackages();
    // Channels come from eve.
    const nonChannels = packages.filter((pkg) => !pkg.categories.includes("channels"));
    const listings = await Promise.all(nonChannels.map(async (pkg) => {
        const paths = await packageFiles(pkg.name, pkg.latestVersion);
        const hasSkills = paths.some((path) => path.endsWith("SKILL.md"));
        if (!hasSkills) {
            return [];
        }
        const listing: CatalogPlugin = {
            id: `clawhub/${pkg.name}`,
            name: pkg.name,
            title: pkg.displayName,
            summary: pkg.summary,
            category: categoryLabel(pkg.categories[0]),
            author: pkg.ownerHandle ?? "",
            detailsUrl: `${CLAWHUB}/plugins/${encodeURIComponent(pkg.name)}`,
            source: {
                kind: "clawhub",
                name: pkg.name,
                version: pkg.latestVersion,
            },
        };
        return [listing];
    }));
    return listings.flat();
}

export async function clawhubPluginFiles(source: Extract<PluginSource, { kind: "clawhub" }>): Promise<PluginFiles> {
    const paths = await packageFiles(source.name, source.version);
    return {
        paths,
        read: async (path) => {
            const url = new URL(`/api/v1/packages/${encodeURIComponent(source.name)}/file`, CLAWHUB);
            url.searchParams.set("path", path);
            url.searchParams.set("version", source.version);
            const response = await clawhubFetch(url);
            return response.text();
        },
    };
}

async function packageFiles(name: string, version: string) {
    const url = new URL(`/api/v1/packages/${encodeURIComponent(name)}/versions/${encodeURIComponent(version)}`, CLAWHUB);
    const release = await clawhubJson(url) as VersionFiles;
    return release.version.files.map((file) => file.path);
}
