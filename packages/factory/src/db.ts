import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";
import {
    effectiveToolSettings,
    isAllowedMcpUrl,
    isPluginId,
    isPrebuiltTool,
    isServiceId,
    isSignInMethod,
    parseFolders,
    toolGate,
    type AgentConfig,
    type FactoryData,
    type InstalledPluginData,
    type PluginServer,
    type PluginSkill,
    type SignInStatus,
    type ToolGate,
} from "./index";

// One client per process; kept on globalThis so dev hot reloads don't open new pools.
const globalForDb = globalThis as { foundryDb?: PrismaClient };

export function getDb() {
    if (!globalForDb.foundryDb) {
        const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
        globalForDb.foundryDb = new PrismaClient({ adapter });
    }
    return globalForDb.foundryDb;
}

export async function listFactories(ownerId: string) {
    return getDb().factory.findMany({
        where: { ownerId },
        select: {
            id: true,
            name: true,
            updatedAt: true,
        },
        orderBy: { updatedAt: "desc" },
    });
}

// Every builder action and route that takes a factory id checks this first.
export async function ownsFactory(userId: string, factoryId: string) {
    const factory = await getDb().factory.findFirst({
        where: {
            id: factoryId,
            ownerId: userId,
        },
        select: { id: true },
    });
    return factory !== null;
}

// What the chat needs to decide who may talk to a factory. Null when it doesn't exist.
export async function getFactorySummary(factoryId: string) {
    return getDb().factory.findUnique({
        where: { id: factoryId },
        select: {
            name: true,
            ownerId: true,
        },
    });
}

// Everything the builder edits, with attachments flattened to id lists. Null unless the person
// owns it.
export async function getFactory(factoryId: string, ownerId: string): Promise<FactoryData | null> {
    const byCreation = { orderBy: { createdAt: "asc" as const } };
    const factory = await getDb().factory.findUnique({
        where: {
            id: factoryId,
            ownerId,
        },
        include: {
            agents: {
                orderBy: { slot: "asc" },
                include: {
                    skills: true,
                    tools: true,
                    connections: true,
                },
            },
            skills: byCreation,
            connections: {
                ...byCreation,
                // Status only: the tokens stay out of the builder.
                include: {
                    credential: {
                        select: {
                            method: true,
                            serverUrl: true,
                            signedInAt: true,
                            needsReconnect: true,
                        },
                    },
                },
            },
            channels: byCreation,
            schedules: byCreation,
            toolGates: true,
            tools: byCreation,
            // Names only: the encrypted values stay out of the builder.
            pluginSecrets: {
                select: {
                    pluginId: true,
                    name: true,
                },
            },
            installedPlugins: byCreation,
        },
    });
    if (!factory) {
        return null;
    }
    const agents = factory.agents.map(({ skills, tools, connections, factoryId: _factoryId, ...agent }) => ({
        ...agent,
        skillIds: skills.map((link) => link.skillId),
        toolIds: tools.map((link) => link.toolId),
        connectionIds: connections.map((link) => link.connectionId),
        toolAllow: Object.fromEntries(connections.map((link) => [
            link.connectionId,
            link.restrictTools ? link.allowedTools : null,
        ])),
    }));
    const skills = factory.skills.map(({ id, name, description, content }) => ({
        id,
        name,
        description,
        content,
    }));
    const connections = factory.connections.map(({ id, name, url, service, credential }) => ({
        id,
        name,
        url,
        service: service && isServiceId(service) ? service : null,
        signIn: signInStatus(url, credential),
    }));
    const channels = factory.channels.map(({ id, kind, enabled, y }) => ({
        id,
        kind,
        enabled,
        y,
    }));
    const schedules = factory.schedules.map(({ id, name, cron, task, enabled, y }) => ({
        id,
        name,
        cron,
        task,
        enabled,
        y,
    }));
    // A template that left the catalog drops out.
    const tools = factory.tools.flatMap(({ id, template, name, description, model }) => {
        if (!isPrebuiltTool(template)) {
            return [];
        }
        return [{
            id,
            template,
            name,
            description,
            model,
        }];
    });
    const pluginSecrets: Record<string, string[]> = {};
    for (const { pluginId, name } of factory.pluginSecrets) {
        pluginSecrets[pluginId] = [...(pluginSecrets[pluginId] ?? []), name];
    }
    return {
        id: factory.id,
        name: factory.name,
        agents,
        skills,
        connections,
        channels,
        schedules,
        tools,
        toolGates: gatesFromRows(factory.toolGates),
        pluginSecrets,
        installedPlugins: factory.installedPlugins.map(installedPluginData),
        folders: parseFolders(factory.folders),
    };
}

