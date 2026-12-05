import { expect, test, type Page } from "@playwright/test";
import { db, resetDatabase, signInAs, waitForSaved } from "../../../test/support/e2e";
import { seedFactory } from "../../../test/support/seed";

// Finding toolkit items: the library's search narrows every section, and the + on an agent card
// opens a picker that adds and removes items without dragging.

let userId: string;

test.beforeEach(async ({ context }) => {
    await resetDatabase();
    ({ userId } = await signInAs(context, "ada@example.com"));
});

async function openBlogFactory(page: Page) {
    const factory = await seedFactory({
        name: "Blog factory",
        ownerId: userId,
        skills: [
            {
                name: "triage",
                description: "Sort incoming tickets",
            },
            {
                name: "refunds",
                description: "Handle refund requests",
            },
        ],
        tools: [
            {
                name: "generate_image",
                template: "generate_image",
            },
        ],
        subagents: [{ name: "Writer" }],
    });
    await page.goto(`/factories/${factory.id}`);
    return factory;
}

function libraryOf(page: Page) {
    return page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Library", exact: true }) });
}

test("the library search narrows every section, opens closed ones, and Escape clears it", async ({ page }) => {
    await openBlogFactory(page);
    const library = libraryOf(page);
    const search = library.getByLabel("Search the toolkit");
    await expect(library.getByText("refunds", { exact: true })).toBeVisible();
    // React Flow shows cards once it has measured them, so the page has hydrated by then.
    await expect(page.getByRole("group", { name: "Orchestrator", exact: true })).toBeVisible();

    await page.keyboard.press("/");
    await expect(search).toBeFocused();

    // Matches the description, and hides sections with nothing that matches.
    await search.fill("tickets");
    await expect(library.getByText("triage", { exact: true })).toBeVisible();
    await expect(library.getByText("refunds", { exact: true })).toHaveCount(0);
    await expect(library.getByRole("heading", { name: "Tools", exact: true })).toHaveCount(0);

    // Plugins start closed, but a search shows what matches inside.
    await search.fill("web search");
    await expect(library.getByText("Web Search", { exact: true })).toBeVisible();

    await search.fill("nothing like this");
    await expect(library.getByText("Nothing in the toolkit matches.")).toBeVisible();

    await search.press("Escape");
    await expect(search).toHaveValue("");
    await expect(library.getByText("refunds", { exact: true })).toBeVisible();
    await expect(library.getByText("generate_image", { exact: true })).toBeVisible();
});

test("the + on an agent card adds and removes toolkit items, and they persist", async ({ page }) => {
    const factory = await openBlogFactory(page);
    const writerCard = page.getByRole("group", { name: "Subagent 1", exact: true });
    const triageChip = writerCard.getByRole("button", { name: "triage", exact: true });
    const refundsChip = writerCard.getByRole("button", { name: "refunds", exact: true });

    await writerCard.getByRole("button", { name: "Add to Subagent 1" }).click();
    const picker = page.getByRole("dialog", { name: "Add to Writer" });
    const search = picker.getByLabel("Search the toolkit");
    await expect(search).toBeFocused();

    // Enter adds the first match, and the picker stays open for more.
    await search.fill("tri");
    await search.press("Enter");
    await waitForSaved(page);
    await expect(triageChip).toBeVisible();
    await expect(picker.getByRole("button", { name: /^triage/ })).toHaveAttribute("aria-pressed", "true");

    await search.fill("");
    await picker.getByRole("button", { name: /^refunds/ }).click();
    await waitForSaved(page);
    await expect(refundsChip).toBeVisible();

    // Picking an item the agent has takes it off.
    await picker.getByRole("button", { name: /^triage/ }).click();
    await waitForSaved(page);
    await expect(triageChip).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);

    await page.reload();
    await expect(refundsChip).toBeVisible();
    await expect(triageChip).toHaveCount(0);

    const links = await db().agentSkill.findMany({ include: { skill: true } });
    const linked = links.map((link) => ({
        agentId: link.agentId,
        skill: link.skill.name,
    }));
    expect(linked).toEqual([
        {
            agentId: factory.subagents.Writer,
            skill: "refunds",
        },
    ]);
});
