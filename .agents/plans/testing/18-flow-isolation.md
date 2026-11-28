# 18: Flow: another person can't get in

**Goal:** Through the real UI and the real chat channel, a second account sees nothing of the first's factory, can't start a sign-in against it, and can't save into it.

**Time:** 15 min. **Depends on:** 11, 16.

## Ground rules

- Browser actions, then DB assertions. No fixed sleeps.
- 4-space indent. No single-line ifs.

## Read first

- `apps/web/app/factories/[factoryId]/page.tsx` (what a non-owner gets: `notFound()` or redirect)
- `apps/web/app/oauth/start/route.ts`
- `agent/lib/chat-access.ts`, `test/e2e.ts`, `test/seed.ts`

## Build

`apps/web/e2e/isolation.spec.ts`.

Seed: Ada (`signUpWithCookie`) owns factory A with a skill `ada-secret-skill`, a tool, and a connection `ada-crm` at `MCP_URL`, `signedIn: true`. Snapshot A's rows (reuse `rowsOf` from `test/actions.ts` if chunk 01 landed; otherwise a small inline query of agents, skills, connections, credentials). Grace signs in in the browser context (`signInAs`).

One test:

1. Grace visits `/factories/<A>`. The page is a not-found (assert the status via `page.goto` response or the not-found text). `page.content()` contains none of: `ada-secret-skill`, `ada-crm`, `MCP_URL`.
2. Grace creates her own factory from `/` named `Grace's`, opens chat, sends `hello`. Reply lists `web_fetch` and `web_search` only; it contains no `ada-crm__`.
3. Grace opens `/oauth/start?factory=<A>&connection=<A's connection id>` directly. The page text contains "account that owns this factory". `context.cookies()` has no `foundry-sign-in-*` cookie.
4. Grace tries a cross-factory save: in her own builder, run `page.evaluate` that imports nothing but calls `fetch` against her page URL with the `next-action` header copied from a real save request (capture one with `page.waitForRequest`), swapping A's id into the body. Expect a non-2xx or an error payload. If reproducing the action encoding is fiddly beyond 5 minutes, skip this step and note it; chunk 01 covers it at the function level.

DB at the end: A's snapshot is unchanged; Grace has no `ConnectionCredential`; A still has exactly one.

## Verify

```sh
cd apps/web && npx playwright test e2e/isolation.spec.ts
```
