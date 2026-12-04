import { expect, test } from "@playwright/test";
import { db, resetDatabase } from "../../../test/support/e2e";

const EMAIL = "ada@example.com";
const PASSWORD = "correct horse battery";

test.beforeEach(async () => {
    await resetDatabase();
});

test("a signed-out visitor is sent to sign in, signs up, lands home, and signs out", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/sign-in\?/);
    const next = new URL(page.url()).searchParams.get("next");
    expect(next).toBe("/");

    await page.getByRole("link", { name: "Sign up" }).click();
    await expect(page.getByRole("heading", { name: "Create your Foundry account" })).toBeVisible();
    // Next keeps the sign-in page mounted but hidden after the client navigation, so look only
    // inside the visible page.
    const signUpPage = page.getByRole("main");
    await signUpPage.getByLabel("Name").fill("Ada Lovelace");
    await signUpPage.getByLabel("Email").fill(EMAIL);
    await signUpPage.getByLabel("Password").fill(PASSWORD);
    await signUpPage.getByRole("button", { name: "Sign up" }).click();

    await expect(page).toHaveURL("/");
    await expect(page.getByText(EMAIL, { exact: true })).toBeVisible();
    await expect(page.getByText("No factories yet.")).toBeVisible();

    const users = await db().user.findMany();
    expect(users).toHaveLength(1);
    expect(users[0].email).toBe(EMAIL);
    const sessions = await db().userSession.findMany();
    expect(sessions).toHaveLength(1);
    const account = await db().account.findFirstOrThrow({ where: { userId: users[0].id } });
    expect(account.password).toBeTruthy();
    expect(account.password).not.toContain(PASSWORD);

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL("/sign-in");

    await page.goto("/");
    await expect(page).toHaveURL(/\/sign-in\?next=/);
});
