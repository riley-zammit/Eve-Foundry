import { beforeEach, describe, expect, it } from "vitest";
import { resetDatabase } from "../../../test/support/database";
import { attachablePluginIds, getDb, getFactory, installPlugin, loadFactoryConfig, uninstallPlugin } from "../src/db";
import { DEFAULT_MODEL, ORCHESTRATOR_SLOT, type InstalledPluginData } from "../src/index";

// Plugins added from the plugin catalog, against a real database.

const SALES: Omit<InstalledPluginData, "id"> = {
    sourceId: "knowledge-work-plugins/sales",
    title: "Sales",
    description: "Prospect, craft outreach, and build deal strategy.",
    author: "Anthropic",
    detailsUrl: "https://github.com/anthropics/knowledge-work-plugins/tree/HEAD/sales",
    skills: [
        {
            name: "account-research",
            description: "Research a target company.",
            content: "# Account research\n\nLook up the company first.",
        },
    ],
    servers: [
        {
            name: "hubspot",
            url: "https://mcp.hubspot.com/anthropic",
            service: null,
            headers: { authorization: "Bearer ${HUBSPOT_TOKEN}" },
        },
        {
            name: "gmail",
            url: "",
            service: "gmail",
            headers: {},
        },
    ],
    leftOut: ["4 scripts"],
};

// Every factory here belongs to one person.
const OWNER_ID = "owner";

async function createFactory(name: string) {
    return getDb().factory.create({
        data: {
            name,
            owner: {
                connectOrCreate: {
                    where: { id: OWNER_ID },
                    create: {
                        id: OWNER_ID,
                        name: "Ada",
                        email: "ada@example.com",
                    },
                },
            },
            agents: {
                create: {
                    slot: ORCHESTRATOR_SLOT,
                    name: "Orchestrator",
                    model: DEFAULT_MODEL,
                },
            },
        },
        include: { agents: true },
    });
}

function setAgentPlugins(agentId: string, plugins: string[]) {
    return getDb().agent.update({
        where: { id: agentId },
        data: { plugins },
    });
}

beforeEach(async () => {
    await resetDatabase();
});

describe("installPlugin", () => {
    it("saves the plugin's copy, and getFactory returns it", async () => {
        const factory = await createFactory("Acme");

        const plugin = await installPlugin(factory.id, SALES);

        const saved = await getFactory(factory.id, OWNER_ID);
        expect(saved?.installedPlugins).toEqual([plugin]);
        expect(plugin).toMatchObject(SALES);
    });

    it("replaces the copy when the same listing is added again", async () => {
        const factory = await createFactory("Acme");
        const first = await installPlugin(factory.id, SALES);

        const updatedSkills = [
            {
                name: "account-research",
                description: "Research a target company and its people.",
                content: "Newer version.",
            },
        ];
        const second = await installPlugin(factory.id, {
            ...SALES,
            skills: updatedSkills,
        });

        expect(second.id).toBe(first.id);
        const rows = await getDb().installedPlugin.findMany({ where: { factoryId: factory.id } });
        expect(rows).toHaveLength(1);
        expect(rows[0].skills).toEqual(updatedSkills);
    });

    it("keeps each factory's copy separate", async () => {
        const acme = await createFactory("Acme");
        const globex = await createFactory("Globex");

        const acmeCopy = await installPlugin(acme.id, SALES);
        const globexCopy = await installPlugin(globex.id, SALES);

        expect(globexCopy.id).not.toBe(acmeCopy.id);
        const count = await getDb().installedPlugin.count();
        expect(count).toBe(2);
    });
});

describe("attachablePluginIds", () => {
    it("keeps built-in plugins and this factory's installed plugins only", async () => {
        const acme = await createFactory("Acme");
        const globex = await createFactory("Globex");
        const acmePlugin = await installPlugin(acme.id, SALES);
        const globexPlugin = await installPlugin(globex.id, SALES);

        const ids = await attachablePluginIds(acme.id, ["image_editing", acmePlugin.id, globexPlugin.id, "made-up"]);

        expect(ids).toEqual(["image_editing", acmePlugin.id]);
    });
});

describe("uninstallPlugin", () => {
    it("deletes the plugin and takes it off the agents that used it", async () => {
        const factory = await createFactory("Acme");
        const [orchestrator] = factory.agents;
        const plugin = await installPlugin(factory.id, SALES);
        await setAgentPlugins(orchestrator.id, ["image_editing", plugin.id]);

        await uninstallPlugin(factory.id, plugin.id);

        const remaining = await getDb().installedPlugin.count();
        expect(remaining).toBe(0);
        const agent = await getDb().agent.findUniqueOrThrow({ where: { id: orchestrator.id } });
        expect(agent.plugins).toEqual(["image_editing"]);
    });

    it("leaves another factory's plugin alone", async () => {
        const acme = await createFactory("Acme");
        const globex = await createFactory("Globex");
        const globexPlugin = await installPlugin(globex.id, SALES);
        const [globexOrchestrator] = globex.agents;
        await setAgentPlugins(globexOrchestrator.id, [globexPlugin.id]);

        await uninstallPlugin(acme.id, globexPlugin.id);

        const stillThere = await getDb().installedPlugin.findUnique({ where: { id: globexPlugin.id } });
        expect(stillThere).not.toBeNull();
        const agent = await getDb().agent.findUniqueOrThrow({ where: { id: globexOrchestrator.id } });
        expect(agent.plugins).toEqual([globexPlugin.id]);
    });
});

describe("loadFactoryConfig", () => {
    it("gives an agent its installed plugins' skills, after the factory's own", async () => {
        const factory = await createFactory("Acme");
        const [orchestrator] = factory.agents;
        const plugin = await installPlugin(factory.id, SALES);
        const ownSkill = await getDb().skill.create({
            data: {
                factoryId: factory.id,
                name: "house-style",
                content: "Write plainly.",
            },
        });
        await getDb().agentSkill.create({
            data: {
                agentId: orchestrator.id,
                skillId: ownSkill.id,
            },
        });
        await setAgentPlugins(orchestrator.id, ["image_editing", plugin.id]);

        const [config] = await loadFactoryConfig(factory.id);

        const skillNames = config.skills.map((skill) => skill.name);
        expect(skillNames).toEqual(["house-style", "account-research"]);
        expect(config.skills[1]).toEqual(SALES.skills[0]);
        // Built-in plugins bring tools too, so only they stay in `plugins`.
        expect(config.plugins).toEqual(["image_editing"]);
    });

    it("leaves out installed plugins the agent doesn't list", async () => {
        const factory = await createFactory("Acme");
        await installPlugin(factory.id, SALES);

        const [config] = await loadFactoryConfig(factory.id);

        expect(config.skills).toEqual([]);
    });
});
