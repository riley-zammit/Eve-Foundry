import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { db, dragItemToAgent, resetDatabase, signInAs, waitForSaved } from "../../../test/e2e";
import { AUTHORIZATION_ENDPOINT, ISSUER, MCP_URL } from "../../../test/oauth-server";
import { seedFactory } from "../../../test/seed";

// Connecting an MCP server: signing in through the popup, listing and attaching its tools, and
// the agent calling one. Then a new URL and signing out each delete the credential. The web app
// and the agent answer the server from test/e2e-server.ts; only its consent page, which the
// browser loads, is stubbed here.

type SeedFactoryInput = Parameters<typeof seedFactory>[0];

let userId: string;

test.beforeEach(async ({ context }) => {
    await resetDatabase();
    ({ userId } = await signInAs(context, "ada@example.com"));
    await approveConsent(context);
});

async function openSupportDesk(page: Page, connections: SeedFactoryInput["connections"] = []) {
    const factory = await seedFactory({
        name: "Support Desk",
        ownerId: userId,
        connections,
    });
    await page.goto(`/factories/${factory.id}`);
    return factory;
}

// The server's consent page approves at once, sending the popup back to Foundry's callback.
// Playwright doesn't route the hops of a redirect, so this routes /oauth/start instead: the real
// route runs, and its redirect to the consent page becomes the consent page's redirect back.
async function approveConsent(context: BrowserContext) {
    await context.route("**/oauth/start?*", async (route) => {
        const start = await route.fetch({ maxRedirects: 0 });
        const url = new URL(start.headers().location);
        expect(`${url.origin}${url.pathname}`).toBe(AUTHORIZATION_ENDPOINT);
        const redirect = new URL(url.searchParams.get("redirect_uri")!);
        redirect.searchParams.set("code", "abc");
        redirect.searchParams.set("state", url.searchParams.get("state")!);
        redirect.searchParams.set("iss", ISSUER);
        await route.fulfill({
            status: 302,
            headers: { location: redirect.toString() },
        });
    });
}

function libraryOf(page: Page) {
    return page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Library", exact: true }) });
}

function connectionInspectorOf(page: Page) {
    return page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Connection", exact: true }) });
}

// Clicks Sign in and waits for the popup to report back and close itself.
async function signInThroughPopup(context: BrowserContext, page: Page) {
    const popupClosed = context.waitForEvent("page").then((popup) => popup.waitForEvent("close"));
    await connectionInspectorOf(page).getByRole("button", { name: "Sign in", exact: true }).click();
    await popupClosed;
}

async function sendChat(page: Page, message: string) {
    const composer = page.getByPlaceholder("Message your factory…");
    await composer.fill(message);
    await composer.press("Enter");
}

test("signing in lists the server's tools, and the agent calls the one attached", async ({ context, page }) => {
    const factory = await openSupportDesk(page);
    const inspector = connectionInspectorOf(page);

    await page.getByRole("button", { name: "New Connections", exact: true }).click();
    await page.getByRole("dialog", { name: "Add a connection" }).getByRole("button", { name: "Custom URL" }).click();
    const editor = page.getByRole("dialog", { name: /^Edit connection/ });
    await editor.getByLabel("Name").fill("crm");
    await editor.getByLabel("URL").fill(MCP_URL);
    await editor.getByRole("button", { name: "Save" }).click();
    await waitForSaved(page);

    await signInThroughPopup(context, page);
    await expect(inspector.getByText(/^Signed in on /)).toBeVisible();
    await expect(inspector.getByRole("button", { name: "Sign out" })).toBeVisible();

    const library = libraryOf(page);
    await library.getByRole("button", { name: /Connection tools/ }).click();
    await expect(library.getByText("search_contacts", { exact: true })).toBeVisible();
    await dragItemToAgent(page, "search_contacts", "Orchestrator");
    await waitForSaved(page);
    const orchestratorCard = page.getByRole("group", { name: "Orchestrator", exact: true });
    await expect(orchestratorCard.getByRole("button", { name: "search_contacts", exact: true })).toBeVisible();

    // MCP tools are deferred, so they never appear in "Tools:". The agent finds them with
    // eve__search and calls them with eve__tool.
    await page.getByRole("button", { name: "Chat", exact: true }).click();
    await sendChat(page, `call eve__search {"query":"search_contacts"}`);
    await expect(page.getByText(/^Result: /)).toContainText("crm__search_contacts");

    // The mock model answers a `call` with the chat's first tool result, so the call gets a new chat.
    await page.getByRole("button", { name: "New chat" }).click();
    await expect(page.getByText(/^Result: /)).toHaveCount(0);
    await sendChat(page, `call eve__tool {"name":"crm__search_contacts","input":{"query":"ada"}}`);
    await expect(page.getByText(/^Result: /)).toContainText(JSON.stringify({ query: "ada" }));

    const connection = await db().connection.findFirstOrThrow({ where: { factoryId: factory.id } });
    const credentials = await db().connectionCredential.findMany({ where: { connectionId: connection.id } });
    expect(credentials).toHaveLength(1);
    expect(credentials[0].serverUrl).toBe(MCP_URL);
    expect(credentials[0].encrypted).not.toContain("at-1");
    const attachments = await db().agentConnection.findMany({ where: { connectionId: connection.id } });
    expect(attachments).toHaveLength(1);
    expect(attachments[0].agentId).toBe(factory.orchestratorId);
    expect(attachments[0].allowedTools).toContain("search_contacts");
});

