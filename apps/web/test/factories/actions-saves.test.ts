import { DEFAULT_MODEL, ORCHESTRATOR_SLOT, type AgentData } from "@foundry/factory";
import { getDb } from "@foundry/factory/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signUpWithCookie } from "../../../../test/support/accounts";
import { actAs, rowsOf } from "../../../../test/support/actions";
import { resetDatabase } from "../../../../test/support/database";
import { seedFactory } from "../../../../test/support/seed";
import { deleteItem, saveAgent, saveChannel, saveConnection, saveConnectionKey } from "../../app/factories/actions";

vi.mock("next/headers", async () => (await import("../../../../test/support/actions")).nextHeaders);
vi.mock("next/navigation", async () => (await import("../../../../test/support/actions")).nextNavigation);

// Saves and deletes that could leak between factories or throw away state, through the real
// actions and a real database.

const CONNECTION_URL = "https://example.com/mcp";

// A factory with an orchestrator, two skills, a gated tool, and a signed-in connection with an
// API key.
async function seedLibrary(name: string, ownerId: string) {
    const seeded = await seedFactory({
        name,
        ownerId,
        skills: [{ name: "triage" }, { name: "escalate" }],
        tools: [{ name: "classify", template: "decide" }],
        connections: [
            {
                name: "docs",
                url: CONNECTION_URL,
                headers: { "x-api-key": "${DOCS_KEY}" },
                keys: { DOCS_KEY: "docs-key" },
                signedIn: true,
            },
        ],
        orchestratorAttach: {
            skills: ["triage"],
            tools: ["classify"],
            connections: ["docs"],
        },
        gates: [{ toolKey: "classify", run: "always", result: "never" }],
    });
    const connectionId = seeded.connections.docs;
    // Connection tools are gated by `<connectionId>:<toolName>`.
    await getDb().toolGate.create({
        data: {
            factoryId: seeded.id,
            toolKey: `${connectionId}:search`,
            run: "always",
            result: "never",
        },
    });
    return seeded;
}

// The orchestrator as the builder sends it, with the given attachments.
function orchestratorData(id: string, attachments: Pick<AgentData, "skillIds" | "toolIds" | "connectionIds">): AgentData {
    return {
        id,
        slot: ORCHESTRATOR_SLOT,
        name: "Support Desk",
        description: "",
        model: DEFAULT_MODEL,
        instructions: "",
        plugins: [],
        toolAllow: {},
        y: 0,
        ...attachments,
    };
}

let ada: { userId: string; cookie: string };
let grace: { userId: string; cookie: string };
let factoryA: Awaited<ReturnType<typeof seedLibrary>>;
let factoryB: Awaited<ReturnType<typeof seedLibrary>>;

beforeEach(async () => {
    await resetDatabase();
    ada = await signUpWithCookie("ada@example.com");
    grace = await signUpWithCookie("grace@example.com");
    factoryA = await seedLibrary("Support Desk", ada.userId);
    factoryB = await seedLibrary("Research Lab", grace.userId);
});

