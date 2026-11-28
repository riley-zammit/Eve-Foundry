# 12: Flow: first visit to first chat

**Goal:** The happy path a new person walks, as one test: sign up, create a factory, chat with it, come back, sign out.

**Time:** 15 min. **Depends on:** 11.

## Ground rules

- Act through the browser only (no seeding; this is the from-scratch flow). End with database assertions.
- No fixed sleeps. Roles and visible text. Add `aria-label`s if needed; no test ids.
- 4-space indent. No single-line ifs.

## Read first

- `apps/web/e2e/signed-out.spec.ts` and `apps/web/e2e/chat.spec.ts` for helpers and the exact labels already discovered
- `apps/web/app/page.tsx`, `apps/web/app/factories/[factoryId]/_components/AgentCard.tsx`, `FactoryChat.tsx`

## Build

`apps/web/e2e/first-run.spec.ts`, one test:

1. Visit `/`. Redirected to sign-in. Go to sign up, fill the form, submit. Land on `/`.
2. Type `Support Desk` in "New factory name", click Create. URL matches `/factories/[a-z0-9]+`. Capture the id.
3. The page header and the orchestrator card both read "Support Desk". The card shows chips `web_search` and `web_fetch`.
4. Click "Chat" on the card. Send `hello`. Reply contains `web_fetch` and `web_search`.
5. Navigate to `/`. "Support Desk" is listed and links to the same id.
6. Click "Sign out". Land on `/sign-in`. Visit `/factories/<id>`: redirected to `/sign-in?next=/factories/<id>`.

DB at the end:

- one `User`; `Factory.ownerId` is that user; `Factory.name === "Support Desk"`
- one `Agent` with `slot === 0`, `name === "Support Desk"`, `model === DEFAULT_MODEL`
- two `Tool` rows (`web_search`, `web_fetch`), each with an `AgentTool` to the orchestrator
- one `Channel` with `kind === "web"`
- zero `UserSession` rows after sign-out

## Verify

```sh
cd apps/web && npx playwright test e2e/first-run.spec.ts
```
