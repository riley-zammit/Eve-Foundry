import { isAllowedMcpUrl, isServiceId, toConnectionSlug, toHeaderTemplates, toSlug, type PluginServer, type PluginSkill } from "@foundry/factory";

// What the plugin catalog lists, and how a listing's files become a Foundry plugin. Plugins use
// the Claude Code plugin format: skills in `<dir>/SKILL.md`, MCP servers in `.mcp.json`, plus
// commands, agents, and hooks that Foundry leaves out. Nothing here touches the network:
// ./github.ts and ./clawhub.ts fetch, and these functions read what they found.

export type CatalogPlugin = {
    // Stable across loads, like `claude-plugins-official/sentry`.
    id: string;
    // The plugin's own name, like `sentry`. Two listings with one name are one plugin.
    name: string;
    title: string;
    summary: string;
    category: string;
    author: string;
    // An https page about the plugin.
    detailsUrl: string | null;
    source: PluginSource;
};

// Where a listing's files are. A marketplace entry can name the plugin's skill folders and MCP
// servers itself, instead of leaving them to the plugin's files.
export type PluginSource = GithubSource | {
    kind: "clawhub";
    name: string;
    version: string;
};

export type GithubSource = {
    kind: "github";
    repo: string;
    // A commit sha, or HEAD for a plugin that lives in the marketplace's own repo.
    ref: string;
    // The plugin's folder in the repo. Empty for the repo's root.
    path: string;
    skillDirs: string[] | null;
    mcpServers: unknown;
};

export type Marketplace = {
    // Prefixes the ids of its listings.
    id: string;
    repo: string;
    // For plugins in its own repo that have no category.
    ownCategory: string;
};

export const ANTHROPIC = "Anthropic";

// Each entry of a marketplace's `.claude-plugin/marketplace.json`. Only plugins on GitHub are
// listed, and language-server plugins are skipped: they only help code editors.
export function marketplaceListings(marketplace: Marketplace, json: unknown): CatalogPlugin[] {
    if (!isRecord(json) || !Array.isArray(json.plugins)) {
        return [];
    }
    const owner = isRecord(json.owner) && typeof json.owner.name === "string" ? json.owner.name : "";
    return json.plugins.flatMap((entry: unknown) => {
        if (!isRecord(entry) || typeof entry.name !== "string" || "lspServers" in entry) {
            return [];
        }
        const source = githubSource(marketplace, entry);
        if (!source) {
            return [];
        }
        const title = typeof entry.displayName === "string" && entry.displayName ? entry.displayName : titleFromName(entry.name);
        const fallbackCategory = source.repo === marketplace.repo ? marketplace.ownCategory : "Other";
        const pageUrl = `https://github.com/${source.repo}/tree/${source.ref}/${source.path}`;
        return [{
            id: `${marketplace.id}/${entry.name}`,
            name: entry.name,
            title,
            summary: typeof entry.description === "string" ? entry.description : "",
            category: categoryLabel(entry.category, fallbackCategory),
            author: authorOf(marketplace, owner, entry, source),
            detailsUrl: httpsUrl(entry.homepage) ?? pageUrl.replace(/\/$/, ""),
            source,
        }];
    });
}

// The listed author. Otherwise, a plugin in the marketplace's own repo is by the marketplace's
// owner, except under `external_plugins/`, which holds other people's. One elsewhere is by the
// GitHub account that hosts it.
function authorOf(marketplace: Marketplace, owner: string, entry: Record<string, unknown>, source: GithubSource) {
    if (isRecord(entry.author) && typeof entry.author.name === "string" && entry.author.name) {
        return entry.author.name;
    }
    if (source.repo !== marketplace.repo) {
        const [repoOwner = ""] = source.repo.split("/");
        return repoOwner;
    }
    return source.path.startsWith("external_plugins/") ? "" : owner;
}

function githubSource(marketplace: Marketplace, entry: Record<string, unknown>): GithubSource | null {
    const skillDirs = Array.isArray(entry.skills) ? entry.skills.filter((dir) => typeof dir === "string") : null;
    const hints = {
        skillDirs,
        mcpServers: entry.mcpServers ?? null,
    };
    const { source } = entry;
    // A path inside the marketplace's own repo.
    if (typeof source === "string") {
        const path = cleanPath(source);
        if (path === null) {
            return null;
        }
        return {
            kind: "github",
            repo: marketplace.repo,
            ref: "HEAD",
            path,
            ...hints,
        };
    }
    if (!isRecord(source)) {
        return null;
    }
    const repo = source.source === "github" ? githubRepo(source.repo) : githubRepoOfUrl(source.url);
    const path = source.source === "git-subdir" ? cleanPath(source.path) : "";
    if (!repo || path === null) {
        return null;
    }
    const ref = [source.sha, source.ref].find((value) => typeof value === "string" && /^[\w./-]+$/.test(value));
    return {
        kind: "github",
        repo,
        ref: typeof ref === "string" ? ref : "HEAD",
        path,
        ...hints,
    };
}