describe("saveAgent", () => {
    it("attaches only the factory's own library items", async () => {
        actAs(ada.cookie);
        const agent = orchestratorData(factoryA.orchestratorId, {
            skillIds: [factoryA.skills.triage, factoryB.skills.triage],
            toolIds: [factoryA.tools.classify, factoryB.tools.classify],
            connectionIds: [factoryA.connections.docs, factoryB.connections.docs],
        });

        await saveAgent(factoryA.id, agent);

        const db = getDb();
        const agentSkills = await db.agentSkill.findMany({ where: { agentId: factoryA.orchestratorId } });
        const agentTools = await db.agentTool.findMany({ where: { agentId: factoryA.orchestratorId } });
        const agentConnections = await db.agentConnection.findMany({ where: { agentId: factoryA.orchestratorId } });
        const skillIds = agentSkills.map((row) => row.skillId);
        const toolIds = agentTools.map((row) => row.toolId);
        const connectionIds = agentConnections.map((row) => row.connectionId);
        expect(skillIds).toEqual([factoryA.skills.triage]);
        expect(toolIds).toEqual([factoryA.tools.classify]);
        expect(connectionIds).toEqual([factoryA.connections.docs]);
    });

    it("refuses an agent id from another factory and leaves that factory alone", async () => {
        const rowsBefore = await rowsOf(factoryA.id);
        actAs(grace.cookie);
        // A subagent slot, so only the id collides.
        const agent: AgentData = {
            ...orchestratorData(factoryA.orchestratorId, {
                skillIds: [],
                toolIds: [],
                connectionIds: [],
            }),
            slot: 1,
            name: "Hijacker",
        };

        const save = saveAgent(factoryB.id, agent);

        // TODO: give a clear error. Today the upsert misses B's row, tries to create one with A's
        // id, and Prisma's unique-key error surfaces.
        await expect(save).rejects.toThrow("Unique constraint failed");
        const rowsAfter = await rowsOf(factoryA.id);
        expect(rowsAfter).toEqual(rowsBefore);
    });

    it("replaces attachments rather than merging them", async () => {
        actAs(ada.cookie);
        const withTriage = orchestratorData(factoryA.orchestratorId, {
            skillIds: [factoryA.skills.triage],
            toolIds: [],
            connectionIds: [],
        });
        const withEscalate = orchestratorData(factoryA.orchestratorId, {
            skillIds: [factoryA.skills.escalate],
            toolIds: [],
            connectionIds: [],
        });

        await saveAgent(factoryA.id, withTriage);
        await saveAgent(factoryA.id, withEscalate);

        const agentSkills = await getDb().agentSkill.findMany({ where: { agentId: factoryA.orchestratorId } });
        const skillIds = agentSkills.map((row) => row.skillId);
        expect(skillIds).toEqual([factoryA.skills.escalate]);
    });
});

describe("saveConnection", () => {
    it("signs the connection out and deletes its API keys when its URL changes", async () => {
        actAs(ada.cookie);
        const connectionId = factoryA.connections.docs;

        await saveConnection(factoryA.id, {
            id: connectionId,
            name: "docs",
            url: "https://example.com/other-mcp",
            service: null,
            headers: {},
            savedKeys: [],
            signIn: null,
        });

        const db = getDb();
        const connection = await db.connection.findUniqueOrThrow({ where: { id: connectionId } });
        const credential = await db.connectionCredential.findUnique({ where: { connectionId } });
        const keys = await db.connectionSecret.findMany({ where: { connectionId } });
        expect(connection.url).toBe("https://example.com/other-mcp");
        expect(credential).toBeNull();
        expect(keys).toEqual([]);
    });

    it("keeps the sign-in, API keys, and headers when the URL is the same", async () => {
        actAs(ada.cookie);
        const connectionId = factoryA.connections.docs;

        await saveConnection(factoryA.id, {
            id: connectionId,
            name: "docs",
            url: CONNECTION_URL,
            service: null,
            headers: { "x-api-key": "${OTHER_KEY}" },
            savedKeys: [],
            signIn: null,
        });

        const db = getDb();
        const connection = await db.connection.findUniqueOrThrow({ where: { id: connectionId } });
        const credential = await db.connectionCredential.findUnique({ where: { connectionId } });
        const keys = await db.connectionSecret.findMany({ where: { connectionId } });
        expect(credential?.serverUrl).toBe(CONNECTION_URL);
        expect(keys.map((key) => key.name)).toEqual(["DOCS_KEY"]);
        expect(connection.headers).toEqual({ "x-api-key": "${DOCS_KEY}" });
    });
});

describe("saveConnectionKey", () => {
    it("stores a key the connection's headers use, encrypted", async () => {
        actAs(ada.cookie);
        const connectionId = factoryA.connections.docs;

        await saveConnectionKey(factoryA.id, connectionId, "DOCS_KEY", "new-docs-key");

        const key = await getDb().connectionSecret.findFirstOrThrow({ where: { connectionId } });
        expect(key.name).toBe("DOCS_KEY");
        expect(key.encrypted).not.toContain("new-docs-key");
    });

    it("refuses a key the connection's headers don't use", async () => {
        actAs(ada.cookie);
        const connectionId = factoryA.connections.docs;

        const saving = saveConnectionKey(factoryA.id, connectionId, "OTHER_KEY", "value");

        await expect(saving).rejects.toThrow("This connection doesn't use OTHER_KEY.");
        const keys = await getDb().connectionSecret.findMany({ where: { connectionId } });
        expect(keys.map((key) => key.name)).toEqual(["DOCS_KEY"]);
    });

    it("won't touch another factory's connection", async () => {
        actAs(ada.cookie);
        const gracesConnectionId = factoryB.connections.docs;
        const before = await getDb().connectionSecret.findMany({ where: { connectionId: gracesConnectionId } });

        const saving = saveConnectionKey(factoryA.id, gracesConnectionId, "DOCS_KEY", "value");

        await expect(saving).rejects.toThrow();
        const after = await getDb().connectionSecret.findMany({ where: { connectionId: gracesConnectionId } });
        expect(after).toEqual(before);
    });
});

