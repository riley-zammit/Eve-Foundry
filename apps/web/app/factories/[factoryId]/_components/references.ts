import { parseReferences, PLUGINS, referenceText, toSlug, type AgentData, type FactoryData, type Reference, type ReferenceKind } from "@foundry/factory";
import { ATTACH_FIELD } from "./builder";

// What instructions and skills can name: only what the library lists. Tools and skills inside a
// plugin, a connection's single tools, and run_code aren't offered.
export type ReferenceOption = Reference & {
    // The library item's id.
    id: string;
    // What the library shows: a plugin's title, else the name.
    label: string;
};

// Agents that are missing items some text names, and which ones.
export type MissingReferences = {
    agent: AgentData;
    options: ReferenceOption[];
};

const COLLECTION_OF = {
    skill: "skills",
    plugin: "plugins",
    tool: "tools",
    connection: "connections",
} as const satisfies Record<ReferenceKind, keyof typeof ATTACH_FIELD>;

export function referenceOptions(factory: FactoryData): ReferenceOption[] {
    const skills = factory.skills.map(({ id, name }) => option("skill", id, name, name));
    const builtInPlugins = Object.entries(PLUGINS).map(([id, plugin]) => option("plugin", id, id, plugin.title));
    // A catalog plugin's id isn't readable, so it goes by its title.
    const installedPlugins = factory.installedPlugins.map(({ id, title }) => option("plugin", id, toSlug(title), title));
    const tools = factory.tools.map(({ id, name }) => option("tool", id, name, name));
    const connections = factory.connections.map(({ id, name }) => option("connection", id, name, name));
    const options = [...skills, ...builtInPlugins, ...installedPlugins, ...tools, ...connections];
    // A title with no letters makes no name.
    return options.filter((item) => item.name !== "");
}

function option(kind: ReferenceKind, id: string, name: string, label: string): ReferenceOption {
    return {
        kind,
        id,
        name,
        label,
    };
}

// The first option a reference names, or undefined when the library has nothing by that name.
function findOption(options: ReferenceOption[], reference: Reference) {
    return options.find((item) => item.kind === reference.kind && item.name === reference.name);
}

export function unknownReferences(text: string, options: ReferenceOption[]) {
    const references = parseReferences(text);
    return references.filter((reference) => !findOption(options, reference));
}

// Each agent that lacks something the text names, with what it lacks. Names that aren't in the
// library are left out: nothing can be added for them.
export function missingReferences(text: string, agents: AgentData[], options: ReferenceOption[]): MissingReferences[] {
    const references = parseReferences(text);
    const named = references.flatMap((reference) => findOption(options, reference) ?? []);
    return agents.flatMap((agent) => {
        const missing = named.filter((item) => !isAttached(agent, item));
        if (missing.length === 0) {
            return [];
        }
        return [{
            agent,
            options: missing,
        }];
    });
}

function isAttached(agent: AgentData, item: ReferenceOption) {
    const field = ATTACH_FIELD[COLLECTION_OF[item.kind]];
    return agent[field].includes(item.id);
}

// The agent with these items attached. A connection comes with all of its tools, as when it's
// dragged onto the agent.
export function withReferences(agent: AgentData, options: ReferenceOption[]): AgentData {
    let next = agent;
    for (const item of options) {
        if (isAttached(next, item)) {
            continue;
        }
        const field = ATTACH_FIELD[COLLECTION_OF[item.kind]];
        const toolAllow = item.kind === "connection"
            ? {
                ...next.toolAllow,
                [item.id]: null,
            }
            : next.toolAllow;
        next = {
            ...next,
            [field]: [...next[field], item.id],
            toolAllow,
        };
    }
    return next;
}

// How a missing item reads in the builder, like "Web Search (plugin)".
export function describeOption(item: ReferenceOption) {
    return `${item.label} (${item.kind})`;
}

// The `@` being typed right before the caret and what follows it so far, or null when there's none.
export function queryAt(text: string, caret: number) {
    const match = /(?<![\w@])@([\w:-]*)$/.exec(text.slice(0, caret));
    if (!match) {
        return null;
    }
    return {
        start: match.index,
        text: match[1].toLowerCase(),
    };
}

// Options whose reference or label holds the query. A query that's already a whole reference
// matches nothing, so Enter after one still starts a new line.
export function matchingOptions(options: ReferenceOption[], query: string) {
    const isComplete = options.some((item) => referenceText(item) === `@${query}`);
    if (isComplete) {
        return [];
    }
    return options.filter((item) => referenceText(item).includes(query) || item.label.toLowerCase().includes(query));
}
