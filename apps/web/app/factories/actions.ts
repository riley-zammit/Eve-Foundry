"use server";

import {
    CHANNEL_KINDS,
    DEFAULT_MODEL,
    headerKeys,
    isPluginId,
    type InstalledPluginData,
    isPrebuiltTool,
    isResultApproval,
    isServiceId,
    isRunApproval,
    ORCHESTRATOR_SLOT,
    parseFolders,
    PLUGINS,
    PREBUILT_TOOLS,
    reservedToolNames,
    STARTER_PLUGINS,
    toConnectionSlug,
    toHeaderTemplates,
    toSlug,
    type AgentData,
    type ChannelData,
    type ConnectionData,
    type LibraryFolder,
    type ScheduleData,
    type SkillData,
    type ToolData,
    type ToolGate,
} from "@foundry/factory";
import { signOut } from "@foundry/factory/auth";
import { attachablePluginIds, getDb, installPlugin, uninstallPlugin } from "@foundry/factory/db";
import { deleteConnectionSecrets, deletePluginSecret, storeConnectionSecret, storePluginSecret } from "@foundry/factory/secrets";
import { redirect } from "next/navigation";
import { requireFactoryOwner, requireUser } from "../account";
import { listCatalogPlugins, loadPluginContents } from "./plugin-catalog";

// Every action checks the signed-in person owns the factory before touching it.

// A factory starts as its orchestrator with the starter plugins, plus the web chat channel.
export async function createFactory(formData: FormData) {
    const user = await requireUser();
    const rawName = String(formData.get("name") ?? "").trim();
    const name = rawName || "Untitled factory";
    const factory = await getDb().factory.create({
        data: {
            name,
            ownerId: user.id,
            agents: {
                create: {
                    slot: ORCHESTRATOR_SLOT,
                    name,
                    model: DEFAULT_MODEL,
                    plugins: STARTER_PLUGINS,
                },
            },
            channels: {
                create: { kind: "web" },
            },
        },
    });
    redirect(`/factories/${factory.id}`);
}

// The builder saves one entity at a time. Saves are upserts so it can create entities with
// its own ids; scoping each `where` to the factory keeps an id from crossing factories.

export async function saveAgent(factoryId: string, agent: AgentData) {
    await requireFactoryOwner(factoryId);
    const db = getDb();
    // Only this factory's library items can be attached.
    const skills = await db.skill.findMany({
        where: {
            factoryId,
            id: { in: agent.skillIds },
        },
        select: { id: true },
    });
    const connections = await db.connection.findMany({
        where: {
            factoryId,
            id: { in: agent.connectionIds },
        },
        select: { id: true },
    });
    const tools = await db.tool.findMany({
        where: {
            factoryId,
            id: { in: agent.toolIds },
        },
        select: { id: true },
    });
    const skillLinks = skills.map(({ id }) => ({ skillId: id }));
    const toolLinks = tools.map(({ id }) => ({ toolId: id }));
    const connectionLinks = connections.map(({ id }) => {
        const allow = agent.toolAllow[id];
        return {
            connectionId: id,
            restrictTools: Array.isArray(allow),
            allowedTools: Array.isArray(allow) ? allow : [],
        };
    });
    const fields = {
        name: agent.name,
        description: agent.description,
        model: agent.model,
        instructions: agent.instructions,
        plugins: await attachablePluginIds(factoryId, agent.plugins),
        y: agent.y,
    };
    const upsertAgent = db.agent.upsert({
        where: {
            id: agent.id,
            factoryId,
        },
        create: {
            ...fields,
            id: agent.id,
            factoryId,
            slot: agent.slot,
            skills: { create: skillLinks },
            tools: { create: toolLinks },
            connections: { create: connectionLinks },
        },
        update: {
            ...fields,
            skills: {
                deleteMany: {},
                create: skillLinks,
            },
            tools: {
                deleteMany: {},
                create: toolLinks,
            },
            connections: {
                deleteMany: {},
                create: connectionLinks,
            },
        },
    });
    // The factory is named after its orchestrator.
    const isOrchestrator = agent.slot === ORCHESTRATOR_SLOT;
    const touchFactory = db.factory.update({
        where: { id: factoryId },
        data: isOrchestrator ? { name: agent.name || "Untitled factory" } : { updatedAt: new Date() },
    });
    await db.$transaction([upsertAgent, touchFactory]);
}

export async function saveSkill(factoryId: string, skill: SkillData) {
    await requireFactoryOwner(factoryId);
    const fields = {
        name: toSlug(skill.name) || "skill",
        description: skill.description,
        content: skill.content,
    };
    await getDb().skill.upsert({
        where: {
            id: skill.id,
            factoryId,
        },
        create: {
            ...fields,
            id: skill.id,
            factoryId,
        },
        update: fields,
    });
}

