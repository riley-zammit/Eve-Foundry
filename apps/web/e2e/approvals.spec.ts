import { expect, test, type Page } from "@playwright/test";
import { db, resetDatabase, signInAs, waitForSaved } from "../../../test/e2e";
import { MCP_URL } from "../../../test/oauth-server";
import { seedFactory } from "../../../test/seed";

// A gated connection tool in chat: it asks before it runs, Deny refuses the call, Approve runs
// it, and turning the gate off in the builder applies from the next message. The agent answers
// the MCP server from test/e2e-server.ts. eve keeps approvals with its chat sessions in its local
// workflow world (.eve/.workflow-data), not Postgres, so there's no approval row to check.
// A turn waiting on an approval also stays open, so Stop is tested here too.

// MCP tools are deferred, so the agent calls them through eve__tool.
const SEARCH_ADA = `call eve__tool {"name":"crm__search_contacts","input":{"query":"ada"}}`;

let userId: string;

test.beforeEach(async ({ context }) => {
    await resetDatabase();
    ({ userId } = await signInAs(context, "ada@example.com"));
});

function libraryOf(page: Page) {
    return page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Library", exact: true }) });
}

function toolInspectorOf(page: Page, toolName: string) {
    return page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: toolName, exact: true }) });
}

function chatOf(page: Page) {
    return page.getByRole("complementary").filter({ hasText: "Chat with the orchestrator" });
}

// The mock model answers a `call` with the chat's first tool result, so each call gets a new chat.
async function sendInNewChat(page: Page, message: string) {
    const chat = chatOf(page);
    await chat.getByRole("button", { name: "New chat" }).click();
    await expect(chat.getByText(/^Result: /)).toHaveCount(0);
    const composer = chat.getByPlaceholder("Message your factory…");
    await composer.fill(message);
    await composer.press("Enter");
}

async function seedGatedFactory() {
    const factory = await seedFactory({
        name: "Support Desk",
        ownerId: userId,
        connections: [{ name: "crm", url: MCP_URL, signedIn: true }],
        orchestratorAttach: { connections: ["crm"] },
    });
    // A connection tool's gate is keyed by the connection's id, which only exists once it's seeded.
    await db().toolGate.create({
        data: {
            factoryId: factory.id,
            toolKey: `${factory.connections.crm}:search_contacts`,
            run: "always",
            result: "never",
        },
    });
    return factory;
}

test("a gated tool waits for approval, and turning the gate off applies from the next message", async ({ page }) => {
    const factory = await seedGatedFactory();

    await page.goto(`/factories/${factory.id}`);
    await page.getByRole("button", { name: "Chat", exact: true }).click();
    const chat = chatOf(page);
    const approval = chat.getByRole("group", { name: "Approve this call" });
    const reply = chat.getByText(/^Result: /);

    await sendInNewChat(page, SEARCH_ADA);
    await expect(approval).toBeVisible();
    await expect(approval).toContainText("crm__search_contacts");
    await approval.getByRole("button", { name: "Deny", exact: true }).click();
    await expect(approval).toHaveCount(0);
    await expect(reply).toHaveText(`Result: "Tool execution was denied."`);

    await sendInNewChat(page, SEARCH_ADA);
    await expect(approval).toBeVisible();
    await approval.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(approval).toHaveCount(0);
    await expect(reply).toContainText(JSON.stringify({ query: "ada" }));

    // The inspector is hidden while the chat is open.
    await chat.getByRole("button", { name: "Close", exact: true }).click();
    const library = libraryOf(page);
    await library.getByRole("button", { name: /Connection tools/ }).click();
    await library.getByText("search_contacts", { exact: true }).click();
    // Not getByLabel: the "After it returns" hint also says "before it runs".
    const runApproval = toolInspectorOf(page, "search_contacts").getByRole("combobox", { name: /^Before it runs/ });
    await expect(runApproval).toHaveValue("always");
    await runApproval.selectOption({ label: "Off" });
    await waitForSaved(page);
    expect(await db().toolGate.count()).toBe(0);

    await page.getByRole("button", { name: "Chat", exact: true }).click();
    await sendInNewChat(page, SEARCH_ADA);
    await expect(reply).toContainText(JSON.stringify({ query: "ada" }));
    await expect(approval).toHaveCount(0);
});

test("Stop ends a turn waiting on an approval, and the chat takes the next message", async ({ page }) => {
    const factory = await seedGatedFactory();

    await page.goto(`/factories/${factory.id}`);
    await page.getByRole("button", { name: "Chat", exact: true }).click();
    const chat = chatOf(page);
    const approval = chat.getByRole("group", { name: "Approve this call" });
    const stop = chat.getByRole("button", { name: "Stop", exact: true });

    await expect(stop).toHaveCount(0);
    await sendInNewChat(page, SEARCH_ADA);
    await expect(approval).toBeVisible();
    await stop.click();
    await expect(approval).toHaveCount(0);
    await expect(stop).toHaveCount(0);
    await expect(chat.getByText(/^Result: /)).toHaveCount(0);

    const composer = chat.getByPlaceholder("Message your factory…");
    await composer.fill("hello");
    await composer.press("Enter");
    await expect(chat.getByText(/^Tools: /)).toBeVisible();
});
