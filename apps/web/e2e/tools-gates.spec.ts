import { expect, test, type Page } from "@playwright/test";
import { db, dragItemToAgent, resetDatabase, signInAs, waitForSaved } from "../../../test/support/e2e";
import { seedFactory } from "../../../test/support/seed";

// Library tools in the builder: adding a template twice renames the second, a gate's settings
// carry over to a duplicate, turning a gate off deletes it, and deleting a tool detaches it.
// Each edit is checked after a reload and in the database.

type SeedFactoryInput = Parameters<typeof seedFactory>[0];

let userId: string;

test.beforeEach(async ({ context }) => {
    await resetDatabase();
    ({ userId } = await signInAs(context, "ada@example.com"));
});

async function openSupportDesk(page: Page, library: Pick<SeedFactoryInput, "tools" | "gates" | "orchestratorAttach"> = {}) {
    const factory = await seedFactory({
        name: "Support Desk",
        ownerId: userId,
        subagents: [{ name: "Artist" }],
        ...library,
    });
    await page.goto(`/factories/${factory.id}`);
    return factory;
}

function libraryOf(page: Page) {
    return page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Library", exact: true }) });
}

function toolInspectorOf(page: Page, toolName: string) {
    return page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: toolName, exact: true }) });
}

async function addTool(page: Page, template: string) {
    await page.getByRole("button", { name: "New Tools", exact: true }).click();
    await page.getByRole("dialog", { name: "Add a tool" }).getByRole("button", { name: `Add ${template}`, exact: true }).click();
}

test("adding a template twice renames the second, and a duplicate keeps the gate", async ({ page }) => {
    const factory = await openSupportDesk(page);
    const library = libraryOf(page);
    const artistCard = page.getByRole("group", { name: "Subagent 1", exact: true });

    await addTool(page, "generate_image");
    await addTool(page, "generate_image");
    await expect(library.getByText("generate_image", { exact: true })).toBeVisible();
    await expect(library.getByText("generate_image_2", { exact: true })).toBeVisible();

    await dragItemToAgent(page, "generate_image", "Subagent 1");
    await waitForSaved(page);
    await expect(artistCard.getByRole("button", { name: "generate_image", exact: true })).toBeVisible();

    await library.getByText("generate_image", { exact: true }).click();
    const inspector = toolInspectorOf(page, "generate_image");
    await inspector.getByLabel("Before it runs").selectOption({ label: "A model decides" });
    await inspector.getByLabel("What the model checks").fill("Only landscapes");
    await inspector.getByLabel("After it returns").selectOption({ label: "Every result" });
    await waitForSaved(page);

    await inspector.getByRole("button", { name: "Duplicate", exact: true }).click();
    await expect(library.getByText("generate_image_3", { exact: true })).toBeVisible();
    const copyInspector = toolInspectorOf(page, "generate_image_3");
    await expect(copyInspector.getByLabel("Before it runs")).toHaveValue("auto");
    await expect(copyInspector.getByLabel("What the model checks")).toHaveValue("Only landscapes");
    await expect(copyInspector.getByLabel("After it returns")).toHaveValue("always");
    await waitForSaved(page);

    await page.reload();
    for (const name of ["generate_image", "generate_image_2", "generate_image_3"]) {
        await expect(library.getByText(name, { exact: true })).toBeVisible();
    }
    await expect(artistCard.getByRole("button", { name: "generate_image", exact: true })).toBeVisible();
    await library.getByText("generate_image", { exact: true }).click();
    await expect(inspector.getByLabel("Before it runs")).toHaveValue("auto");
    await expect(inspector.getByLabel("What the model checks")).toHaveValue("Only landscapes");
    await expect(inspector.getByLabel("After it returns")).toHaveValue("always");

    const tools = await db().tool.findMany({ where: { factoryId: factory.id } });
    expect(tools).toHaveLength(3);
    expect(tools.every((tool) => tool.template === "generate_image")).toBe(true);
    const original = tools.find((tool) => tool.name === "generate_image");
    const copy = tools.find((tool) => tool.name === "generate_image_3");
    const gates = await db().toolGate.findMany({ where: { factoryId: factory.id } });
    expect(gates).toHaveLength(2);
    expect(gates.map((gate) => gate.toolKey).sort()).toEqual([original?.id, copy?.id].sort());
    for (const gate of gates) {
        expect(gate.run).toBe("auto");
        expect(gate.result).toBe("always");
        expect(gate.criterion).toBe("Only landscapes");
    }
    const links = await db().agentTool.findMany();
    expect(links).toEqual([{ agentId: factory.subagents.Artist, toolId: original?.id }]);
});

test("turning a gate off deletes it, and deleting a tool detaches it", async ({ page }) => {
    const factory = await openSupportDesk(page, {
        tools: [{ name: "generate_image", template: "generate_image" }],
        gates: [{ toolKey: "generate_image", run: "always", result: "never" }],
        orchestratorAttach: { tools: ["generate_image"] },
    });
    const orchestratorCard = page.getByRole("group", { name: "Orchestrator", exact: true });
    const orchestratorChip = orchestratorCard.getByRole("button", { name: "generate_image", exact: true });
    await expect(orchestratorChip).toBeVisible();

    await libraryOf(page).getByText("generate_image", { exact: true }).click();
    const inspector = toolInspectorOf(page, "generate_image");
    await expect(inspector.getByLabel("Before it runs")).toHaveValue("always");
    await inspector.getByLabel("Before it runs").selectOption({ label: "Off" });
    await waitForSaved(page);
    expect(await db().toolGate.count()).toBe(0);

    await inspector.getByRole("button", { name: "Delete tool", exact: true }).click();
    await expect(orchestratorChip).toHaveCount(0);
    await waitForSaved(page);

    await page.reload();
    await expect(orchestratorCard).toBeVisible();
    await expect(orchestratorChip).toHaveCount(0);
    await expect(libraryOf(page).getByText("generate_image", { exact: true })).toHaveCount(0);

    expect(await db().tool.count()).toBe(0);
    expect(await db().agentTool.count()).toBe(0);
});
