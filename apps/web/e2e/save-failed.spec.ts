import { expect, test, type Page, type Request } from "@playwright/test";
import { db, resetDatabase, signInAs } from "../../../test/support/e2e";
import { seedFactory } from "../../../test/support/seed";

// A failed autosave: the builder says so, and a reload shows what the database kept. The builder
// saves through server actions, which are POSTs carrying a `next-action` header, so aborting
// those in the browser fails the save without touching the app.

let userId: string;

test.beforeEach(async ({ context }) => {
    await resetDatabase();
    ({ userId } = await signInAs(context, "ada@example.com"));
});

function isServerAction(request: Request) {
    return request.method() === "POST" && Boolean(request.headers()["next-action"]);
}

// Opens a seeded "Support Desk" factory with the orchestrator selected. seedFactory names the
// orchestrator "Orchestrator", and the header and "Factory name" field show that name.
async function openSupportDesk(page: Page) {
    const factory = await seedFactory({
        name: "Support Desk",
        ownerId: userId,
    });
    await page.goto(`/factories/${factory.id}`);
    await page.getByRole("group", { name: "Orchestrator" }).click();
    return factory;
}

test("a failed save says so, and a reload shows what was kept", async ({ page }) => {
    const factory = await openSupportDesk(page);
    await page.route("**/*", async (route) => {
        if (isServerAction(route.request())) {
            await route.abort();
        } else {
            await route.continue();
        }
    });

    await page.getByLabel("Factory name").fill("Broken");
    await expect(page.getByRole("status", { name: "Save status" })).toHaveText("Save failed. Reload to see what was kept.");

    await page.unroute("**/*");
    await page.reload();
    await expect(page.getByRole("banner")).toContainText("Orchestrator");
    await expect(page.getByRole("banner")).not.toContainText("Broken");

    const saved = await db().factory.findUniqueOrThrow({ where: { id: factory.id } });
    expect(saved.name).toBe("Support Desk");
    const orchestrator = await db().agent.findUniqueOrThrow({ where: { id: factory.orchestratorId } });
    expect(orchestrator.name).toBe("Orchestrator");
});

test("a save after a failed one still lands", async ({ page }) => {
    const factory = await openSupportDesk(page);
    let abortedActions = 0;
    await page.route("**/*", async (route) => {
        if (isServerAction(route.request()) && abortedActions === 0) {
            abortedActions += 1;
            await route.abort();
        } else {
            await route.continue();
        }
    });
    const saveStatus = page.getByRole("status", { name: "Save status" });
    const nameField = page.getByLabel("Factory name");

    await nameField.fill("Broken");
    await expect(saveStatus).toHaveText("Save failed. Reload to see what was kept.");

    const fixedSave = page.waitForResponse((response) => isServerAction(response.request()));
    await nameField.fill("Fixed");
    await fixedSave;
    // TODO: the builder keeps "Save failed" once a save fails, even after a later save lands
    // (queueSave never leaves the error state), so the status doesn't return to "Saved" until
    // a reload.
    await expect(saveStatus).toHaveText("Save failed. Reload to see what was kept.");

    await page.unroute("**/*");
    await page.reload();
    await expect(page.getByRole("banner")).toContainText("Fixed");
    await expect(page.getByLabel("Factory name")).toHaveValue("Fixed");

    const orchestrator = await db().agent.findUniqueOrThrow({ where: { id: factory.orchestratorId } });
    expect(orchestrator.name).toBe("Fixed");
    const saved = await db().factory.findUniqueOrThrow({ where: { id: factory.id } });
    expect(saved.name).toBe("Fixed");
});
