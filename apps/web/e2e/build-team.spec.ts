import { expect, test, type Locator, type Page } from "@playwright/test";
import { db, dragItemToAgent, resetDatabase, signInAs, waitForSaved } from "../../../test/support/e2e";
import { seedFactory } from "../../../test/support/seed";

// Building a team in the builder: renaming the orchestrator, writing instructions, adding a skill
// and attaching it, adding subagents up to the cap, and deleting. Each edit is checked after a
// reload and in the database.

type SeededFactory = Awaited<ReturnType<typeof seedFactory>>;

let userId: string;

test.beforeEach(async ({ context }) => {
    await resetDatabase();
    ({ userId } = await signInAs(context, "ada@example.com"));
});

async function openSupportDesk(page: Page, skills: { name: string }[] = []): Promise<SeededFactory> {
    const factory = await seedFactory({
        name: "Support Desk",
        ownerId: userId,
        skills,
    });
    await page.goto(`/factories/${factory.id}`);
    return factory;
}

async function boxOf(locator: Locator) {
    const box = await locator.boundingBox();
    if (!box) {
        throw new Error("The element isn't rendered.");
    }
    return box;
}

function libraryOf(page: Page) {
    return page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Library", exact: true }) });
}

test("renaming the factory and writing the orchestrator's instructions persist", async ({ page }) => {
    const factory = await openSupportDesk(page);

    await page.getByRole("group", { name: "Orchestrator" }).click();
    await page.getByLabel("Factory name").fill("Helpdesk");
    await page.getByLabel("Instructions").fill("Always be kind.");
    await waitForSaved(page);

    await page.reload();
    await expect(page.getByRole("banner")).toContainText("Helpdesk");
    await expect(page.getByLabel("Factory name")).toHaveValue("Helpdesk");
    await expect(page.getByLabel("Instructions")).toHaveValue("Always be kind.");

    const saved = await db().factory.findUniqueOrThrow({ where: { id: factory.id } });
    expect(saved.name).toBe("Helpdesk");
    const orchestrator = await db().agent.findUniqueOrThrow({ where: { id: factory.orchestratorId } });
    expect(orchestrator.name).toBe("Helpdesk");
    expect(orchestrator.instructions).toBe("Always be kind.");
});

test("a new skill can be attached before its save finishes", async ({ page }) => {
    const factory = await openSupportDesk(page);
    const orchestratorCard = page.getByRole("group", { name: "Orchestrator" });

    await page.getByRole("button", { name: "New Skills", exact: true }).click();
    const editor = page.getByRole("dialog", { name: /^Edit skill/ });
    await editor.getByLabel("Name").fill("triage");
    await editor.getByLabel("When to load").fill("Tickets");
    await editor.getByLabel("Content (markdown)").fill("# Triage");
    await editor.getByRole("button", { name: "Save" }).click();

    await dragItemToAgent(page, "triage", "Orchestrator");
    await waitForSaved(page);
    await expect(orchestratorCard.getByRole("button", { name: "triage", exact: true })).toBeVisible();

    await libraryOf(page).getByText("triage", { exact: true }).click();
    const inspector = page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Skill", exact: true }) });
    // The Used by field is a <label>, so the agent button inside it takes the field's name.
    await expect(inspector.getByLabel("Used by")).toHaveText("Orchestrator");

    await page.reload();
    await expect(orchestratorCard.getByRole("button", { name: "triage", exact: true })).toBeVisible();

    const skills = await db().skill.findMany({ where: { factoryId: factory.id } });
    expect(skills).toHaveLength(1);
    expect(skills[0].name).toBe("triage");
    expect(skills[0].description).toBe("Tickets");
    expect(skills[0].content).toBe("# Triage");
    const links = await db().agentSkill.findMany();
    expect(links).toEqual([{ agentId: factory.orchestratorId, skillId: skills[0].id }]);
});

