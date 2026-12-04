import { expect, test, type Page } from "@playwright/test";
import { db, resetDatabase, signInAs, waitForSaved } from "../../../test/support/e2e";
import { MCP_URL } from "../../../test/support/oauth-server";
import { seedFactory } from "../../../test/support/seed";

// Naming library items as `@kind:name` in a skill or an agent's instructions: typing `@` suggests
// them, saving a skill asks before adding what it names to every agent using it, and instructions
// offer to add what they name to their agent. Each change is checked in the database.

let userId: string;

test.beforeEach(async ({ context }) => {
    await resetDatabase();
    ({ userId } = await signInAs(context, "ada@example.com"));
});

// Both agents use the triage skill. Only the researcher has the classify tool.
async function openSupportDesk(page: Page) {
    const factory = await seedFactory({
        name: "Support Desk",
        ownerId: userId,
        skills: [{ name: "triage" }],
        tools: [{ name: "classify", template: "decide" }],
        connections: [{ name: "linear", url: MCP_URL }],
        orchestratorAttach: { skills: ["triage"] },
        subagents: [{ name: "Researcher", attach: { skills: ["triage"], tools: ["classify"] } }],
    });
    await page.goto(`/factories/${factory.id}`);
    return factory;
}

async function openSkillEditor(page: Page) {
    const library = page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Library", exact: true }) });
    await library.getByText("triage", { exact: true }).click();
    await page.getByRole("button", { name: "Edit skill" }).click();
    const editor = page.getByRole("dialog", { name: /^Edit skill/ });
    return {
        editor,
        content: editor.getByLabel("Content (markdown)"),
    };
}

test("saving a skill asks before adding what it names to each agent using it", async ({ page }) => {
    const factory = await openSupportDesk(page);
    const { editor, content } = await openSkillEditor(page);

    await content.click();
    await content.pressSequentially("Sort with @cla");
    await expect(editor.getByRole("option", { name: "@tool:classify" })).toBeVisible();
    await content.press("Enter");
    await content.pressSequentially("then browse with @plugin:brow");
    await content.press("Enter");
    await expect(content).toHaveValue("Sort with @tool:classify then browse with @plugin:browser ");

    await editor.getByRole("button", { name: "Save" }).click();
    const prompt = page.getByRole("dialog", { name: "Add what this skill names?" });
    await expect(prompt).toContainText("Orchestrator gets classify (tool), Browser (plugin)");
    await expect(prompt).toContainText("Researcher gets Browser (plugin)");
    await expect(prompt).toContainText("Browser has full internet access.");
    await prompt.getByRole("button", { name: "Add to 2 agents and save" }).click();
    await waitForSaved(page);

    const skill = await db().skill.findFirstOrThrow({ where: { factoryId: factory.id } });
    expect(skill.content).toBe("Sort with @tool:classify then browse with @plugin:browser ");
    const orchestrator = await db().agent.findUniqueOrThrow({
        where: { id: factory.orchestratorId },
        include: { tools: true },
    });
    expect(orchestrator.plugins).toEqual(["browser"]);
    expect(orchestrator.tools.map((link) => link.toolId)).toEqual([factory.tools.classify]);
    const researcher = await db().agent.findUniqueOrThrow({
        where: { id: factory.subagents.Researcher },
        include: { tools: true },
    });
    expect(researcher.plugins).toEqual(["browser"]);
    expect(researcher.tools.map((link) => link.toolId)).toEqual([factory.tools.classify]);
});

test("a skill can go back to editing, then save without adding anything", async ({ page }) => {
    const factory = await openSupportDesk(page);
    const { editor, content } = await openSkillEditor(page);

    await content.fill("Use @tool:classify first.");
    await editor.getByRole("button", { name: "Save" }).click();
    const prompt = page.getByRole("dialog", { name: "Add what this skill names?" });
    await expect(prompt).toContainText("Orchestrator gets classify (tool)");
    await prompt.getByRole("button", { name: "Back to editing" }).click();
    await expect(content).toHaveValue("Use @tool:classify first.");

    await editor.getByRole("button", { name: "Save" }).click();
    await prompt.getByRole("button", { name: "Save without adding" }).click();
    await waitForSaved(page);

    const skill = await db().skill.findFirstOrThrow({ where: { factoryId: factory.id } });
    expect(skill.content).toBe("Use @tool:classify first.");
    const orchestratorTools = await db().agentTool.count({ where: { agentId: factory.orchestratorId } });
    expect(orchestratorTools).toBe(0);
});

test("instructions offer to add what they name, and flag names the library doesn't have", async ({ page }) => {
    const factory = await openSupportDesk(page);
    const instructions = page.getByLabel("Instructions");

    await instructions.click();
    await instructions.pressSequentially("File bugs in @lin");
    await page.getByRole("option", { name: "@connection:linear" }).click();
    await instructions.pressSequentially("and check @tool:nope ");
    await expect(instructions).toHaveValue("File bugs in @connection:linear and check @tool:nope ");
    await expect(page.getByText("Not in the library, so agents won't have them: @tool:nope.")).toBeVisible();
    await expect(page.getByText("Orchestrator gets linear (connection)")).toBeVisible();

    await page.getByRole("button", { name: "Add to Orchestrator" }).click();
    await expect(page.getByText("These instructions name items this agent doesn't have yet.")).toHaveCount(0);
    await waitForSaved(page);

    const links = await db().agentConnection.findMany({ where: { agentId: factory.orchestratorId } });
    expect(links).toEqual([expect.objectContaining({ connectionId: factory.connections.linear, restrictTools: false })]);
    const orchestrator = await db().agent.findUniqueOrThrow({ where: { id: factory.orchestratorId } });
    expect(orchestrator.instructions).toBe("File bugs in @connection:linear and check @tool:nope ");
});
