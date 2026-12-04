import { expect, test, type Page, type Request } from "@playwright/test";
import { db, resetDatabase, signInAs, waitForSaved } from "../../../test/support/e2e";
import { rowsOf } from "../../../test/support/actions";
import { signUpWithCookie } from "../../../test/support/accounts";
import { MCP_URL } from "../../../test/support/oauth-server";
import { seedFactory } from "../../../test/support/seed";

// A second person, through the browser and the real chat channel, against a factory they don't
// own: the builder shows them nothing of it, its sign-in won't start, and a save aimed at it is
// refused. Ada owns the factory; Grace is the one signed in.

test.beforeEach(async () => {
    await resetDatabase();
});

function isServerAction(request: Request) {
    return request.method() === "POST" && Boolean(request.headers()["next-action"]);
}

// Sends a server action request again from the page, with its action id and the given body.
async function replayServerAction(page: Page, request: Request, body: string) {
    const headers = request.headers();
    return page.evaluate(async ({ url, actionHeaders, actionBody }) => {
        const response = await fetch(url, {
            method: "POST",
            headers: actionHeaders,
            body: actionBody,
        });
        return {
            status: response.status,
            text: await response.text(),
        };
    }, {
        url: request.url(),
        actionHeaders: {
            "next-action": headers["next-action"],
            "content-type": headers["content-type"],
            accept: headers["accept"],
        },
        actionBody: body,
    });
}

test("another person sees nothing of a factory, can't start its sign-in, and can't save into it", async ({ context, page }) => {
    const ada = await signUpWithCookie("ada@example.com");
    const adaFactory = await seedFactory({
        name: "Ada's",
        ownerId: ada.userId,
        skills: [{ name: "ada-secret-skill", content: "Ada's secret." }],
        tools: [{ name: "ada_classify", template: "decide" }],
        connections: [{ name: "ada-crm", url: MCP_URL, signedIn: true }],
        orchestratorAttach: {
            skills: ["ada-secret-skill"],
            tools: ["ada_classify"],
            connections: ["ada-crm"],
        },
    });
    const adaConnectionId = adaFactory.connections["ada-crm"];
    const adaRowsBefore = await rowsOf(adaFactory.id);
    const { userId: graceId } = await signInAs(context, "grace@example.com");

    await page.goto(`/factories/${adaFactory.id}`);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    const notFoundHtml = await page.content();
    expect(notFoundHtml).not.toContain("ada-secret-skill");
    expect(notFoundHtml).not.toContain("ada-crm");
    expect(notFoundHtml).not.toContain(MCP_URL);

    await page.goto("/");
    await page.getByPlaceholder("New factory name").fill("Grace's");
    await page.getByRole("button", { name: "Create" }).click();
    await expect(page).toHaveURL(/\/factories\/[a-z0-9]+$/);
    const graceFactoryId = new URL(page.url()).pathname.split("/")[2];

    const orchestratorCard = page.getByRole("group", { name: "Orchestrator" });
    await orchestratorCard.getByRole("button", { name: "Chat", exact: true }).click();
    const composer = page.getByPlaceholder("Message your factory…");
    await composer.fill("hello");
    await composer.press("Enter");
    const reply = page.getByText(/^Tools: /);
    // eve's own tools and run_code come with every agent; web_fetch and web_search come from the
    // starter Web Search plugin, and none of Ada's tools are there.
    await expect(reply).toHaveText("Tools: eve__skill, eve__task_cancel, eve__task_wait, run_code, web_fetch, web_search");
    await expect(reply).not.toContainText("ada-crm__");

    const signInPage = await context.newPage();
    await signInPage.goto(`/oauth/start?factory=${adaFactory.id}&connection=${adaConnectionId}`);
    await expect(signInPage.locator("body")).toContainText("account that owns this factory");
    await signInPage.close();
    const cookies = await context.cookies();
    const signInCookies = cookies.filter((cookie) => cookie.name.startsWith("foundry-sign-in-"));
    expect(signInCookies).toEqual([]);

    // A real save from Grace's builder, replayed by her browser. As is, it saves; with Ada's
    // factory id swapped into its arguments, the action throws and Next answers 500.
    await orchestratorCard.click();
    const saveRequest = page.waitForRequest(isServerAction);
    const inspector = page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Orchestrator", exact: true }) });
    await inspector.getByLabel("Factory name").fill("Grace's builder");
    const save = await saveRequest;
    await waitForSaved(page);
    const saveBody = save.postData()!;
    const replayed = await replayServerAction(page, save, saveBody);
    expect(replayed.status).toBe(200);
    const forgedBody = saveBody.replaceAll(graceFactoryId, adaFactory.id);
    expect(forgedBody).toContain(adaFactory.id);
    const forged = await replayServerAction(page, save, forgedBody);
    expect(forged.status).toBe(500);
    expect(forged.text).toContain("digest");

    const graceFactory = await db().factory.findUniqueOrThrow({ where: { id: graceFactoryId } });
    expect(graceFactory.name).toBe("Grace's builder");
    expect(await rowsOf(adaFactory.id)).toEqual(adaRowsBefore);
    const graceCredentials = await db().connectionCredential.count({ where: { connection: { factory: { ownerId: graceId } } } });
    expect(graceCredentials).toBe(0);
    const adaCredentials = await db().connectionCredential.count({ where: { connection: { factoryId: adaFactory.id } } });
    expect(adaCredentials).toBe(1);
});