// The plugin catalogs fail offline, so the plugin list is empty.
test("connections and plugins each open their own list, and a search offers the other", async ({ page }) => {
    await openSupportDesk(page);

    await page.getByRole("button", { name: "New Connections", exact: true }).click();
    const connectionCatalog = page.getByRole("dialog", { name: "Add a connection" });
    await expect(connectionCatalog.getByText("Gmail", { exact: true })).toBeVisible();
    await expect(connectionCatalog.getByRole("button", { name: "Custom URL" })).toBeVisible();
    await connectionCatalog.getByRole("button", { name: "Close" }).click();

    await page.getByRole("button", { name: "New Plugins", exact: true }).click();
    const pluginCatalog = page.getByRole("dialog", { name: "Add a plugin" });
    await expect(pluginCatalog.getByText("No plugins match.")).toBeVisible();
    await expect(pluginCatalog.getByText("Gmail", { exact: true })).toBeHidden();
    await expect(pluginCatalog.getByRole("button", { name: "Custom URL" })).toBeHidden();

    await pluginCatalog.getByPlaceholder("Search plugins").fill("gmail");
    await expect(pluginCatalog.getByText(/\d+ connections? match/)).toBeVisible();
    await pluginCatalog.getByRole("button", { name: "Show connections" }).click();
    await expect(connectionCatalog.getByText("Gmail", { exact: true })).toBeVisible();
});

test("a new URL and signing out each delete the credential", async ({ context, page }) => {
    const factory = await openSupportDesk(page, [{ name: "crm", url: MCP_URL, signedIn: true }]);
    const connectionId = factory.connections.crm;
    const inspector = connectionInspectorOf(page);
    const editor = page.getByRole("dialog", { name: /^Edit connection/ });

    await libraryOf(page).getByText("crm", { exact: true }).click();
    await expect(inspector.getByText(/^Signed in on /)).toBeVisible();
    await inspector.getByRole("button", { name: "Edit connection" }).click();
    await editor.getByLabel("URL").fill("https://other.example.test/mcp");
    await editor.getByRole("button", { name: "Save" }).click();
    await waitForSaved(page);
    await expect(inspector.getByText(/^Not signed in/)).toBeVisible();
    expect(await db().connectionCredential.count({ where: { connectionId } })).toBe(0);

    await inspector.getByRole("button", { name: "Edit connection" }).click();
    await editor.getByLabel("URL").fill(MCP_URL);
    await editor.getByRole("button", { name: "Save" }).click();
    await waitForSaved(page);
    await signInThroughPopup(context, page);
    await expect(inspector.getByText(/^Signed in on /)).toBeVisible();
    expect(await db().connectionCredential.count({ where: { connectionId } })).toBe(1);

    await inspector.getByRole("button", { name: "Sign out" }).click();
    await waitForSaved(page);
    await expect(inspector.getByText(/^Not signed in/)).toBeVisible();
    expect(await db().connectionCredential.count({ where: { connectionId } })).toBe(0);
});