test("pasting a SKILL.md fills in its name and when to load, and keeps only the body", async ({ page }) => {
    const factory = await openSupportDesk(page);
    const skillMarkdown = [
        "---",
        "name: Account Research",
        "description: Research a company before a call.",
        "---",
        "",
        "# Account research",
    ].join("\n");

    await page.getByRole("button", { name: "New Skills", exact: true }).click();
    const editor = page.getByRole("dialog", { name: /^Edit skill/ });
    await editor.getByLabel("Content (markdown)").fill(skillMarkdown);
    await expect(editor.getByLabel("Name")).toHaveValue("account_research");
    await expect(editor.getByLabel("When to load")).toHaveValue("Research a company before a call.");
    await expect(editor.getByLabel("Content (markdown)")).toHaveValue("# Account research");
    await editor.getByRole("button", { name: "Save" }).click();
    await waitForSaved(page);

    const skill = await db().skill.findFirstOrThrow({ where: { factoryId: factory.id } });
    expect(skill.name).toBe("account_research");
    expect(skill.description).toBe("Research a company before a call.");
    expect(skill.content).toBe("# Account research");
});

test("subagents stop at three, and deleting a skill detaches it from every agent", async ({ page }) => {
    const factory = await openSupportDesk(page, [{ name: "triage" }]);
    const orchestratorCard = page.getByRole("group", { name: "Orchestrator" });
    const addSubagent = page.getByRole("button", { name: /Subagent \d\/3/ });

    await expect(addSubagent).toContainText("0/3");
    for (const slot of [1, 2, 3]) {
        await addSubagent.click();
        const card = page.getByRole("group", { name: `Subagent ${slot}`, exact: true });
        await expect(card).toBeAttached();
        const orchestratorBox = await boxOf(orchestratorCard);
        const cardBox = await boxOf(card);
        expect(cardBox.x).toBeGreaterThan(orchestratorBox.x + orchestratorBox.width);
    }
    await expect(addSubagent).toContainText("3/3");
    await expect(addSubagent).toBeDisabled();

    // New cards land past the edge of the canvas, so bring them all into view.
    await page.getByRole("button", { name: "Fit View" }).click();
    const researcherCard = page.getByRole("group", { name: "Subagent 1", exact: true });
    await researcherCard.click();
    await page.getByLabel("Name", { exact: true }).fill("Researcher");
    await page.getByLabel("When to delegate").fill("Research questions.");
    await waitForSaved(page);
    await expect(researcherCard).toContainText("Researcher");

    await dragItemToAgent(page, "triage", "Orchestrator");
    await waitForSaved(page);
    await dragItemToAgent(page, "triage", "Subagent 1");
    await waitForSaved(page);
    await expect(orchestratorCard.getByRole("button", { name: "triage", exact: true })).toBeVisible();
    await expect(researcherCard.getByRole("button", { name: "triage", exact: true })).toBeVisible();

    await libraryOf(page).getByText("triage", { exact: true }).click();
    await page.getByRole("button", { name: "Delete skill" }).click();
    await expect(orchestratorCard.getByRole("button", { name: "triage", exact: true })).toHaveCount(0);
    await expect(researcherCard.getByRole("button", { name: "triage", exact: true })).toHaveCount(0);
    await waitForSaved(page);

    await page.reload();
    await expect(researcherCard).toContainText("Researcher");
    await expect(page.getByRole("button", { name: "triage", exact: true })).toHaveCount(0);

    await page.getByRole("group", { name: "Subagent 3", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Subagent 3", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Delete subagent" }).click();
    await waitForSaved(page);
    await expect(addSubagent).toContainText("2/3");
    await expect(addSubagent).toBeEnabled();

    const agents = await db().agent.findMany({
        where: { factoryId: factory.id },
        orderBy: { slot: "asc" },
    });
    expect(agents.map((agent) => agent.slot)).toEqual([0, 1, 2]);
    expect(agents[1].name).toBe("Researcher");
    expect(agents[1].description).toBe("Research questions.");
    expect(await db().skill.count()).toBe(0);
    expect(await db().agentSkill.count()).toBe(0);
});
