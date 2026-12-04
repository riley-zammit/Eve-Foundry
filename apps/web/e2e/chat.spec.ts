import { expect, test } from "@playwright/test";
import { E2E_MODELS } from "../../../test/support/e2e-server";
import { resetDatabase, signInAs } from "../../../test/support/e2e";
import { seedFactory } from "../../../test/support/seed";

// The FOUNDRY_E2E hooks: the builder lists test/support/e2e-server.ts's models, and the chat panel talks
// to the real eve channel, answered by agent/lib/e2e-model.ts's mock model. eve keeps chat
// sessions in its local workflow world (.eve/.workflow-data), not Postgres, so there's no session
// row to check.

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
