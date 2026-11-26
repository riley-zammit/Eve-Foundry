import { cacheLife } from "next/cache";
import { marketplaceListings, type GithubSource, type Marketplace, type PluginFiles } from "./marketplace";

// Anthropic's plugin marketplaces, read from GitHub. Raw files aren't rate-limited, but listing a
// repo's files uses GitHub's API, which allows 60 calls an hour without a token. A GITHUB_TOKEN
// (any token, no scopes) raises that to 5,000. Each listing is cached for hours, and adding a
// plugin lists its repo's files once.

const RAW = "https://raw.githubusercontent.com";
const API = "https://api.github.com";
const TIMEOUT_MS = 15_000;

export const OFFICIAL_MARKETPLACE: Marketplace = {
    id: "claude-plugins-official",
    repo: "anthropics/claude-plugins-official",
    ownCategory: "Other",
};

// Its own plugins are by role, like sales or legal, and have no category.
export const KNOWLEDGE_WORK_MARKETPLACE: Marketplace = {
    id: "knowledge-work-plugins",
    repo: "anthropics/knowledge-work-plugins",
    ownCategory: "Business roles",
};

// A failed load throws, so only a complete list is cached.
export async function loadMarketplace(marketplace: Marketplace) {
    "use cache: remote";
    cacheLife("hours");
    const response = await githubFetch(`${RAW}/${marketplace.repo}/HEAD/.claude-plugin/marketplace.json`);
    const json: unknown = await response.json();
    return marketplaceListings(marketplace, json);
}

export async function githubPluginFiles(source: GithubSource): Promise<PluginFiles> {
    const repoPaths = await listRepoFiles(source.repo, source.ref);
    const prefix = source.path ? `${source.path}/` : "";
    const inPlugin = repoPaths.filter((path) => path.startsWith(prefix));
    const paths = inPlugin.map((path) => path.slice(prefix.length));
    return {
        paths,
        read: async (path) => {
            const segments = `${prefix}${path}`.split("/");
            const encodedSegments = segments.map(encodeURIComponent);
            const encoded = encodedSegments.join("/");
            const response = await githubFetch(`${RAW}/${source.repo}/${encodeURIComponent(source.ref)}/${encoded}`);
            return response.text();
        },
    };
}

// Every file in the repo at `ref`, as paths. One API call, whatever the repo's size.
async function listRepoFiles(repo: string, ref: string) {
    "use cache: remote";
    cacheLife("hours");
    const url = `${API}/repos/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`;
    const headers: Record<string, string> = {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
    };
    const token = process.env.GITHUB_TOKEN;
    if (token) {
        headers.authorization = `Bearer ${token}`;
    }
    const response = await githubFetch(url, headers);
    const tree = await response.json() as { truncated: boolean; tree: { path: string; type: string }[] };
    if (tree.truncated) {
        throw new Error("This plugin's repository is too large to read.");
    }
    const files = tree.tree.filter((entry) => entry.type === "blob");
    return files.map((entry) => entry.path);
}

async function githubFetch(url: string, headers: Record<string, string> = {}) {
    const response = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const isRateLimited = response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0");
    if (isRateLimited) {
        throw new Error("GitHub is limiting requests right now. Try again in a few minutes.");
    }
    if (response.status === 404) {
        throw new Error("GitHub doesn't have this plugin's files anymore.");
    }
    if (!response.ok) {
        throw new Error(`GitHub returned ${response.status}.`);
    }
    return response;
}
