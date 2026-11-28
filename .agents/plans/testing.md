# Testing plan

Focused on the parts of Foundry where a bug leaks data, loses work, or breaks the product. Not aiming for coverage. Follows `.agents/skills/testing`: real HTTP contracts, real Postgres, mock only third parties.

**To execute:** the work is split into 19 subagent-sized chunks in `testing/`. Start with `testing/README.md` for the dependency graph and the prompt to hand each subagent.

## Where we are

The harness exists and works (`vitest.config.ts`, `test/`):

- `test/global-setup.ts` creates `foundry_test` on the same server and runs `prisma migrate deploy`.
- `test/database.ts` has `resetDatabase()`, which truncates everything but `_prisma_migrations`.
- `test/accounts.ts` drives Better Auth's real HTTP handler: `signUp`, `signUpWithCookie`, `browserHeaders`.
- Files run one at a time because they share a database.

Already covered:

| Area | File |
|---|---|
| Sign-up, sign-in, forged cookie, factory ownership, first-user claim | `packages/factory/src/accounts.test.ts` |
| Who may chat with which factory (`builderSession`, `chatFactory`) | `agent/lib/chat-access.test.ts` |
| Plugin install/uninstall against the DB | `packages/factory/src/installed-plugins.test.ts` |
| MCP client against a local fake server | `packages/factory/src/mcp.test.ts` |
| Browser tools, long results, MCP output parsing, marketplace parsing | `agent/lib/*.test.ts`, `apps/web/.../marketplace.test.ts` |

No CI. No UI tests. No tests for the save actions, the tenant loader, secrets, OAuth sign-in, or the sandbox CLI boundary.

## What matters most

Ranked by blast radius. Each item says why it's on the list.

1. **Server actions reject other people's factories.** Every action in `apps/web/app/factories/actions.ts` and `connect.ts` starts with `requireFactoryOwner`. One missing call lets anyone edit anyone's factory by guessing an id. Nothing tests this today.
2. **`loadFactoryConfig` is tenant-scoped.** `architecture.md` calls this out: a bug here puts factory A's skills, tools, or connections into factory B's agent. Nothing tests this today.
3. **Secrets never leave the database in plaintext.** `getFactory` output, `listMcpTools` results, and CLI tool output must not carry tokens or plugin env values.
4. **OAuth callback can't be forged.** `/oauth/callback` trusts a cookie plus `state`. A hole here stores someone else's token on your connection, or yours on theirs.
5. **Sandbox CLI boundary.** `cliTool` is the one place model-controlled strings turn into shell commands. Allow list and quoting must hold.
6. **The product is usable end to end.** Sign up, build a team, attach things, sign in to a connection, chat with it. The builder autosaves 600ms after each edit and that's the only way work is kept, so every UI flow ends by checking the database holds what the screen showed.

Everything below maps to one of these.

## Phase 1: Ownership on every action

File: `apps/web/app/factories/actions.test.ts`

Server actions are plain async functions once `headers()` resolves. `vi.mock("next/headers")` returns the signed-in person's cookie headers from `test/accounts.ts`, and `vi.mock("next/navigation")` makes `redirect` throw something we can assert on. Those are framework boundaries, not app code. Confirm this works before writing the rest.

One table-driven test, not one per action:

- Seed Ada and Grace. Ada owns factory A.
- For every exported action that takes a `factoryId` (`saveAgent`, `saveSkill`, `saveConnection`, `saveTool`, `saveChannel`, `saveSchedule`, `saveFolders`, `deleteItem`, `addPlugin`, `removePlugin`, `savePluginSecret`, `saveToolGate`, plus `listMcpTools` and `signOutOfConnection` from `connect.ts`):
  - signed in as Grace, calling it with A's id throws "This factory doesn't exist."
  - signed out, it redirects to `/sign-in`
  - afterwards, A's rows are byte-for-byte unchanged
- The list of actions is derived from the module's exports, so a new action that forgets `requireFactoryOwner` fails the test rather than slipping through.

Then the few save behaviours that lose data or cross tenants if wrong:

