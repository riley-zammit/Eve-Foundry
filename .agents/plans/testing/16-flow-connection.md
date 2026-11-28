# 16: Flow: connect a service and use it in chat

**Goal:** Add an MCP connection, sign in through the popup, see its tools, attach one, and have the agent receive it. Then change the URL and sign out, and confirm the credential is gone.

**Time:** 20 min. **Depends on:** 11 (MSW fake server runs inside the app), 13 (`dragItemToAgent`).

## Ground rules

- Browser actions, then DB assertions. No fixed sleeps.
- Mock only the fake server's consent page in the browser with `context.route`; everything else is real.
- 4-space indent. No single-line ifs.

## Read first

- `apps/web/app/factories/[factoryId]/_components/ConnectorCatalog.tsx` (`aria-label="Add a connection"`, search box), `Inspector.tsx` ~lines 800–940 (connection fields, "URL", "Sign-in", sign in/out buttons), `Library.tsx` "Connection tools" section
- `apps/web/app/oauth/sign-in.ts` (what the popup posts over `BroadcastChannel`)
- `test/oauth-server.ts`: `MCP_URL`, `ISSUER`, the authorization endpoint path

## Build

`apps/web/e2e/connection.spec.ts`. `beforeEach`: reset, `signInAs`, `seedFactory({ name: "Support Desk" })`, open.

Consent stub, before the test clicks Sign in:

```ts
await context.route(`${ISSUER}/authorize*`, async (route) => {
    const url = new URL(route.request().url());
    const redirect = new URL(url.searchParams.get("redirect_uri")!);
    redirect.searchParams.set("code", "abc");
    redirect.searchParams.set("state", url.searchParams.get("state")!);
    redirect.searchParams.set("iss", ISSUER);
    await route.fulfill({ status: 302, headers: { location: redirect.toString() } });
});
```

(Use the real authorize path from `test/oauth-server.ts`.)

Test 1: **sign in, list tools, attach, chat**

- Click "Add a connection". Pick the generic MCP option (read the catalog for how a custom URL is entered; ClawHub is mocked to fail, so the built-in list shows). Set Name `crm`, URL `MCP_URL`. `waitForSaved`.
- `const popup = context.waitForEvent("page")`; click "Sign in". Await the popup; it should close on its own (`popup.waitForEvent("close")`).
- The inspector shows the connection as signed in **without a reload**. "Connection tools" lists `search_contacts`.
- Drag `search_contacts` onto the orchestrator. Chip appears. `waitForSaved`.
- Open chat, send `hello`. Reply contains `crm__search_contacts`.
- Send `call crm__search_contacts {"query":"ada"}` (the mock model's call syntax from chunk 11). Reply contains `Result:` and the fake server's echoed input.
- DB: one `ConnectionCredential` with `serverUrl === MCP_URL`; its stored tokens don't contain `at-1`; one `AgentConnection` whose allowed tools contain `search_contacts`.

Test 2: **URL change and sign-out clear the credential**

- Seed the connection `signedIn: true` at `MCP_URL`.
- Open it, click edit, change the URL to `https://other.example.test/mcp`. `waitForSaved`. The sign-in status shows signed out. DB: zero credential rows.
- Set the URL back, sign in again via the popup, then click "Sign out". Status clears. DB: zero credential rows.

## Verify

```sh
cd apps/web && npx playwright test e2e/connection.spec.ts
```

## Report

- If the popup doesn't close or the inspector doesn't update, say whether the `BroadcastChannel` message was posted (check `popup` console) so we know which side broke.
