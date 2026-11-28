import { DEFAULT_MODEL } from "@foundry/factory";
import { expect, test } from "@playwright/test";
import { db, resetDatabase } from "../../../test/e2e";

// A new person's first visit, from sign-up to a chat with their first factory, all through the
// browser. Nothing is seeded.

const EMAIL = "ada@example.com";
const PASSWORD = "correct horse battery";
const FACTORY_NAME = "Support Desk";

test.beforeEach(async () => {
    await resetDatabase();
});

test("a new person signs up, creates a factory, chats with it, comes back, and signs out", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/sign-in\?/);
    await page.getByRole("link", { name: "Sign up" }).click();
    await expect(page.getByRole("heading", { name: "Create your Foundry account" })).toBeVisible();
    // Next keeps the sign-in page mounted but hidden after the client navigation.
    const signUpPage = page.getByRole("main");
    await signUpPage.getByLabel("Name").fill("Ada Lovelace");
    await signUpPage.getByLabel("Email").fill(EMAIL);
    await signUpPage.getByLabel("Password").fill(PASSWORD);
    await signUpPage.getByRole("button", { name: "Sign up" }).click();
    await expect(page).toHaveURL("/");

    await page.getByPlaceholder("New factory name").fill(FACTORY_NAME);
    await page.getByRole("button", { name: "Create" }).click();
    await expect(page).toHaveURL(/\/factories\/[a-z0-9]+$/);
    const factoryId = new URL(page.url()).pathname.split("/")[2];

    await expect(page.getByRole("banner")).toContainText(FACTORY_NAME);
    const orchestratorCard = page.getByRole("group", { name: "Orchestrator" });
    await expect(orchestratorCard).toContainText(FACTORY_NAME);
    await expect(orchestratorCard.getByRole("button", { name: "web_search", exact: true })).toBeVisible();
    await expect(orchestratorCard.getByRole("button", { name: "web_fetch", exact: true })).toBeVisible();

    await orchestratorCard.getByRole("button", { name: "Chat", exact: true }).click();
    const composer = page.getByPlaceholder("Message your factory…");
    await composer.fill("hello");
    await composer.press("Enter");
    const reply = page.getByText(/^Tools: /);
    await expect(reply).toContainText("web_fetch");
    await expect(reply).toContainText("web_search");

    await page.goto("/");
    const factoryLink = page.getByRole("link", { name: FACTORY_NAME });
    await expect(factoryLink).toHaveAttribute("href", `/factories/${factoryId}`);

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL("/sign-in");
    await page.goto(`/factories/${factoryId}`);
    await expect(page).toHaveURL(/\/sign-in\?/);
    const next = new URL(page.url()).searchParams.get("next");
    expect(next).toBe(`/factories/${factoryId}`);

    const users = await db().user.findMany();
    expect(users).toHaveLength(1);
    const factory = await db().factory.findUniqueOrThrow({ where: { id: factoryId } });
    expect(factory.ownerId).toBe(users[0].id);
    expect(factory.name).toBe(FACTORY_NAME);

    const agents = await db().agent.findMany({ where: { factoryId } });
    expect(agents).toHaveLength(1);
    const orchestrator = agents[0];
    expect(orchestrator.slot).toBe(0);
    expect(orchestrator.name).toBe(FACTORY_NAME);
    expect(orchestrator.model).toBe(DEFAULT_MODEL);

    const tools = await db().tool.findMany({
        where: { factoryId },
        include: { agents: true },
        orderBy: { name: "asc" },
    });
    expect(tools.map((tool) => tool.name)).toEqual(["web_fetch", "web_search"]);
    for (const tool of tools) {
        expect(tool.agents.map((link) => link.agentId)).toEqual([orchestrator.id]);
    }

    const channels = await db().channel.findMany({ where: { factoryId } });
    expect(channels).toHaveLength(1);
    expect(channels[0].kind).toBe("web");

    const sessions = await db().userSession.findMany();
    expect(sessions).toHaveLength(0);
});