- `saveAgent` drops skill, tool, and connection ids that belong to another factory, even when the caller owns the factory being saved.
- `saveAgent` with an id from factory B, called as B's owner but targeting A's row id, leaves A's row unchanged. (The upsert fails on the unique key today; pin that it fails rather than succeeds.)
- `deleteItem` on the orchestrator is refused.
- `deleteItem` on a connection removes its credential and `connectionId:*` gates. Deleting a tool removes its gate.
- `saveConnection` with a changed URL deletes the credential, so a token for server X is never sent to server Y.
- `createFactory` sets `ownerId` to the signed-in user and redirects to `/factories/:id`.

## Phase 2: Tenant loader

File: `packages/factory/src/db.test.ts`

- Seed A and B with same-named skills, tools, connections, and gates. `loadFactoryConfig(A)` returns only A's, for every collection. Unknown id returns empty.
- Connections with unsafe URLs (`http:`, localhost, `.local`, IP literal) are dropped. This is the only line between a connection URL and the agent fetching from inside the deployment.
- `signedInAt` is set only when the credential's `serverUrl` matches the connection's current URL.
- `getFactory` serialized to JSON contains no `encrypted`, `accessToken`, `refreshToken`, or plugin secret value. Seed real ones first so the assertion has teeth.
- `loadToolModel` throws for a tool that belongs to another factory.

## Phase 3: Secrets

File: `packages/factory/src/secrets.test.ts`

Pure crypto plus two DB checks. Small, but a regression here is unrecoverable.

- Encrypt then decrypt round-trips. Tampered ciphertext fails. A different context fails, so a token copied to another connection's row is useless.
- A key that isn't 32 bytes gives the setup error, not a silent weak key.
- `storePluginSecret` stores something that isn't the plaintext. `loadPluginEnv` returns only the names asked for, and only for that factory.

## Phase 4: OAuth sign-in routes

File: `apps/web/app/oauth/oauth.test.ts`

The route handlers are `GET(NextRequest) => Response`. Call them directly and assert status, `set-cookie`, and the DB. The fake authorization server follows `packages/factory/src/mcp.test.ts`: a local `node:http` server. `isAllowedMcpUrl` blocks localhost, so either the fake server needs a public-looking hostname mapped in tests, or `startSignIn` needs an injectable fetch. Decide this first; it's the one open design question.

- `GET /oauth/start` as a non-owner returns the error page and sets no cookie.
- `GET /oauth/start` as the owner redirects with PKCE and `state`, and sets an httpOnly cookie scoped to `/oauth/callback`.
- `GET /oauth/callback` with the cookie and a valid code stores an encrypted `ConnectionCredential` and clears the cookie.
- Each of these returns the error page and writes no credential: missing cookie, tampered cookie, wrong `state`, attempt older than 10 minutes (fake `Date` only), `iss` mismatch, server `error` parameter, connection URL changed mid-flow.
- `connectionToken`: expired token is refreshed once even when two calls race (proves the row lock). `invalid_grant` sets `needsReconnect`.
- `signOutOfConnection` deletes the credential row.

Vercel Connect and Google get `vi.mock` for their SDKs. Only one Google test: a grant missing a requested scope is refused.

## Phase 5: Sandbox CLI boundary

File: `agent/lib/plugin-tools.test.ts`

Uses a fake `SandboxSession` that records commands, the same shape as `agent/lib/browser-tools.test.ts`.

- A program outside `cli.programs` is refused before any sandbox call.
- `'; rm -rf /'` arrives as one quoted argument.
- Every value in the plugin's env is replaced in stdout and stderr before the model sees it.
- A missing env var fails before the sandbox starts and names the variable.

## Phase 6: UI user flows

Playwright in `apps/web`, Chromium only, one worker. Each test is a full user journey: it starts from an empty `foundry_test` (reset with `test/database.ts`), does everything a person would do through the browser, and ends by querying the database to confirm what the screen showed is what was stored. Where a flow needs prior state (a second user, a seeded factory), it's seeded with Prisma, never by clicking through earlier flows again.

### Setup