// --- Plugins from the plugin catalog ---

// Adding a listing again replaces its copy, so it picks up the plugin's latest skills.
export async function installPlugin(factoryId: string, plugin: Omit<InstalledPluginData, "id">): Promise<InstalledPluginData> {
    const fields = {
        title: plugin.title,
        description: plugin.description,
        author: plugin.author,
        detailsUrl: plugin.detailsUrl,
        skills: plugin.skills,
        servers: plugin.servers,
        leftOut: plugin.leftOut,
    };
    const row = await getDb().installedPlugin.upsert({
        where: { factoryId_sourceId: { factoryId, sourceId: plugin.sourceId } },
        create: {
            ...fields,
            factoryId,
            sourceId: plugin.sourceId,
        },
        update: fields,
    });
    return installedPluginData(row);
}

// Agents list the plugin by id without a foreign key, so it comes off them here.
export async function uninstallPlugin(factoryId: string, pluginId: string) {
    const db = getDb();
    const users = await db.agent.findMany({
        where: {
            factoryId,
            plugins: { has: pluginId },
        },
        select: {
            id: true,
            plugins: true,
        },
    });
    const detachAll = users.map((agent) => db.agent.update({
        where: { id: agent.id },
        data: { plugins: agent.plugins.filter((id) => id !== pluginId) },
    }));
    const deletePlugin = db.installedPlugin.deleteMany({
        where: {
            id: pluginId,
            factoryId,
        },
    });
    await db.$transaction([...detachAll, deletePlugin]);
}

// The plugin ids an agent can list: built-in plugins, and this factory's installed ones.
export async function attachablePluginIds(factoryId: string, pluginIds: string[]) {
    const installed = await getDb().installedPlugin.findMany({
        where: {
            factoryId,
            id: { in: pluginIds },
        },
        select: { id: true },
    });
    const installedIds = installed.map(({ id }) => id);
    return pluginIds.filter((id) => isPluginId(id) || installedIds.includes(id));
}

type InstalledPluginRow = {
    id: string;
    sourceId: string;
    title: string;
    description: string;
    author: string;
    detailsUrl: string | null;
    skills: unknown;
    servers: unknown;
    leftOut: string[];
};

function installedPluginData(row: InstalledPluginRow): InstalledPluginData {
    return {
        id: row.id,
        sourceId: row.sourceId,
        title: row.title,
        description: row.description,
        author: row.author,
        detailsUrl: row.detailsUrl,
        skills: parsePluginSkills(row.skills),
        servers: parsePluginServers(row.servers),
        leftOut: row.leftOut,
    };
}

// Only the install action writes these, but they arrive as JSON, so drop anything malformed.
function parsePluginSkills(value: unknown): PluginSkill[] {
    if (!Array.isArray(value)) {
        return [];
    }
    return value.filter((skill) => typeof skill?.name === "string" && typeof skill.description === "string" && typeof skill.content === "string");
}

function parsePluginServers(value: unknown): PluginServer[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const wellFormed = value.filter((server) => typeof server?.name === "string" && typeof server.url === "string" && typeof server.needsApiKey === "boolean");
    // A service that left Foundry drops out.
    return wellFormed.filter((server) => server.service === null || isServiceId(server.service));
}

export async function loadToolGates(factoryId: string): Promise<Record<string, ToolGate>> {
    const rows = await getDb().toolGate.findMany({
        where: { factoryId },
        select: {
            toolKey: true,
            run: true,
            result: true,
            criterion: true,
        },
    });
    return gatesFromRows(rows);
}

export async function loadToolGate(factoryId: string, toolKey: string): Promise<ToolGate> {
    const row = await getDb().toolGate.findUnique({
        where: { factoryId_toolKey: { factoryId, toolKey } },
        select: {
            run: true,
            result: true,
            criterion: true,
        },
    });
    return toolGate(row?.run, row?.result, row?.criterion);
}

// A sign-in only counts for the URL it was made for.
function signInStatus(url: string, credential: { method: string; serverUrl: string; signedInAt: Date; needsReconnect: boolean } | null): SignInStatus | null {
    if (!credential || credential.serverUrl !== url || !isSignInMethod(credential.method)) {
        return null;
    }
    return {
        method: credential.method,
        signedInAt: credential.signedInAt.getTime(),
        needsReconnect: credential.needsReconnect,
    };
}

