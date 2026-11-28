import { beforeEach, describe, expect, it } from "vitest";
import { resetDatabase } from "../../../test/database";
import { seedFactory } from "../../../test/seed";
import { getDb, getFactory, loadFactoryConfig, loadToolModel, loadToolSettings } from "./db";
import { type AgentConfig, ORCHESTRATOR_SLOT, PREBUILT_TOOLS } from "./index";
import { storePluginSecret } from "./secrets";

// The runtime's loader, against a real database. It's the one place a missing `factoryId` filter
// would hand one factory's library to another.

const OWNER_ID = "owner";

async function createOwner() {
    await getDb().user.create({
        data: {
            id: OWNER_ID,
            name: "Ada",
            email: "ada@example.com",
        },
    });
}

// Two factories built the same way, so every name clashes and only ids, URLs, and content differ.
function seedTwin(name: string, crmUrl: string) {
    const everything = {
        skills: ["triage"],
        tools: ["generate_image"],
        connections: ["crm"],
    };
    return seedFactory({
        name,
        ownerId: OWNER_ID,
        skills: [
            {
                name: "triage",
                description: `${name}'s triage.`,
                content: `Triage the way ${name} does.`,
            },
        ],
        tools: [
            {
                name: "generate_image",
                template: "generate_image",
            },
        ],
        connections: [
            {
                name: "crm",
                url: crmUrl,
            },
        ],
        subagents: [
            {
                name: `${name} Researcher`,
                attach: everything,
            },
        ],
        orchestratorAttach: everything,
        gates: [
            {
                toolKey: "generate_image",
                run: "always",
                result: "never",
                criterion: `${name}'s rule`,
            },
        ],
    });
}

function orchestratorOf(configs: AgentConfig[]) {
    const orchestrator = configs.find((config) => config.slot === ORCHESTRATOR_SLOT);
    if (!orchestrator) {
        throw new Error("No orchestrator in the loaded config.");
    }
    return orchestrator;
}

beforeEach(async () => {
    await resetDatabase();
    await createOwner();
});