- `apps/web/playwright.config.ts` with `webServer: next build && next start -p 3200`, `DATABASE_URL` pointing at `foundry_test`, `FOUNDRY_E2E=1`.
- `apps/web/instrumentation.ts` starts MSW when `FOUNDRY_E2E=1`, so server-side fetches don't reach the network: a fixed model list in place of AI Gateway, ClawHub failing (so the picker shows Foundry's and Connect's services and the error notice), and the fake OAuth server from Phase 4.
- `agent/lib/factory.ts` `factoryModel()` returns eve's `mockModel` when `FOUNDRY_E2E=1`. The mock replies with the names of the tools it was given and, when asked to, calls one. Next hosts the agent under `/eve/v1/*`, so the chat panel talks to the real channel, real auth, and real dynamic files; only the model is fake. This is also the strongest tenant-isolation check we have, because the reply lists exactly the tools the factory's agent was built with.
- `test/e2e.ts` helpers: `signInAs(context, email)` sets the cookie from `test/accounts.ts`; `seedFactory(ownerId, {...})`; `waitForSaved(page)` waits for the header to read "Saved". No fixed sleeps.
- Add `aria-label`s to icon-only controls as needed (chip ×, section + buttons). No test ids.
- Spike `dragTo` against the HTML5 drag-and-drop before writing the attach flows. The library rows and agent cards pass items through `dataTransfer`, which Chromium supports.

### Flow 1: First visit to first chat (`first-run.spec.ts`)

The whole happy path a new person walks, as one test.

1. Visit `/`. Land on `/sign-in?next=/`.
2. Click through to sign up. Enter name, email, password. Land on `/`, with the email in the header and "No factories yet."
3. Type "Support Desk", press Create. Land on `/factories/:id`. The header and the orchestrator card read "Support Desk", and the card shows `web_search` and `web_fetch` chips.
4. Click Chat on the orchestrator card. Send "hello". A reply appears from the mock model naming `web_search` and `web_fetch`.
5. Go back to `/`. The factory is in the list. Sign out. Land on `/sign-in`. Visit `/factories/:id` again and get sent to sign in.

DB: one `User` with a hashed password, one `Factory` with `ownerId` set, one `Agent` at slot 0 with the default model, two `Tool` rows attached by `AgentTool`, one web `Channel`.

### Flow 2: Build a team (`build-team.spec.ts`)

Seeded: a signed-in owner with a fresh factory.

1. Rename the orchestrator and edit its instructions. Header goes Saving… → Saved.
2. Add a skill from the library. Give it a name, a "when to load" line, and markdown content. Drag it onto the orchestrator right away, before the save lands. The chip appears and the skill's "Used by" lists the orchestrator.
3. Add a subagent. Name it, set "When to delegate", pick a different model from the model picker. Drag the same skill onto it. Add subagents until the button reads 3/3 and is disabled.
4. Open the tool picker, add `generate_image` twice. The second is named `generate_image_2`. Drag the first onto subagent 1. In its inspector set "Before it runs" to "Every call" and "After it returns" to "Every result".
5. Reload. Every name, instruction, model, chip, and gate setting is still on screen.
6. Delete the skill from the library. Both chips vanish without a reload and are still gone after one.
7. Delete subagent 3. The lane closes up and the add button reads 2/3.

DB: `Factory.name` matches the orchestrator rename; `Agent` rows at slots 0–2 with the chosen models; the `Skill` row and both `AgentSkill` rows are gone; two `Tool` rows, one `AgentTool`, one `ToolGate` with `run = always`, `result = always`.

### Flow 3: Connect a service and use it (`connection.spec.ts`)

Seeded: a signed-in owner with a factory. The fake OAuth server from Phase 4 is up via MSW.

1. Open the connector picker, add an MCP connection at the fake server's URL. Name it.
2. Click Sign in. The popup goes through `/oauth/start`, a `context.route`-stubbed consent page that redirects straight to `/oauth/callback` with a code, and closes.
3. The inspector shows the connection signed in without a reload (the `foundry:sign-in` BroadcastChannel message arrived). "Connection tools" in the library lists the fake server's tools.
4. Drag one connection tool onto the orchestrator. Open chat, send a message. The mock model's reply names `<connection>__<tool>`.
5. Change the connection's URL. The sign-in status clears.
6. Sign out of the connection (reset the URL first). Status clears.