describe("saveChannel", () => {
    async function createLinkedChannel() {
        return getDb().channel.create({
            data: {
                factoryId: factoryA.id,
                kind: "discord",
                placeId: "1100000000000000001",
                linkCode: "foundry-abcdefghjk",
                linkCodeExpiresAt: new Date(Date.now() + 60_000),
            },
        });
    }

    it("unlinks a channel moved to another platform", async () => {
        const channel = await createLinkedChannel();
        actAs(ada.cookie);

        await saveChannel(factoryA.id, {
            id: channel.id,
            kind: "telegram",
            enabled: true,
            y: 0,
            placeId: null,
        });

        const saved = await getDb().channel.findUniqueOrThrow({ where: { id: channel.id } });
        expect(saved.kind).toBe("telegram");
        expect(saved.placeId).toBeNull();
        expect(saved.linkCode).toBeNull();
    });

    it("keeps the link through other edits, whatever the builder sends", async () => {
        const channel = await createLinkedChannel();
        actAs(ada.cookie);

        await saveChannel(factoryA.id, {
            id: channel.id,
            kind: "discord",
            enabled: false,
            y: 40,
            placeId: "1100000000000000009",
        });

        const saved = await getDb().channel.findUniqueOrThrow({ where: { id: channel.id } });
        expect(saved.enabled).toBe(false);
        expect(saved.placeId).toBe("1100000000000000001");
        expect(saved.linkCode).toBe("foundry-abcdefghjk");
    });
});

describe("deleteItem", () => {
    it("refuses to delete the orchestrator", async () => {
        actAs(ada.cookie);

        const deletion = deleteItem(factoryA.id, "agents", factoryA.orchestratorId);

        // TODO: refuse with an error. Today the delete matches no row and returns quietly.
        await expect(deletion).resolves.toBeUndefined();
        const orchestrator = await getDb().agent.findUnique({ where: { id: factoryA.orchestratorId } });
        expect(orchestrator).not.toBeNull();
    });

    it("removes a deleted skill's attachments", async () => {
        actAs(ada.cookie);
        const skillId = factoryA.skills.triage;

        await deleteItem(factoryA.id, "skills", skillId);

        const agentSkills = await getDb().agentSkill.findMany({ where: { skillId } });
        expect(agentSkills).toEqual([]);
    });

    it("removes a deleted tool's gate", async () => {
        actAs(ada.cookie);
        const toolId = factoryA.tools.classify;

        await deleteItem(factoryA.id, "tools", toolId);

        const toolGates = await getDb().toolGate.findMany({ where: { toolKey: toolId } });
        expect(toolGates).toEqual([]);
    });

    it("removes a deleted connection's credential and tool gates", async () => {
        actAs(ada.cookie);
        const connectionId = factoryA.connections.docs;

        await deleteItem(factoryA.id, "connections", connectionId);

        const db = getDb();
        const credential = await db.connectionCredential.findUnique({ where: { connectionId } });
        const connectionGates = await db.toolGate.findMany({
            where: {
                toolKey: { startsWith: `${connectionId}:` },
            },
        });
        const remainingGates = await db.toolGate.findMany({ where: { factoryId: factoryA.id } });
        const remainingKeys = remainingGates.map((gate) => gate.toolKey);
        expect(credential).toBeNull();
        expect(connectionGates).toEqual([]);
        expect(remainingKeys).toEqual([factoryA.tools.classify]);
    });

    it("leaves another factory's skill in place", async () => {
        const rowsBefore = await rowsOf(factoryB.id);
        actAs(ada.cookie);

        await deleteItem(factoryA.id, "skills", factoryB.skills.triage);

        const rowsAfter = await rowsOf(factoryB.id);
        expect(rowsAfter).toEqual(rowsBefore);
    });
});