// Anthropic's own plugins come first, then each list in the order given. A listing is dropped
// when an earlier one has its name or its files.
export function withoutDuplicatePlugins(plugins: CatalogPlugin[]) {
    const names = new Set<string>();
    const sources = new Set<string>();
    const kept = [];
    const byAnthropic = plugins.filter((plugin) => plugin.author === ANTHROPIC);
    for (const plugin of [...byAnthropic, ...plugins]) {
        const name = nameKey(plugin.name);
        const source = sourceKey(plugin.source);
        if (names.has(name) || sources.has(source)) {
            continue;
        }
        names.add(name);
        sources.add(source);
        kept.push(plugin);
    }
    return kept;
}

// "@openclaw/posthog", "PostHog", and "posthog.com" all become "posthog". The connector catalog
// matches services with it too.
export function nameKey(name: string) {
    const lower = name.toLowerCase();
    const withoutScope = lower.replace(/^@[^/]+\//, "");
    const withoutDomain = withoutScope.replace(/\.(com|ai|io|so|app|dev)\b/g, "");
    return withoutDomain.replace(/[^a-z0-9]/g, "");
}

function sourceKey(source: PluginSource) {
    if (source.kind === "clawhub") {
        return `clawhub:${source.name}`;
    }
    return `github:${source.repo.toLowerCase()}/${source.path}`;
}

// --- A plugin's files ---

// Every file in a plugin, relative to its folder, and a way to read one as text.
export type PluginFiles = {
    paths: string[];
    read: (path: string) => Promise<string>;
};

export type PluginContents = {
    skills: PluginSkill[];
    servers: PluginServer[];
    leftOut: string[];
};

export const MAX_PLUGIN_SKILLS = 100;
// About 25k tokens. Larger skills are left out rather than cut short.
export const MAX_SKILL_CHARS = 100_000;
const READ_CONCURRENCY = 8;
const SCRIPT_EXTENSIONS = /\.(py|sh|bash|js|mjs|cjs|ts|rb|ps1)$/i;
const MANIFESTS = [".claude-plugin/plugin.json", "openclaw.plugin.json"];

// Copies each SKILL.md, and lists the MCP servers its skills are written for. Everything else in
// the plugin is counted in `leftOut`, so people know what they're not getting.
export async function pluginContents(files: PluginFiles, hints: { skillDirs: string[] | null; mcpServers: unknown }): Promise<PluginContents> {
    const { paths, read } = files;
    const skillFiles = skillFilePaths(paths, hints.skillDirs);
    const keptSkillFiles = skillFiles.slice(0, MAX_PLUGIN_SKILLS);
    const texts = await mapLimited(keptSkillFiles, READ_CONCURRENCY, read);
    const skills: PluginSkill[] = [];
    let tooLarge = 0;
    for (const [index, path] of keptSkillFiles.entries()) {
        const text = texts[index];
        if (text.length > MAX_SKILL_CHARS) {
            tooLarge += 1;
            continue;
        }
        const parsed = parseSkillMarkdown(text);
        const folderName = parentName(path);
        const baseName = toSlug(parsed.name) || toSlug(folderName) || "skill";
        const takenNames = skills.map((skill) => skill.name);
        skills.push({
            name: uniqueName(baseName, takenNames),
            description: parsed.description.trim().slice(0, 1024) || "Load when relevant.",
            content: parsed.content,
        });
    }
    const servers = await pluginServers(files, hints.mcpServers);
    const leftOut = leftOutNotes(paths, skillFiles, {
        extraSkills: skillFiles.length - keptSkillFiles.length,
        tooLarge,
        unreachableServers: servers.unreachable,
    });
    return {
        skills,
        servers: servers.usable,
        leftOut,
    };
}

function skillFilePaths(paths: string[], skillDirs: string[] | null) {
    if (skillDirs) {
        const listed = skillDirs.map((dir) => joinPath(cleanPath(dir) ?? "", "SKILL.md"));
        return listed.filter((path) => paths.includes(path));
    }
    return paths.filter((path) => {
        const segments = path.split("/");
        const isSkillFile = segments.at(-1) === "SKILL.md";
        const isHidden = segments.some((segment) => segment.startsWith(".") || segment === "node_modules");
        return isSkillFile && !isHidden;
    });
}

// Servers can be listed in the marketplace entry, a manifest, or `.mcp.json`. The first listing
// of a name wins.
async function pluginServers(files: PluginFiles, inline: unknown) {
    const manifestPaths = MANIFESTS.filter((path) => files.paths.includes(path));
    const manifests = await Promise.all(manifestPaths.map((path) => readJson(files, path)));
    const manifestServers = manifests.map((manifest) => (isRecord(manifest) ? manifest.mcpServers : null));
    const declared = [inline, ...manifestServers, ".mcp.json"];
    const maps = await Promise.all(declared.map((value) => serverMap(files, value)));
    const configs = new Map<string, unknown>();
    for (const map of maps) {
        for (const [name, config] of Object.entries(map)) {
            if (!configs.has(name)) {
                configs.set(name, config);
            }
        }
    }
    const usable: PluginServer[] = [];
    let unreachable = 0;
    for (const [name, config] of configs) {
        const server = remoteServer(name, config);
        if (server) {
            usable.push(server);
        } else {
            unreachable += 1;
        }
    }
    return {
        usable,
        unreachable,
    };
}

// A server map inline, or a path to a JSON file with one. Files can nest it under `mcpServers`.
async function serverMap(files: PluginFiles, value: unknown): Promise<Record<string, unknown>> {
    if (typeof value === "string") {
        const path = cleanPath(value);
        if (path === null || !files.paths.includes(path)) {
            return {};
        }
        const json = await readJson(files, path);
        return serverMap(files, isRecord(json) && "mcpServers" in json ? json.mcpServers : json);
    }
    if (Array.isArray(value)) {
        const maps = await Promise.all(value.map((item) => serverMap(files, item)));
        return Object.assign({}, ...maps);
    }
    return isRecord(value) ? value : {};
}

// Only servers Foundry can reach: https, or no URL and a name that matches one of Foundry's
// services, like "google calendar". Their headers come along, and each `${NAME}` in them becomes
// an API key set on the connection. Servers that run as a local program, speak the old SSE
// transport, or need settings filled into their URL are left out. architecture.md lists every
// pattern under Connection patterns.
function remoteServer(name: string, config: unknown): PluginServer | null {
    if (!isRecord(config) || typeof config.command === "string" || config.type === "stdio" || config.type === "sse") {
        return null;
    }
    const url = typeof config.url === "string" ? config.url.trim() : "";
    if (url === "") {
        const service = toConnectionSlug(name);
        if (!isServiceId(service)) {
            return null;
        }
        return {
            name,
            url,
            service,
            headers: {},
        };
    }
    const headers = toHeaderTemplates(config.headers);
    if (url.includes("${") || !isAllowedMcpUrl(url) || !headers) {
        return null;
    }
    return {
        name,
        url,
        service: null,
        headers,
    };
}

function leftOutNotes(paths: string[], skillFiles: string[], counts: { extraSkills: number; tooLarge: number; unreachableServers: number }) {
    const skillDirs = skillFiles.map((path) => path.slice(0, -"SKILL.md".length));
    const nextToSkills = paths.filter((path) => {
        const isInSkillDir = skillDirs.some((dir) => dir !== "" && path.startsWith(dir));
        return isInSkillDir && !skillFiles.includes(path);
    });
    const scripts = nextToSkills.filter((path) => SCRIPT_EXTENSIONS.test(path));
    const references = nextToSkills.length - scripts.length;
    const commands = paths.filter((path) => path.startsWith("commands/") && path.endsWith(".md"));
    const agents = paths.filter((path) => path.startsWith("agents/") && path.endsWith(".md"));
    const hasHooks = paths.some((path) => path.startsWith("hooks/") && path.endsWith(".json"));
    const notes = [
        counted(counts.extraSkills, "more skill", "more skills"),
        counted(counts.tooLarge, "skill too large to copy", "skills too large to copy"),
        counted(scripts.length, "script", "scripts"),
        counted(references, "reference file", "reference files"),
        counted(commands.length, "command", "commands"),
        counted(agents.length, "agent definition", "agent definitions"),
        hasHooks ? "hooks" : "",
        counted(counts.unreachableServers, "MCP server Foundry can't reach", "MCP servers Foundry can't reach"),
    ];
    return notes.filter((note) => note !== "");
}

function counted(count: number, one: string, many: string) {
    if (count === 0) {
        return "";
    }
    return `${count} ${count === 1 ? one : many}`;
}

async function readJson(files: PluginFiles, path: string): Promise<unknown> {
    try {
        const text = await files.read(path);
        return JSON.parse(text);
    } catch {
        return null;
    }
}

// --- SKILL.md ---

// A SKILL.md's name and description from its frontmatter, and the markdown after it.
export function parseSkillMarkdown(markdown: string) {
    const text = markdown.replaceAll("\r\n", "\n");
    const frontmatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
    if (!frontmatter) {
        return {
            name: "",
            description: "",
            content: text,
        };
    }
    const [block, yaml] = frontmatter;
    const fields = frontmatterFields(yaml);
    const content = text.slice(block.length).replace(/^\n+/, "");
    return {
        name: fields.name ?? "",
        description: fields.description ?? "",
        content,
    };
}

// Top-level `key: value` pairs, enough for Agent Skills frontmatter: plain, quoted, and block
// (`|` or `>`) values, which can continue on indented lines. Nested maps are skipped.
function frontmatterFields(yaml: string) {
    const fields: Record<string, string> = {};
    const lines = yaml.split("\n");
    let index = 0;
    while (index < lines.length) {
        const keyLine = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[index]);
        index += 1;
        if (!keyLine) {
            continue;
        }
        const [, key, rest] = keyLine;
        const continuation = [];
        while (index < lines.length && /^(\s|$)/.test(lines[index])) {
            continuation.push(lines[index].trim());
            index += 1;
        }
        fields[key] = scalarValue(rest.trim(), continuation);
    }
    return fields;
}

