import { expect, test } from "@playwright/test";
import { E2E_MODELS } from "../../../test/support/e2e-server";
import { db, resetDatabase, signInAs } from "../../../test/support/e2e";
import { seedFactory } from "../../../test/support/seed";

// The FOUNDRY_E2E hooks: the builder lists test/support/e2e-server.ts's models, and the chat panel talks
// to the real eve channel, answered by agent/lib/e2e-model.ts's mock model. eve keeps chat
// sessions in its local workflow world (.eve/.workflow-data), not Postgres. Only the chat list's
// row, from agent/hooks/chats.ts, is in Postgres.

test.beforeEach(async () => {
    await resetDatabase();
});

test("the builder lists the mocked models and the chat replies with the orchestrator's tools", async ({ context, page }) => {
    const { userId } = await signInAs(context, "ada@example.com");
    const factory = await seedFactory({
        name: "Research",
        ownerId: userId,
        orchestratorAttach: { plugins: ["web_search"] },
    });

    await page.goto(`/factories/${factory.id}`);
    await page.getByText("ORCHESTRATOR", { exact: true }).click();
    await page.getByLabel("Model").click();
    const picker = page.getByRole("dialog", { name: "Choose a model" });
    for (const model of E2E_MODELS) {
        await expect(picker.getByText(model.id, { exact: true })).toBeVisible();
    }
    await expect(picker.getByRole("listitem")).toHaveCount(E2E_MODELS.length);
    await picker.getByRole("button", { name: "Close" }).click();

    await page.getByRole("button", { name: "Chat", exact: true }).click();
    const composer = page.getByPlaceholder("Message your factory…");
    await composer.fill("hello");
    await composer.press("Enter");

    const reply = page.getByText(/^Tools: /);
    await expect(reply).toContainText("web_fetch");
    await expect(reply).toContainText("web_search");
});

test("the chat lists its conversations in the library's place", async ({ context, page }) => {
    const { userId } = await signInAs(context, "ada@example.com");
    const factory = await seedFactory({
        name: "Research",
        ownerId: userId,
    });
    const library = page.getByRole("heading", { name: "Library", exact: true });
    const chatList = page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Chats", exact: true }) });

    await page.goto(`/factories/${factory.id}`);
    await page.getByRole("button", { name: "Chat", exact: true }).click();
    await expect(library).toHaveCount(0);
    await expect(chatList.getByText(/^No chats yet/)).toBeVisible();
    const composer = page.getByPlaceholder("Message your factory…");
    await composer.fill("hello");
    await composer.press("Enter");
    await expect(page.getByText(/^Tools: /)).toBeVisible();

    const chat = chatList.getByRole("listitem");
    await expect(chat).toHaveCount(1);
    await expect(chat).toContainText("hello");
    await expect(chat.getByRole("img", { name: "Web chat" })).toBeVisible();
    await expect(chat).toHaveAttribute("aria-current", "true");
    const rows = await db().chat.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].factoryId).toBe(factory.id);
    expect(rows[0].channel).toBe("web");

    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(library).toBeVisible();
    await expect(chatList).toHaveCount(0);
});

test("the chat renders a reply's markdown and opens its links in a new tab", async ({ context, page }) => {
    const { userId } = await signInAs(context, "ada@example.com");
    const factory = await seedFactory({
        name: "Research",
        ownerId: userId,
    });

    await page.goto(`/factories/${factory.id}`);
    await page.getByRole("button", { name: "Chat", exact: true }).click();
    const composer = page.getByPlaceholder("Message your factory…");
    await composer.fill("say **Done.** Run `npm test`, then read [the docs](https://example.com/docs).");
    await composer.press("Enter");

    await expect(page.locator("strong", { hasText: "Done." })).toBeVisible();
    await expect(page.locator("code", { hasText: "npm test" })).toBeVisible();
    const link = page.getByRole("link", { name: "the docs" });
    await expect(link).toHaveAttribute("href", "https://example.com/docs");
    await expect(link).toHaveAttribute("target", "_blank");
});

test("a tool the agent calls can't reach a host the e2e server doesn't handle", async ({ context, page }) => {
    const { userId } = await signInAs(context, "ada@example.com");
    const factory = await seedFactory({
        name: "Research",
        ownerId: userId,
        orchestratorAttach: { plugins: ["web_search"] },
    });

    await page.goto(`/factories/${factory.id}`);
    await page.getByRole("button", { name: "Chat", exact: true }).click();
    const composer = page.getByPlaceholder("Message your factory…");
    await composer.fill(`call web_fetch {"url":"https://leak.example.test/page"}`);
    await composer.press("Enter");

    const reply = page.getByText(/^Result: /);
    await expect(reply).toContainText("The e2e server has no handler for GET https://leak.example.test/page.");
});
