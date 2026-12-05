import { DEFAULT_MODEL, ORCHESTRATOR_SLOT } from "@foundry/factory";
import { getDb } from "@foundry/factory/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signUpWithCookie } from "../../../../test/support/accounts";
import { actAs, RedirectError, rowsOf } from "../../../../test/support/actions";
import { resetDatabase } from "../../../../test/support/database";
import * as actions from "../../app/factories/actions";
import * as channels from "../../app/factories/channels";
import * as chats from "../../app/factories/chats";
import * as connect from "../../app/factories/connect";

vi.mock("next/headers", async () => (await import("../../../../test/support/actions")).nextHeaders);
vi.mock("next/navigation", async () => (await import("../../../../test/support/actions")).nextNavigation);

// Every server action that takes a factory id refuses anyone but the factory's owner, through the
// real actions and a real database.

type Seed = {
    factoryId: string;
    agentId: string;
    skillId: string;
    toolId: string;
    connectionId: string;
    channelId: string;
};

// One call per action, with arguments it would accept from the owner. A new action has to be
// added here, or the coverage test fails.
const ACTION_CALLS: Record<string, (seed: Seed) => Promise<unknown>> = {
    saveAgent: (seed) => actions.saveAgent(seed.factoryId, {
        id: "new-agent",
        slot: 1,
        name: "Researcher",
        description: "",
        model: DEFAULT_MODEL,
        instructions: "",
        plugins: [],
        skillIds: [seed.skillId],
        toolIds: [seed.toolId],
        connectionIds: [seed.connectionId],
        toolAllow: {},
        y: 0,
    }),
    saveSkill: (seed) => actions.saveSkill(seed.factoryId, {
        id: "new-skill",
        name: "n",
        description: "",
        content: "",
    }),
    saveConnection: (seed) => actions.saveConnection(seed.factoryId, {
        id: seed.connectionId,
        name: "docs",
        url: "https://example.com/other-mcp",
        service: null,
        headers: {},
        savedKeys: [],
        signIn: null,
    }),
    saveTool: (seed) => actions.saveTool(seed.factoryId, {
        id: "new-tool",
        template: "decide",
        name: "classify",
        description: "",
        model: "",
    }),
    saveChannel: (seed) => actions.saveChannel(seed.factoryId, {
        id: "new-channel",
        kind: "telegram",
        enabled: true,
        y: 0,
        placeId: null,
    }),
    saveSchedule: (seed) => actions.saveSchedule(seed.factoryId, {
        id: "new-schedule",
        name: "Morning",
        cron: "0 9 * * *",
        task: "Say hi",
        enabled: true,
        y: 0,
    }),
    saveFolders: (seed) => actions.saveFolders(seed.factoryId, [
        {
            id: "folder",
            collection: "skills",
            name: "Folder",
            itemIds: [seed.skillId],
        },
    ]),
    deleteItem: (seed) => actions.deleteItem(seed.factoryId, "skills", seed.skillId),
    addPlugin: (seed) => actions.addPlugin(seed.factoryId, "claude-plugins-official/sentry"),
    removePlugin: (seed) => actions.removePlugin(seed.factoryId, "plugin"),
    savePluginSecret: (seed) => actions.savePluginSecret(seed.factoryId, "browser", "API_TOKEN", "secret"),
    saveConnectionKey: (seed) => actions.saveConnectionKey(seed.factoryId, seed.connectionId, "DOCS_TOKEN", "secret"),
    saveToolGate: (seed) => actions.saveToolGate(seed.factoryId, seed.toolId, {
        run: "never",
        result: "never",
        criterion: "",
    }),
    listMcpTools: (seed) => connect.listMcpTools({
        factoryId: seed.factoryId,
        connectionId: seed.connectionId,
        url: "https://example.com/mcp",
    }),
    signOutOfConnection: (seed) => connect.signOutOfConnection(seed.factoryId, seed.connectionId),
    startChannelLink: (seed) => channels.startChannelLink(seed.factoryId, seed.channelId),
    channelPlace: (seed) => channels.channelPlace(seed.factoryId, seed.channelId),
    unlinkChannel: (seed) => channels.unlinkChannel(seed.factoryId, seed.channelId),
    listChats: (seed) => chats.listChats(seed.factoryId),
};