describe("loadFactoryConfig", () => {
    it("returns only the factory's own agents, skills, tools, connections, and gates", async () => {
        const acme = await seedTwin("Acme", "https://crm.acme.example.com/mcp");
        const globex = await seedTwin("Globex", "https://crm.globex.example.com/mcp");
        const twins = [
            {
                seeded: acme,
                name: "Acme",
                crmUrl: "https://crm.acme.example.com/mcp",
            },
            {
                seeded: globex,
                name: "Globex",
                crmUrl: "https://crm.globex.example.com/mcp",
            },
        ];

        for (const { seeded, name, crmUrl } of twins) {
            const configs = await loadFactoryConfig(seeded.id);

            const agentNames = configs.map((config) => config.name).sort();
            expect(agentNames).toEqual([`${name} Researcher`, "Orchestrator"]);
            const toolId = seeded.tools.generate_image;
            const connectionId = seeded.connections.crm;
            for (const config of configs) {
                expect(config.skills).toEqual([
                    {
                        name: "triage",
                        description: `${name}'s triage.`,
                        content: `Triage the way ${name} does.`,
                    },
                ]);
                const tools = config.tools.map((tool) => ({
                    id: tool.id,
                    name: tool.name,
                }));
                expect(tools).toEqual([
                    {
                        id: toolId,
                        name: "generate_image",
                    },
                ]);
                const mcps = config.mcps.map((mcp) => ({
                    id: mcp.id,
                    name: mcp.name,
                    url: mcp.url,
                }));
                expect(mcps).toEqual([
                    {
                        id: connectionId,
                        name: "crm",
                        url: crmUrl,
                    },
                ]);
                expect(config.toolGates).toEqual({
                    [toolId]: {
                        run: "always",
                        result: "never",
                        criterion: `${name}'s rule`,
                    },
                });
            }
        }
    });

    it("returns no agents for a factory that doesn't exist", async () => {
        await seedTwin("Acme", "https://crm.acme.example.com/mcp");

        const configs = await loadFactoryConfig("no-such-factory");

        expect(configs).toEqual([]);
    });

    it("leaves out connections that aren't at a public https URL", async () => {
        const connections = [
            {
                name: "plain-http",
                url: "http://x.example.com",
            },
            {
                name: "localhost",
                url: "https://localhost",
            },
            {
                name: "local-network",
                url: "https://box.local",
            },
            {
                name: "ip-address",
                url: "https://10.0.0.1",
            },
            {
                name: "public",
                url: "https://mcp.example.com",
            },
        ];
        const connectionNames = connections.map((connection) => connection.name);
        const factory = await seedFactory({
            name: "Acme",
            ownerId: OWNER_ID,
            connections,
            orchestratorAttach: { connections: connectionNames },
        });

        const configs = await loadFactoryConfig(factory.id);

        const orchestrator = orchestratorOf(configs);
        const mcpUrls = orchestrator.mcps.map((mcp) => mcp.url);
        expect(mcpUrls).toEqual(["https://mcp.example.com"]);
    });

    it("counts a sign-in only while the connection's URL is the one signed in to", async () => {
        const factory = await seedFactory({
            name: "Acme",
            ownerId: OWNER_ID,
            connections: [
                {
                    name: "crm",
                    url: "https://mcp.example.com",
                    signedIn: true,
                },
            ],
            orchestratorAttach: { connections: ["crm"] },
        });
        const connectionId = factory.connections.crm;
        const credential = await getDb().connectionCredential.findUniqueOrThrow({ where: { connectionId } });

        const signedInConfigs = await loadFactoryConfig(factory.id);

        const [signedInMcp] = orchestratorOf(signedInConfigs).mcps;
        expect(signedInMcp.signedInAt).toBe(credential.signedInAt.getTime());

        await getDb().connection.update({
            where: { id: connectionId },
            data: { url: "https://elsewhere.example.com" },
        });
        const movedConfigs = await loadFactoryConfig(factory.id);

        const [movedMcp] = orchestratorOf(movedConfigs).mcps;
        expect(movedMcp.url).toBe("https://elsewhere.example.com");
        expect(movedMcp.signedInAt).toBeNull();
    });

    it("gives allowedTools only when the agent restricts the connection's tools", async () => {
        const factory = await seedFactory({
            name: "Acme",
            ownerId: OWNER_ID,
            connections: [
                {
                    name: "every-tool",
                    url: "https://every.example.com",
                },
                {
                    name: "no-tools",
                    url: "https://none.example.com",
                },
                {
                    name: "some-tools",
                    url: "https://some.example.com",
                },
            ],
            orchestratorAttach: { connections: ["every-tool", "no-tools", "some-tools"] },
        });
        const agentId = factory.orchestratorId;
        const links = [
            {
                connectionId: factory.connections["every-tool"],
                restrictTools: false,
                allowedTools: ["search"],
            },
            {
                connectionId: factory.connections["no-tools"],
                restrictTools: true,
                allowedTools: [],
            },
            {
                connectionId: factory.connections["some-tools"],
                restrictTools: true,
                allowedTools: ["search", "read"],
            },
        ];
        for (const { connectionId, restrictTools, allowedTools } of links) {
            await getDb().agentConnection.update({
                where: { agentId_connectionId: { agentId, connectionId } },
                data: {
                    restrictTools,
                    allowedTools,
                },
            });
        }

        const configs = await loadFactoryConfig(factory.id);

        const orchestrator = orchestratorOf(configs);
        const allowedByName = Object.fromEntries(orchestrator.mcps.map((mcp) => [mcp.name, mcp.allowedTools]));
        expect(allowedByName).toEqual({
            "every-tool": null,
            "no-tools": [],
            "some-tools": ["search", "read"],
        });
    });
});

