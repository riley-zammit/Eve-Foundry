import { PLUGINS, type FactoryData } from "@foundry/factory";
import { describe, expect, it } from "vitest";
import { linkedPlace, searchToolkit, toolkitEntries } from "../../../../app/factories/[factoryId]/_components/builder";

// A linked channel's place id says whether it answers a group of people or one person, which
// changes how the inspector tells people to message the factory.

describe("linkedPlace", () => {
    it("tells a Discord server from a DM with the bot", () => {
        const server = linkedPlace("discord", "1100000000000000001");
        const dm = linkedPlace("discord", "dm:1200000000000000002");

        expect(server).toBe("group");
        expect(dm).toBe("private");
    });

    it("tells a Telegram group, by its negative id, from a private chat", () => {
        const group = linkedPlace("telegram", "-1001234567890");
        const privateChat = linkedPlace("telegram", "123456789");

        expect(group).toBe("group");
        expect(privateChat).toBe("private");
    });
});

// The library and the agent card's picker list the same toolkit entries and search them the same way.

const factory: FactoryData = {
    id: "factory",
    name: "Blog factory",
    agents: [],
    skills: [
        {
            id: "skill-tone",
            name: "no-ai-slop",
            description: "Edit drafts into sharper prose",
            content: "",
        },
    ],
    connections: [
        {
            id: "connection-draft",
            name: "crm",
            url: "",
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
            id: "tool-art",
            template: "generate_image",
            name: "hero_image",
            description: "",
            model: "openai/gpt-image-2",
        },
    ],
    toolGates: {
        "tool-art": {
            run: "always",
            result: "never",
            criterion: "",
        },
    },
    pluginSecrets: {},
    installedPlugins: [
        {
            id: "installed-sentry",
            sourceId: "claude-plugins-official/sentry",
            title: "Sentry Tools",
            description: "Triage Sentry issues",
            author: "",
            detailsUrl: null,
            skills: [],
            servers: [],
            leftOut: [],
        },
    ],
    folders: [],
};

const entries = toolkitEntries(factory);

function namesOf(found: typeof entries) {
    return found.map((entry) => entry.name);
}

describe("toolkitEntries", () => {
    it("lists skills, plugins, tools, then connections, like the library", () => {
        const collections = entries.map((entry) => entry.collection);
        const builtInTitles = Object.values(PLUGINS).map((plugin) => plugin.title);

        expect([...new Set(collections)]).toEqual(["skills", "plugins", "tools", "connections"]);
        expect(namesOf(entries)).toEqual(["no-ai-slop", ...builtInTitles, "Sentry Tools", "hero_image", "crm"]);
    });

    it("describes a tool by its template, model, and gate, and a connection without a URL as such", () => {
        const tool = entries.find((entry) => entry.id === "tool-art");
        const connection = entries.find((entry) => entry.id === "connection-draft");

        expect(tool?.detail).toBe("Create or edit images with an image model · openai/gpt-image-2 · asks before running");
        expect(connection?.detail).toBe("No URL yet");
    });
});

describe("searchToolkit", () => {
    it("matches the name or the detail, ignoring case and spaces", () => {
        expect(namesOf(searchToolkit(entries, " HERO "))).toEqual(["hero_image"]);
        expect(namesOf(searchToolkit(entries, "sharper"))).toEqual(["no-ai-slop"]);
        expect(namesOf(searchToolkit(entries, "sentry"))).toEqual(["Sentry Tools"]);
    });

    it("keeps everything for an empty search", () => {
        expect(searchToolkit(entries, "  ")).toEqual(entries);
    });
});