// The sign-in isn't saved here: only the sign-in flow writes it. A new URL signs the connection
// out, so its tokens can't reach another server. A connection keeps the service it was created
// with, and a service has no URL.
export async function saveConnection(factoryId: string, connection: ConnectionData) {
    await requireFactoryOwner(factoryId);
    const saved = await getDb().connection.findFirst({
        where: {
            id: connection.id,
            factoryId,
        },
        select: {
            url: true,
            service: true,
        },
    });
    const service = saved ? saved.service : connection.service;
    if (service && !isServiceId(service)) {
        throw new Error(`Unknown service: ${service}`);
    }
    const fields = {
        name: toConnectionSlug(connection.name) || "connection",
        url: service ? "" : connection.url.trim(),
    };
    // Tokens and API keys only ever go to the URL they were set for.
    if (saved && saved.url !== fields.url) {
        await signOut(factoryId, connection.id);
        await deleteConnectionSecrets(factoryId, connection.id);
    }
    // Only a new connection takes headers, from the listing it was added from.
    const headers = service ? {} : toHeaderTemplates(connection.headers) ?? {};
    await getDb().connection.upsert({
        where: {
            id: connection.id,
            factoryId,
        },
        create: {
            ...fields,
            id: connection.id,
            factoryId,
            service,
            headers,
        },
        update: fields,
    });
}

const MAX_TOOL_DESCRIPTION_LENGTH = 10_000;

// A tool keeps the template it was made from. Empty settings use the template's, and a template
// without a model never stores one.
export async function saveTool(factoryId: string, tool: ToolData) {
    await requireFactoryOwner(factoryId);
    const saved = await getDb().tool.findFirst({
        where: {
            id: tool.id,
            factoryId,
        },
        select: { template: true },
    });
    const template = saved?.template ?? tool.template;
    if (!isPrebuiltTool(template)) {
        throw new Error(`Unknown tool template: ${template}`);
    }
    const name = toSlug(tool.name);
    if (!name || reservedToolNames().includes(name)) {
        throw new Error(`"${tool.name}" can't be a tool name.`);
    }
    const fields = {
        name,
        description: tool.description.trim().slice(0, MAX_TOOL_DESCRIPTION_LENGTH),
        model: PREBUILT_TOOLS[template].model ? tool.model.trim() : "",
    };
    await getDb().tool.upsert({
        where: {
            id: tool.id,
            factoryId,
        },
        create: {
            ...fields,
            id: tool.id,
            factoryId,
            template,
        },
        update: fields,
    });
}

// The link isn't saved here: only the bot sets it, in src/channels.ts. A link is to a place on one
// platform, so a new platform starts unlinked.
export async function saveChannel(factoryId: string, channel: ChannelData) {
    await requireFactoryOwner(factoryId);
    if (!CHANNEL_KINDS.includes(channel.kind)) {
        throw new Error(`Unknown channel: ${channel.kind}`);
    }
    const saved = await getDb().channel.findFirst({
        where: {
            id: channel.id,
            factoryId,
        },
        select: { kind: true },
    });
    const isNewKind = saved !== null && saved.kind !== channel.kind;
    const unlinked = {
        placeId: null,
        linkCode: null,
        linkCodeExpiresAt: null,
    };
    const fields = {
        kind: channel.kind,
        enabled: channel.enabled,
        y: channel.y,
        ...(isNewKind ? unlinked : {}),
    };
    await getDb().channel.upsert({
        where: {
            id: channel.id,
            factoryId,
        },
        create: {
            ...fields,
            id: channel.id,
            factoryId,
        },
        update: fields,
    });
}

export async function saveSchedule(factoryId: string, schedule: ScheduleData) {
    await requireFactoryOwner(factoryId);
    const fields = {
        name: schedule.name,
        cron: schedule.cron,
        task: schedule.task,
        enabled: schedule.enabled,
        y: schedule.y,
    };
    await getDb().schedule.upsert({
        where: {
            id: schedule.id,
            factoryId,
        },
        create: {
            ...fields,
            id: schedule.id,
            factoryId,
        },
        update: fields,
    });
}

// Folders are saved as one list, so the latest save always wins.
export async function saveFolders(factoryId: string, folders: LibraryFolder[]) {
    await requireFactoryOwner(factoryId);
    await getDb().factory.update({
        where: { id: factoryId },
        data: { folders: parseFolders(folders) },
    });
}

// Deleting a library item cascades to its attachments. The orchestrator can't be deleted.
export async function deleteItem(factoryId: string, collection: "agents" | "skills" | "connections" | "tools" | "channels" | "schedules", id: string) {
    await requireFactoryOwner(factoryId);
    const db = getDb();
    const where = {
        id,
        factoryId,
    };
    if (collection === "agents") {
        await db.agent.deleteMany({
            where: {
                ...where,
                slot: { not: ORCHESTRATOR_SLOT },
            },
        });
    }
    if (collection === "skills") {
        await db.skill.deleteMany({ where });
    }
    if (collection === "connections") {
        // The credential row cascades, but a Vercel Connect grant has to be revoked.
        await signOut(factoryId, id);
        await db.connection.deleteMany({ where });
        await db.toolGate.deleteMany({
            where: {
                factoryId,
                toolKey: { startsWith: `${id}:` },
            },
        });
    }
    // Attachments cascade. The gate is keyed by the tool's id, so it goes by hand.
    if (collection === "tools") {
        await db.$transaction([
            db.toolGate.deleteMany({
                where: {
                    factoryId,
                    toolKey: id,
                },
            }),
            db.tool.deleteMany({ where }),
        ]);
    }
    if (collection === "channels") {
        await db.channel.deleteMany({ where });
    }
    if (collection === "schedules") {
        await db.schedule.deleteMany({ where });
    }
}

