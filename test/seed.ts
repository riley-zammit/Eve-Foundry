import { DEFAULT_MODEL, ORCHESTRATOR_SLOT, SUBAGENT_SLOTS } from "@foundry/factory";
import { getDb } from "@foundry/factory/db";
import { encryptSecret, storeConnectionSecret } from "@foundry/factory/secrets";

// What to attach to an agent, by library name. Plugins are listed by id.
type SeedAttach = {
    skills?: string[];
    tools?: string[];
    connections?: string[];
    plugins?: string[];
};

type SeedFactoryInput = {
    name: string;
    // An existing user.
    ownerId: string;
    skills?: { name: string; description?: string; content?: string }[];
    tools?: { name: string; template: string; description?: string; model?: string }[];
    // `signedIn` saves a credential for the connection's URL, as a finished sign-in does. `keys`
    // saves API keys for placeholders in `headers`, as the builder does.
    connections?: { name: string; url: string; service?: string; headers?: Record<string, string>; keys?: Record<string, string>; signedIn?: boolean }[];
    // Given slots 1, 2, 3 in order.
    subagents?: { name: string; model?: string; description?: string; attach?: SeedAttach }[];
    orchestratorAttach?: SeedAttach;
    // A `toolKey` that names a seeded tool is stored as that tool's id, since library tool gates
    // are keyed by id. Any other key (a plugin tool name, `connectionId:toolName`) is stored as is.
    gates?: { toolKey: string; run: string; result: string; criterion?: string }[];
};

// A factory with its library, agents, attachments, and gates, written straight to the database.
// Returns each row's id by name.
export async function seedFactory(input: SeedFactoryInput) {
    const db = getDb();
    const factory = await db.factory.create({
        data: {
            name: input.name,
            ownerId: input.ownerId,
        },
    });
    const factoryId = factory.id;

    const orchestrator = await db.agent.create({
        data: {
            factoryId,
            slot: ORCHESTRATOR_SLOT,
            name: "Orchestrator",
            model: DEFAULT_MODEL,
            plugins: input.orchestratorAttach?.plugins ?? [],
        },
    });

    const skills: Record<string, string> = {};
    for (const skill of input.skills ?? []) {
        const row = await db.skill.create({
            data: {
                factoryId,
                name: skill.name,
                description: skill.description ?? "",
                content: skill.content ?? "",
            },
        });
        skills[skill.name] = row.id;
    }

    const tools: Record<string, string> = {};
    for (const tool of input.tools ?? []) {
        const row = await db.tool.create({
            data: {
                factoryId,
                name: tool.name,
                template: tool.template,
                description: tool.description ?? "",
                model: tool.model ?? "",
            },
        });
        tools[tool.name] = row.id;
    }

    const connections: Record<string, string> = {};
    for (const connection of input.connections ?? []) {
        const row = await db.connection.create({
            data: {
                factoryId,
                name: connection.name,
                url: connection.url,
                service: connection.service ?? null,
                headers: connection.headers ?? {},
            },
        });
        connections[connection.name] = row.id;
        for (const [name, value] of Object.entries(connection.keys ?? {})) {
            await storeConnectionSecret(factoryId, row.id, name, value);
        }
        if (connection.signedIn) {
            await saveSignIn(factoryId, row.id, connection.url);
        }
    }

    await attach(orchestrator.id, input.orchestratorAttach, { skills, tools, connections });

    const subagents: Record<string, string> = {};
    const subagentInputs = input.subagents ?? [];
    for (const [index, subagent] of subagentInputs.entries()) {
        const row = await db.agent.create({
            data: {
                factoryId,
                slot: SUBAGENT_SLOTS[index],
                name: subagent.name,
                model: subagent.model ?? DEFAULT_MODEL,
                description: subagent.description ?? "",
                plugins: subagent.attach?.plugins ?? [],
            },
        });
        subagents[subagent.name] = row.id;
        await attach(row.id, subagent.attach, { skills, tools, connections });
    }

    for (const gate of input.gates ?? []) {
        const toolKey = tools[gate.toolKey] ?? gate.toolKey;
        await db.toolGate.create({
            data: {
                factoryId,
                toolKey,
                run: gate.run,
                result: gate.result,
                criterion: gate.criterion ?? "",
            },
        });
    }

    return {
        id: factoryId,
        orchestratorId: orchestrator.id,
        skills,
        tools,
        connections,
        subagents,
    };
}

async function attach(agentId: string, names: SeedAttach | undefined, ids: { skills: Record<string, string>; tools: Record<string, string>; connections: Record<string, string> }) {
    const db = getDb();
    for (const name of names?.skills ?? []) {
        const skillId = seededId(ids.skills, name);
        await db.agentSkill.create({
            data: {
                agentId,
                skillId,
            },
        });
    }
    for (const name of names?.tools ?? []) {
        const toolId = seededId(ids.tools, name);
        await db.agentTool.create({
            data: {
                agentId,
                toolId,
            },
        });
    }
    for (const name of names?.connections ?? []) {
        const connectionId = seededId(ids.connections, name);
        await db.agentConnection.create({
            data: {
                agentId,
                connectionId,
            },
        });
    }
}

function seededId(idsByName: Record<string, string>, name: string) {
    const id = idsByName[name];
    if (!id) {
        throw new Error(`seedFactory can't attach ${name}: it isn't in the seeded library.`);
    }
    return id;
}

// The credential a finished OAuth sign-in saves, with tokens sealed under the same context as
// src/auth/index.ts's writeTokens.
async function saveSignIn(factoryId: string, connectionId: string, serverUrl: string) {
    const tokens = {
        accessToken: "seeded-access-token",
        refreshToken: "seeded-refresh-token",
        tokenEndpoint: new URL("/token", serverUrl).toString(),
        client: {
            clientId: "seeded-client",
            clientSecret: null,
            authMethod: "none",
        },
        resource: serverUrl,
    };
    const encrypted = encryptSecret(JSON.stringify(tokens), `connection-credential:${factoryId}:${connectionId}`);
    await getDb().connectionCredential.create({
        data: {
            connectionId,
            method: "dynamic-registration",
            serverUrl,
            connector: null,
            encrypted,
            expiresAt: null,
            needsReconnect: false,
            signedInAt: new Date(),
        },
    });
}
