# 17: Flow: approvals in chat

**Goal:** A gated tool asks before it runs, deny stops it, approve runs it, and turning the gate off applies from the next message without a redeploy.

**Time:** 15 min. **Depends on:** 11, 16 (a signed-in connection seeded in DB gives a tool that runs offline against the MSW fake MCP).

## Ground rules

- Browser actions, then DB assertions. No fixed sleeps.
- 4-space indent. No single-line ifs.

## Read first

- `apps/web/app/factories/[factoryId]/_components/FactoryChat.tsx` ~line 183 ("Approve this call") and the approve/deny controls
- `agent/lib/gates.ts` (`runPolicy`), `agent/lib/factory.ts` `factoryTools` (how a gate wraps a connection tool)
- `agent/lib/e2e-model.ts` (from chunk 11): the `call <tool> <json>` syntax
- `test/seed.ts`, `test/oauth-server.ts`

## Build

`apps/web/e2e/approvals.spec.ts`. `beforeEach`: reset, `signInAs`, `seedFactory` with a connection `crm` at `MCP_URL`, `signedIn: true`, attached to the orchestrator with `search_contacts` allowed, and a gate `{ toolKey: "<connectionId>:search_contacts", run: "always", result: "never" }` (read `loadToolGates` for the exact key format for connection tools). Open the factory, open chat.

One test, in sequence:

1. Send `call crm__search_contacts {"query":"ada"}`. An approval card appears with "Approve this call" and the tool name.
2. Click Deny. The reply says the call was refused (read the mock model's `Result:` or eve's denial text). `hits.mcp` on the fake server isn't observable from the test process, so assert on the reply text only.
3. Send the same message. Click Approve. Reply contains `Result:` and `ada`.
4. Click the `crm` connection tool in the library. Set "Before it runs" to "Off". `waitForSaved`.
5. Send the same message. No approval card; the reply contains `Result:` directly.

DB: zero `ToolGate` rows after step 4. If eve persists approvals, note the table and assert one approved and one denied record exist; otherwise skip.

## Verify

```sh
cd apps/web && npx playwright test e2e/approvals.spec.ts
```

## Don't

- Don't test "Once per chat" or "A model decides"; the policy mapping is pure logic and the dialog is the same.