describe("getFactory", () => {
    // No plugin declares env vars yet, and storePluginSecret doesn't check names, so any name works.
    const PLUGIN_ID = "image_editing";
    const SECRET_NAME = "API_TOKEN";
    const SECRET_VALUE = "hunter2-plaintext";

    function seedSignedIn() {
        return seedFactory({
            name: "Acme",
            ownerId: OWNER_ID,
            connections: [
                {
                    name: "crm",
                    url: "https://mcp.example.com",
                    signedIn: true,
                },
            ],
            orchestratorAttach: { connections: ["crm"] },
        });
    }

    // The base64 parts of a stored `v1.<iv>.<tag>.<ciphertext>` value.
    function sealedParts(stored: string) {
        const [, ...parts] = stored.split(".");
        return parts;
    }

    it("shows plugin secret names and sign-in status, never tokens or secret values", async () => {
        const factory = await seedSignedIn();
        await storePluginSecret(factory.id, PLUGIN_ID, SECRET_NAME, SECRET_VALUE);
        const connectionId = factory.connections.crm;
        const credential = await getDb().connectionCredential.findUniqueOrThrow({ where: { connectionId } });
        const secret = await getDb().pluginSecret.findUniqueOrThrow({
            where: {
                factoryId_pluginId_name: {
                    factoryId: factory.id,
                    pluginId: PLUGIN_ID,
                    name: SECRET_NAME,
                },
            },
        });

        const data = await getFactory(factory.id, OWNER_ID);

        const json = JSON.stringify(data);
        expect(json).not.toContain("encrypted");
        expect(json).not.toContain("accessToken");
        expect(json).not.toContain("refreshToken");
        expect(json).not.toContain("seeded-access-token");
        expect(json).not.toContain("seeded-refresh-token");
        expect(json).not.toContain(SECRET_VALUE);
        if (!credential.encrypted) {
            throw new Error("The seeded credential has no stored tokens.");
        }
        const sealed = [...sealedParts(secret.encrypted), ...sealedParts(credential.encrypted)];
        for (const part of sealed) {
            expect(json).not.toContain(part);
        }
        expect(data?.pluginSecrets).toEqual({ [PLUGIN_ID]: [SECRET_NAME] });
        const [connection] = data?.connections ?? [];
        expect(connection.signIn).toEqual({
            method: "dynamic-registration",
            signedInAt: credential.signedInAt.getTime(),
            needsReconnect: false,
        });
    });

    it("shows no sign-in when the credential is for a different URL", async () => {
        const factory = await seedSignedIn();
        await getDb().connectionCredential.update({
            where: { connectionId: factory.connections.crm },
            data: { serverUrl: "https://elsewhere.example.com" },
        });

        const data = await getFactory(factory.id, OWNER_ID);

        const [connection] = data?.connections ?? [];
        expect(connection.url).toBe("https://mcp.example.com");
        expect(connection.signIn).toBeNull();
    });

    it("returns null to someone who doesn't own the factory", async () => {
        const factory = await seedSignedIn();
        await getDb().user.create({
            data: {
                id: "intruder",
                name: "Eve",
                email: "eve@example.com",
            },
        });

        const data = await getFactory(factory.id, "intruder");

        expect(data).toBeNull();
    });
});

describe("loadToolModel and loadToolSettings", () => {
    function seedTools(name: string) {
        return seedFactory({
            name,
            ownerId: OWNER_ID,
            tools: [
                {
                    name: "custom_image",
                    template: "generate_image",
                    model: "acme/image-model",
                },
                {
                    name: "default_image",
                    template: "generate_image",
                },
            ],
            gates: [
                {
                    toolKey: "custom_image",
                    run: "always",
                    result: "never",
                    criterion: "Ask first.",
                },
            ],
        });
    }

    it("returns the tool's own model when set, else the template default", async () => {
        const factory = await seedTools("Acme");

        const customModel = await loadToolModel(factory.id, "custom_image");
        const defaultModel = await loadToolModel(factory.id, "default_image");

        expect(customModel).toBe("acme/image-model");
        expect(defaultModel).toBe(PREBUILT_TOOLS.generate_image.model.default);
    });

    it("returns the tool's model and its gate", async () => {
        const factory = await seedTools("Acme");

        const custom = await loadToolSettings(factory.id, "custom_image");
        const fallback = await loadToolSettings(factory.id, "default_image");

        expect(custom).toEqual({
            model: "acme/image-model",
            gate: {
                run: "always",
                result: "never",
                criterion: "Ask first.",
            },
        });
        expect(fallback).toEqual({
            model: PREBUILT_TOOLS.generate_image.model.default,
            gate: {
                run: "never",
                result: "never",
                criterion: "",
            },
        });
    });

    it("throws for a tool name that's only in another factory's library", async () => {
        await seedTools("Acme");
        const globex = await seedFactory({
            name: "Globex",
            ownerId: OWNER_ID,
        });

        await expect(loadToolModel(globex.id, "custom_image")).rejects.toThrow("custom_image isn't in this factory's library.");
        await expect(loadToolSettings(globex.id, "custom_image")).rejects.toThrow("custom_image isn't in this factory's library.");
    });
});
