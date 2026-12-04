import { getDb } from "@foundry/factory/db";
import { browserHeaders } from "./accounts";

// Server actions read the signed-in person from `next/headers` and leave with `next/navigation`'s
// redirect. Vitest hoists `vi.mock` per file, so paste these two lines at the top of each action
// test file (with the path to this file):
//
//     vi.mock("next/headers", async () => (await import("../../../../test/support/actions")).nextHeaders);
//     vi.mock("next/navigation", async () => (await import("../../../../test/support/actions")).nextNavigation);

let currentHeaders = browserHeaders();

// The person the next action runs as. Null is signed out.
export function actAs(cookie: string | null) {
    currentHeaders = browserHeaders(cookie ?? undefined);
}

// What the mocked `redirect` throws, so a test can see where the action sent the browser.
export class RedirectError extends Error {
    readonly path: string;

    constructor(path: string) {
        super(`Redirected to ${path}`);
        this.path = path;
    }
}

export const nextHeaders = {
    headers: async () => currentHeaders,
};

export const nextNavigation = {
    redirect: (path: string): never => {
        throw new RedirectError(path);
    },
};

// Every row that belongs to the factory, in a stable order, so a test can check that an action
// changed nothing.
export async function rowsOf(factoryId: string) {
    const db = getDb();
    const factory = await db.factory.findUnique({ where: { id: factoryId } });
    const agents = await db.agent.findMany({
        where: { factoryId },
        orderBy: { id: "asc" },
    });
    const skills = await db.skill.findMany({
        where: { factoryId },
        orderBy: { id: "asc" },
    });
    const tools = await db.tool.findMany({
        where: { factoryId },
        orderBy: { id: "asc" },
    });
    const connections = await db.connection.findMany({
        where: { factoryId },
        orderBy: { id: "asc" },
    });
    const channels = await db.channel.findMany({
        where: { factoryId },
        orderBy: { id: "asc" },
    });
    const schedules = await db.schedule.findMany({
        where: { factoryId },
        orderBy: { id: "asc" },
    });
    const toolGates = await db.toolGate.findMany({
        where: { factoryId },
        orderBy: { toolKey: "asc" },
    });
    const installedPlugins = await db.installedPlugin.findMany({
        where: { factoryId },
        orderBy: { id: "asc" },
    });
    const pluginSecrets = await db.pluginSecret.findMany({
        where: { factoryId },
        orderBy: [{ pluginId: "asc" }, { name: "asc" }],
    });
    const agentSkills = await db.agentSkill.findMany({
        where: { agent: { factoryId } },
        orderBy: [{ agentId: "asc" }, { skillId: "asc" }],
    });
    const agentTools = await db.agentTool.findMany({
        where: { agent: { factoryId } },
        orderBy: [{ agentId: "asc" }, { toolId: "asc" }],
    });
    const agentConnections = await db.agentConnection.findMany({
        where: { agent: { factoryId } },
        orderBy: [{ agentId: "asc" }, { connectionId: "asc" }],
    });
    const credentials = await db.connectionCredential.findMany({
        where: { connection: { factoryId } },
        orderBy: { connectionId: "asc" },
    });
    const connectionSecrets = await db.connectionSecret.findMany({
        where: { connection: { factoryId } },
        orderBy: [{ connectionId: "asc" }, { name: "asc" }],
    });
    return {
        factory,
        agents,
        skills,
        tools,
        connections,
        channels,
        schedules,
        toolGates,
        installedPlugins,
        pluginSecrets,
        agentSkills,
        agentTools,
        agentConnections,
        credentials,
        connectionSecrets,
    };
}
