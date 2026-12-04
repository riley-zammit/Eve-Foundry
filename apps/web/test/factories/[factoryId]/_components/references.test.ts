import type { AgentData, FactoryData } from "@foundry/factory";
import { describe, expect, it } from "vitest";
import { matchingOptions, missingReferences, queryAt, referenceOptions, unknownReferences, withReferences } from "../../../../app/factories/[factoryId]/_components/references";

// `@kind:name` references in instructions and skills: what they can name, which agents lack it,
// and what adding it changes.

function agent(id: string, attached: Partial<AgentData> = {}): AgentData {
    return {
        id,
        slot: 0,
        name: id,
        description: "",
        model: "",
        instructions: "",
        plugins: [],
        skillIds: [],
        toolIds: [],
        connectionIds: [],
        toolAllow: {},
        y: 0,
        ...attached,
    };
}

const factory: FactoryData = {
    id: "factory",
    name: "Support Desk",
    agents: [],
    skills: [
        {
            id: "skill-triage",
            name: "triage",
            description: "",
            content: "",
        },
    ],
    connections: [
        {
            id: "connection-linear",
            name: "linear",
            url: "https://mcp.linear.app/mcp",
            service: null,
            headers: {},
            savedKeys: [],
            signIn: null,
        },
    ],
    channels: [],
    schedules: [],
    tools: [
        {
            id: "tool-classify",
            template: "decide",
            name: "classify",
            description: "",
            model: "",
        },
    ],
    toolGates: {},
    pluginSecrets: {},
    installedPlugins: [
        {
            id: "cm0installed",
            sourceId: "claude-plugins-official/sentry",
            title: "Sentry Tools",
            description: "",
            author: "",
            detailsUrl: null,
            skills: [],
            servers: [],
            leftOut: [],
        },
    ],
    folders: [],
};

const options = referenceOptions(factory);

describe("referenceOptions", () => {
    it("offers only library items, and names catalog plugins by their title", () => {
        const references = options.map(({ kind, name }) => `${kind}:${name}`);
        expect(references).toEqual([
            "skill:triage",
            "plugin:web_search",
            "plugin:image_editing",
            "plugin:video_editing",
            "plugin:browser",
            "plugin:sentry_tools",
            "tool:classify",
            "connection:linear",
        ]);
    });
});

describe("unknownReferences", () => {
    it("flags names the library doesn't have", () => {
        const unknown = unknownReferences("@tool:classify @tool:imagemagick @connection:github", options);
        expect(unknown).toEqual([
            { kind: "tool", name: "imagemagick" },
            { kind: "connection", name: "github" },
        ]);
    });
});

describe("missingReferences", () => {
    it("lists, per agent, only what that agent lacks", () => {
        const orchestrator = agent("orchestrator", { toolIds: ["tool-classify"] });
        const researcher = agent("researcher", { plugins: ["browser"] });
        const complete = agent("complete", {
            toolIds: ["tool-classify"],
            plugins: ["browser"],
        });
        const text = "Run @tool:classify, browse with @plugin:browser, and ignore @tool:missing.";

        const missing = missingReferences(text, [orchestrator, researcher, complete], options);

        const summary = missing.map((entry) => ({
            agent: entry.agent.id,
            items: entry.options.map((item) => item.id),
        }));
        expect(summary).toEqual([
            { agent: "orchestrator", items: ["browser"] },
            { agent: "researcher", items: ["tool-classify"] },
        ]);
    });
});

describe("withReferences", () => {
    it("attaches each kind once, and a connection with all of its tools", () => {
        const researcher = agent("researcher", {
            skillIds: ["skill-triage"],
            toolAllow: { other: ["search"] },
        });
        const [{ options: missing }] = missingReferences("@skill:triage @plugin:sentry_tools @tool:classify @connection:linear", [researcher], options);

        const next = withReferences(researcher, missing);

        expect(next.skillIds).toEqual(["skill-triage"]);
        expect(next.plugins).toEqual(["cm0installed"]);
        expect(next.toolIds).toEqual(["tool-classify"]);
        expect(next.connectionIds).toEqual(["connection-linear"]);
        expect(next.toolAllow).toEqual({
            other: ["search"],
            "connection-linear": null,
        });
    });
});

describe("suggestions while typing", () => {
    it("finds the @ before the caret, but not inside an email address", () => {
        expect(queryAt("Use @too", 8)).toEqual({ start: 4, text: "too" });
        expect(queryAt("Use @", 5)).toEqual({ start: 4, text: "" });
        expect(queryAt("ada@example", 11)).toBeNull();
        expect(queryAt("Use @tool:classify now", 22)).toBeNull();
    });

    it("matches the reference or the label, and stops once a reference is whole", () => {
        const byName = matchingOptions(options, "class").map((item) => item.name);
        expect(byName).toEqual(["classify"]);
        const byTitle = matchingOptions(options, "sentry").map((item) => item.name);
        expect(byTitle).toEqual(["sentry_tools"]);
        expect(matchingOptions(options, "tool:classify")).toEqual([]);
    });
});