DB: after step 3, one `ConnectionCredential` whose stored tokens are not the plaintext the fake server issued; after step 5, zero credential rows; `AgentConnection` row with the allow list holding the one tool.

### Flow 4: Approvals in chat (`approvals.spec.ts`)

Seeded: a factory whose orchestrator has `generate_image` with `run = always`. The mock model calls it on the first message.

1. Open chat, send a message. An "Approve this call" card appears with the tool name and input.
2. Deny it. The reply says the call was refused; nothing else ran.
3. Send again, approve. The mock tool result comes back in the reply.
4. In the inspector, set "Before it runs" to Off. Wait for Saved. Send again. No approval card this time, which proves edits apply from the next message without a redeploy.

DB: `ToolGate` row deleted after step 4 (`never`/`never` deletes the row).

### Flow 5: Another person can't get in (`isolation.spec.ts`)

Seeded: Ada owns a factory with a skill, a tool, and a signed-in connection. Grace is a separate account.

1. Signed in as Grace, visit Ada's factory URL. Not found. The page source contains none of Ada's skill names, tool names, or connection URL.
2. Grace creates her own factory and opens chat. The mock reply names only her tools.
3. Grace opens the OAuth start URL with Ada's factory and connection ids. The popup page shows the "account that owns this factory" error and sets no cookie.
4. Grace's page calls `saveAgent` with Ada's factory id (drive it with `page.evaluate` fetching the action, or by editing the URL param before an edit). The header shows "Save failed".

DB: Ada's rows are byte-for-byte unchanged from the seed. Grace has no `ConnectionCredential`.

### Flow 6: Failure is visible (`save-failed.spec.ts`)

1. Open a factory. `page.route` aborts the next request carrying the `next-action` header.
2. Rename the orchestrator.
3. Header reads "Save failed. Reload to see what was kept." Reload. The old name is back.

DB: `Agent.name` unchanged.

### Not covered on purpose

- Plugin install and plugin secrets, until a plugin in the catalog declares env vars.
- Schedules and non-web channels; they're marked coming soon.
- Export JSON beyond "the download happens".
- Layout, styling, React Flow sizing, the resize handle.
- Real model replies. The mock proves the wiring; model quality isn't a UI concern.

## Phase 7: CI

`.github/workflows/test.yml`: `postgres:17` service, `npm ci`, `vitest run`, then `playwright test`. The `test/` harness already derives the test URL from `DATABASE_URL_UNPOOLED`, so CI only sets that.

## Not doing

- Unit tests for slug helpers, cron helpers, canvas layout. Cheap to write, but a bug there is visible and recoverable.
- Discovery edge cases (metadata fallbacks, client-metadata vs dynamic registration). Covered by hand against real servers; low churn.
- Separate eve evals through a mock model. The UI flows already chat through the real channel with `mockModel`, and `chat-access.test.ts` pins who can chat with what.
- Multiple databases per worker. Serial files are fast enough at this size.

## Order

1. Phase 1 (ownership). Biggest hole, smallest effort once the `next/headers` mock works.
2. Phase 2 (loader).
3. Phase 3 (secrets). An afternoon.
4. Phase 5 (CLI boundary). No DB, no network, fast.
5. Phase 4 (OAuth). Needs the fake-server decision.
6. Phase 6 (UI), flows 1, 2, and 6 first since they need no OAuth. Flows 3–5 reuse Phase 4's fake server.
7. Phase 7 (CI), as soon as Phase 1 lands so it runs from then on.

## Open questions

1. Phase 1 mocks `next/headers` and `next/navigation` to call server actions directly. Fine, or do you want them driven over HTTP through a running Next server?
2. Phase 4 fake OAuth server: map a fake hostname, or add an injectable fetch to `startSignIn`?
3. Phase 6 adds two `FOUNDRY_E2E` hooks in app code: `apps/web/instrumentation.ts` starts MSW, and `factoryModel()` swaps in `mockModel`. OK?
4. Phase 1 will pin that saving another factory's row id fails with a raw unique-key error. Fix it to a clear error while we're there, or just pin it?
