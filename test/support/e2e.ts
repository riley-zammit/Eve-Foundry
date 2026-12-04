import { getDb } from "@foundry/factory/db";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { signUpWithCookie } from "./accounts";

export { resetDatabase } from "./database";

// Signs up a new person and gives the browser their session cookie, so a spec can start signed in.
// The UI tests set FOUNDRY_TEST_ORIGIN, so the sign-up is for the test server's host.
export async function signInAs(context: BrowserContext, email: string) {
    const { userId, cookie } = await signUpWithCookie(email);
    const cookies = cookie.split("; ").map((pair) => {
        const separator = pair.indexOf("=");
        // Better Auth prefixes its cookies with __Secure- under `next start`, since NODE_ENV is
        // production there. The value is signed with the same secret either way.
        return {
            name: `__Secure-${pair.slice(0, separator)}`,
            value: pair.slice(separator + 1),
            domain: "localhost",
            path: "/",
            httpOnly: true,
            secure: true,
            sameSite: "Lax" as const,
        };
    });
    await context.addCookies(cookies);
    return { userId };
}

// Waits for the builder's save status to go through "Saving…" and land on "Saved", so the
// edit is in the database before a spec checks it.
export async function waitForSaved(page: Page) {
    const saveStatus = page.getByRole("status", { name: "Save status" });
    await expect(saveStatus).toHaveText("Saving…");
    await expect(saveStatus).toHaveText("Saved");
}

// The test database, for checking what the UI saved.
export function db() {
    return getDb();
}

// Drags a library row onto an agent card, by the card's label: "Orchestrator" or "Subagent 1".
// Playwright's dragTo fires the native drag events, so the row's dataTransfer reaches the card.
export async function dragItemToAgent(page: Page, itemName: string, cardLabel: string) {
    const library = page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Library", exact: true }) });
    const card = page.getByRole("group", { name: cardLabel, exact: true });
    await library.getByText(itemName, { exact: true }).dragTo(card);
}
