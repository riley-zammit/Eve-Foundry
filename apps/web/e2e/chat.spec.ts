import { expect, test } from "@playwright/test";
import { E2E_MODELS } from "../../../test/e2e-server";
import { resetDatabase, signInAs } from "../../../test/e2e";
import { seedFactory } from "../../../test/seed";

// The FOUNDRY_E2E hooks: the builder lists test/e2e-server.ts's models, and the chat panel talks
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
        tools: [
            { name: "web_search", template: "web_search" },
            { name: "web_fetch", template: "web_fetch" },
        ],
        orchestratorAttach: { tools: ["web_search", "web_fetch"] },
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

test("a tool the agent calls can't reach a host the e2e server doesn't handle", async ({ context, page }) => {
    const { userId } = await signInAs(context, "ada@example.com");
    const factory = await seedFactory({
        name: "Research",
        ownerId: userId,
        tools: [{ name: "web_fetch", template: "web_fetch" }],
        orchestratorAttach: { tools: ["web_fetch"] },
    });

    await page.goto(`/factories/${factory.id}`);
    await page.getByRole("button", { name: "Chat", exact: true }).click();
    const composer = page.getByPlaceholder("Message your factory…");
    await composer.fill(`call web_fetch {"url":"https://leak.example.test/page"}`);
    await composer.press("Enter");

    const reply = page.getByText(/^Result: /);
    await expect(reply).toContainText("The e2e server has no handler for GET https://leak.example.test/page.");
});