function scalarValue(first: string, continuation: string[]) {
    if (/^[|>][+-]?$/.test(first)) {
        const separator = first.startsWith("|") ? "\n" : " ";
        const nonEmpty = continuation.filter((line) => line !== "");
        return nonEmpty.join(separator);
    }
    const parts = [first, ...continuation];
    const nonEmpty = parts.filter((part) => part !== "");
    return unquote(nonEmpty.join(" "));
}

function unquote(value: string) {
    if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
        return value.slice(1, -1).replaceAll("''", "'");
    }
    if (value.length >= 2 && value.startsWith("\"") && value.endsWith("\"")) {
        try {
            return JSON.parse(value) as string;
        } catch {
            return value.slice(1, -1);
        }
    }
    return value;
}

// --- Small helpers ---

// "./plugins/sentry/" becomes "plugins/sentry". Null for a path that climbs out of its folder.
function cleanPath(value: unknown) {
    if (typeof value !== "string") {
        return null;
    }
    const segments = value.split("/").filter((segment) => segment !== "" && segment !== ".");
    if (segments.some((segment) => segment === "..")) {
        return null;
    }
    return segments.join("/");
}

function joinPath(dir: string, name: string) {
    return dir ? `${dir}/${name}` : name;
}

function parentName(path: string) {
    const segments = path.split("/");
    return segments.at(-2) ?? "";
}