// Ada's factory, with one of everything an action could change.
async function seedFactory(ownerId: string): Promise<Seed> {
    const db = getDb();
    const factory = await db.factory.create({
        data: {
            name: "Support Desk",
            ownerId,
            skills: {
                create: {
                    name: "triage",
                    content: "Sort the tickets.",
                },
            },
            tools: {
                create: {
                    template: "decide",
                    name: "decide",
                },
            },
            connections: {
                create: {
                    name: "docs",
                    url: "https://example.com/mcp",
                    headers: { authorization: "Bearer ${DOCS_TOKEN}" },
                    credential: {
                        create: {
                            method: "client-metadata",
                            serverUrl: "https://example.com/mcp",
                            encrypted: "sealed",
                            signedInAt: new Date(),
                        },
                    },
                },
            },
            channels: {
                create: {
                    kind: "discord",
                    placeId: "1100000000000000001",
                },
            },
        },
        include: {
            skills: true,
            tools: true,
            connections: true,
            channels: true,
        },
    });
    const [skill] = factory.skills;
    const [tool] = factory.tools;
    const [connection] = factory.connections;
    const [channel] = factory.channels;
    const agent = await db.agent.create({
        data: {
            factoryId: factory.id,
            slot: ORCHESTRATOR_SLOT,
            name: "Support Desk",
            model: DEFAULT_MODEL,
            skills: {
                create: { skillId: skill.id },
            },
            tools: {
                create: { toolId: tool.id },
            },
            connections: {
                create: { connectionId: connection.id },
            },
        },
    });
    await db.toolGate.create({
        data: {
            factoryId: factory.id,
            toolKey: tool.id,
            run: "always",
        },
    });
    return {
        factoryId: factory.id,
        agentId: agent.id,
        skillId: skill.id,
        toolId: tool.id,
        connectionId: connection.id,
        channelId: channel.id,
    };
}

// The error an action threw, so a test can check its type and fields.
async function errorFrom(call: Promise<unknown>) {
    try {
        await call;
    } catch (error) {
        return error;
    }
    throw new Error("Expected the action to throw.");
}

let ada: { userId: string; cookie: string };
let grace: { userId: string; cookie: string };
let seed: Seed;
let rowsBefore: Awaited<ReturnType<typeof rowsOf>>;

beforeEach(async () => {
    await resetDatabase();
    ada = await signUpWithCookie("ada@example.com");
    grace = await signUpWithCookie("grace@example.com");
    seed = await seedFactory(ada.userId);
    rowsBefore = await rowsOf(seed.factoryId);
});

it("covers every exported action", () => {
    const exported = { ...actions, ...connect, ...channels, ...chats };
    const exportedActions = Object.entries(exported).filter(([, value]) => typeof value === "function");
    const actionNames = exportedActions.map(([name]) => name);
    const checkedNames = actionNames.filter((name) => name !== "createFactory");

    const coveredNames = Object.keys(ACTION_CALLS);

    expect(checkedNames.sort()).toEqual(coveredNames.sort());
});

const ACTION_TABLE = Object.entries(ACTION_CALLS);

describe.each(ACTION_TABLE)("%s", (_name, call) => {
    it("refuses someone who doesn't own the factory", async () => {
        actAs(grace.cookie);

        const refusal = call(seed);

        await expect(refusal).rejects.toThrow("This factory doesn't exist.");
        const rowsAfter = await rowsOf(seed.factoryId);
        expect(rowsAfter).toEqual(rowsBefore);
    });

    it("sends a signed-out caller to sign in", async () => {
        actAs(null);

        const signedOutCall = call(seed);
        const error = await errorFrom(signedOutCall);

        expect(error).toBeInstanceOf(RedirectError);
        expect(error).toMatchObject({ path: "/sign-in" });
        const rowsAfter = await rowsOf(seed.factoryId);
        expect(rowsAfter).toEqual(rowsBefore);
    });
});

describe("createFactory", () => {
    it("makes the factory for the signed-in person and opens it", async () => {
        actAs(ada.cookie);
        const formData = new FormData();
        formData.set("name", "Support Desk");

        const creation = actions.createFactory(formData);
        const error = await errorFrom(creation);

        const created = await getDb().factory.findFirstOrThrow({
            where: {
                id: { not: seed.factoryId },
            },
            include: {
                agents: true,
                tools: true,
                channels: true,
            },
        });
        expect(error).toBeInstanceOf(RedirectError);
        expect(error).toMatchObject({ path: `/factories/${created.id}` });
        expect(created.ownerId).toBe(ada.userId);
        const [orchestrator] = created.agents;
        expect(created.agents).toHaveLength(1);
        expect(orchestrator.slot).toBe(ORCHESTRATOR_SLOT);
        expect(orchestrator.name).toBe("Support Desk");
        expect(orchestrator.plugins).toEqual(["web_search"]);
        expect(created.tools).toEqual([]);
        const channelKinds = created.channels.map((channel) => channel.kind);
        expect(channelKinds).toEqual(["web"]);
    });

    it("sends a signed-out caller to sign in and makes nothing", async () => {
        actAs(null);
        const formData = new FormData();
        formData.set("name", "Support Desk");

        const creation = actions.createFactory(formData);
        const error = await errorFrom(creation);

        expect(error).toBeInstanceOf(RedirectError);
        expect(error).toMatchObject({ path: "/sign-in" });
        const factoryCount = await getDb().factory.count();
        expect(factoryCount).toBe(1);
    });
});