// Returned rather than thrown: Next hides a thrown error's message in production.
export type AddPluginResult = { plugin: InstalledPluginData } | { error: string };

// Copies a catalog plugin's skills into the factory. The listing is looked up here, so only the
// catalog's plugins can be added. Adding one again picks up its latest skills. Any plugin can be
// added: its servers' API keys are set on their connections afterwards, and what Foundry can't
// use is listed under `leftOut`.
export async function addPlugin(factoryId: string, catalogId: string): Promise<AddPluginResult> {
    await requireFactoryOwner(factoryId);
    const catalog = await listCatalogPlugins();
    const listing = catalog.items.find((item) => item.id === catalogId);
    if (!listing) {
        return { error: "This plugin isn't in the catalog anymore." };
    }
    let contents;
    try {
        contents = await loadPluginContents(listing);
    } catch (error) {
        return { error: error instanceof Error ? error.message : "Couldn't read this plugin." };
    }
    const plugin = await installPlugin(factoryId, {
        sourceId: listing.id,
        title: listing.title,
        description: listing.summary,
        author: listing.author,
        detailsUrl: listing.detailsUrl,
        ...contents,
    });
    return { plugin };
}

// Agents that list the plugin lose it. Connections made for its servers stay in the library.
export async function removePlugin(factoryId: string, pluginId: string) {
    await requireFactoryOwner(factoryId);
    await uninstallPlugin(factoryId, pluginId);
}

const MAX_SECRET_LENGTH = 16_384;

// Sets one env var a plugin declares, or clears it with null. The value is encrypted before
// it's stored, and nothing sends it back to the builder.
export async function savePluginSecret(factoryId: string, pluginId: string, name: string, value: string | null) {
    await requireFactoryOwner(factoryId);
    if (!isPluginId(pluginId)) {
        throw new Error(`Unknown plugin: ${pluginId}`);
    }
    const plugin = PLUGINS[pluginId];
    const declaredNames = plugin.env.map((envVar) => envVar.name);
    if (!declaredNames.includes(name)) {
        throw new Error(`${plugin.title} doesn't read ${name}.`);
    }
    const trimmed = value?.trim() ?? "";
    if (!trimmed) {
        await deletePluginSecret(factoryId, pluginId, name);
        return;
    }
    if (trimmed.length > MAX_SECRET_LENGTH) {
        throw new Error(`${name} is too long.`);
    }
    await storePluginSecret(factoryId, pluginId, name, trimmed);
}

// Sets one API key a connection's headers need, or clears it with null. Like a plugin secret, the
// value is encrypted, and nothing sends it back to the builder.
export async function saveConnectionKey(factoryId: string, connectionId: string, name: string, value: string | null) {
    await requireFactoryOwner(factoryId);
    const connection = await getDb().connection.findFirst({
        where: {
            id: connectionId,
            factoryId,
        },
        select: { headers: true },
    });
    const templates = toHeaderTemplates(connection?.headers) ?? {};
    if (!headerKeys(templates).includes(name)) {
        throw new Error(`This connection doesn't use ${name}.`);
    }
    const trimmed = value?.trim() ?? "";
    if (!trimmed) {
        await deleteConnectionSecrets(factoryId, connectionId, name);
        return;
    }
    // It's sent in a header, which only takes printable ASCII.
    if (trimmed.length > MAX_SECRET_LENGTH || !/^[\x20-\x7E]+$/.test(trimmed)) {
        throw new Error(`${name} can't be sent in a header.`);
    }
    await storeConnectionSecret(factoryId, connectionId, name, trimmed);
}

// Both gates off deletes the row, so a factory with no approvals stores nothing.
// Only library tools have a reviewed version. Connection and plugin tools can only pause before
// the call.
export async function saveToolGate(factoryId: string, toolKey: string, gate: ToolGate) {
    await requireFactoryOwner(factoryId);
    const db = getDb();
    const run = isRunApproval(gate.run) ? gate.run : "never";
    const libraryTool = await db.tool.findFirst({
        where: {
            factoryId,
            id: toolKey,
        },
        select: { id: true },
    });
    const hasReviewedVersion = libraryTool !== null;
    const canReview = hasReviewedVersion && isResultApproval(gate.result);
    const result = canReview ? gate.result : "never";
    const criterion = gate.criterion.trim();
    if (run === "never" && result === "never") {
        await db.toolGate.deleteMany({
            where: {
                factoryId,
                toolKey,
            },
        });
        return;
    }
    await db.toolGate.upsert({
        where: { factoryId_toolKey: { factoryId, toolKey } },
        create: {
            factoryId,
            toolKey,
            run,
            result,
            criterion,
        },
        update: {
            run,
            result,
            criterion,
        },
    });
}