function githubRepo(value: unknown) {
    if (typeof value !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(value)) {
        return null;
    }
    return value;
}

function githubRepoOfUrl(value: unknown) {
    if (typeof value !== "string") {
        return null;
    }
    const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(value);
    if (!match) {
        return null;
    }
    const [, owner, repo] = match;
    return `${owner}/${repo}`;
}

// Only https links reach the page, so a listing can't smuggle in a `javascript:` URL.
export function httpsUrl(value: unknown) {
    if (typeof value !== "string" || !URL.canParse(value)) {
        return null;
    }
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
}

// "data-analytics" becomes "Data analytics".
export function categoryLabel(value: unknown, fallback = "Other") {
    if (typeof value !== "string" || !value) {
        return fallback;
    }
    const words = value.replaceAll("-", " ");
    return words.charAt(0).toUpperCase() + words.slice(1);
}

// "adobe-for-creativity" becomes "Adobe For Creativity".
function titleFromName(name: string) {
    const words = name.split(/[-_]/).filter((word) => word !== "");
    const capitalized = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1));
    return capitalized.join(" ");
}

function uniqueName(base: string, taken: string[]) {
    let name = base;
    let suffix = 2;
    while (taken.includes(name)) {
        name = `${base}_${suffix}`;
        suffix += 1;
    }
    return name;
}

async function mapLimited<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>) {
    const results: R[] = [];
    let next = 0;
    async function worker() {
        while (next < items.length) {
            const index = next;
            next += 1;
            results[index] = await run(items[index]);
        }
    }
    const workers = Array.from({ length: Math.min(limit, items.length) }, worker);
    await Promise.all(workers);
    return results;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