function gatesFromRows(rows: { toolKey: string; run: string; result: string; criterion: string }[]) {
    return Object.fromEntries(rows.map((row) => [row.toolKey, toolGate(row.run, row.result, row.criterion)]));
}

// The model a reviewed tool runs, found by the name the agent called. A workflow can't close over
// a tool's settings, so its step reads them here.
export async function loadToolModel(factoryId: string, toolName: string) {
    const tool = await findLibraryTool(factoryId, toolName);
    return tool.model;
}

// The model and gate for a workflow tool that reads its own settings, such as delegate.
export async function loadToolSettings(factoryId: string, toolName: string) {
    const tool = await findLibraryTool(factoryId, toolName);
    const gate = await loadToolGate(factoryId, tool.id);
    return {
        model: tool.model,
        gate,
    };
}

async function findLibraryTool(factoryId: string, toolName: string) {
    const tool = await getDb().tool.findUnique({ where: { factoryId_name: { factoryId, name: toolName } } });
    const [resolved] = tool ? resolveTool(tool) : [];
    if (!resolved) {
        throw new Error(`${toolName} isn't in this factory's library.`);
    }
    return resolved;
}

// What the runtime reads each turn: every agent in the factory with its attachments resolved.
// Not scoped to a person: the eve channel checks the caller owns the factory before pinning its
// id to the session.
export async function loadFactoryConfig(factoryId: string): Promise<AgentConfig[]> {
    const [agents, toolGates, installedPlugins] = await Promise.all([
        getDb().agent.findMany({
            where: { factoryId },
            include: {
                skills: { include: { skill: true } },
                tools: { include: { tool: true } },
                connections: {
                    include: {
                        connection: {
                            include: {
                                credential: {
                                    select: {
                                        method: true,
                                        serverUrl: true,
                                        signedInAt: true,
                                        needsReconnect: true,
                                    },
                                },
                            },
                        },
                    },
                },
            },
        }),
        loadToolGates(factoryId),
        getDb().installedPlugin.findMany({
            where: { factoryId },
            select: {
                id: true,
                skills: true,
            },
        }),
    ]);
    return agents.map((agent) => {
        const factorySkills = agent.skills.map(({ skill }) => ({
            name: skill.name,
            description: skill.description || "Load when relevant.",
            content: skill.content,
        }));
        // After the factory's own skills, so a plugin's skill wins a name clash.
        const attachedPlugins = installedPlugins.filter((plugin) => agent.plugins.includes(plugin.id));
        const pluginSkills = attachedPlugins.flatMap((plugin) => parsePluginSkills(plugin.skills));
        const skills = [...factorySkills, ...pluginSkills];
        const mcpLinks = agent.connections.filter(({ connection }) => connection.service === null && isAllowedMcpUrl(connection.url));
        const mcps = mcpLinks.map(({ connection, restrictTools, allowedTools }) => ({
            id: connection.id,
            name: connection.name,
            url: connection.url,
            signedInAt: signInStatus(connection.url, connection.credential)?.signedInAt ?? null,
            allowedTools: restrictTools ? allowedTools : null,
        }));
        // A service that left the catalog drops out.
        const services = agent.connections.flatMap(({ connection, restrictTools, allowedTools }) => {
            const { service } = connection;
            if (!service || !isServiceId(service)) {
                return [];
            }
            return [{
                id: connection.id,
                name: connection.name,
                service,
                allowedTools: restrictTools ? allowedTools : null,
            }];
        });
        return {
            slot: agent.slot,
            name: agent.name,
            description: agent.description || `The ${agent.name} specialist.`,
            model: agent.model,
            instructions: agent.instructions,
            skills,
            tools: agent.tools.flatMap(({ tool }) => resolveTool(tool)),
            plugins: agent.plugins.filter(isPluginId),
            mcps,
            services,
            toolGates,
        };
    });
}

// A template that left the catalog drops out.
function resolveTool({ id, name, template, description, model }: { id: string; name: string; template: string; description: string; model: string }) {
    if (!isPrebuiltTool(template)) {
        return [];
    }
    return [{
        id,
        name,
        template,
        ...effectiveToolSettings({ template, description, model }),
    }];
}
