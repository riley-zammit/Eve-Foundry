# 10: Playwright setup and a signed-out smoke test

**Goal:** `npx playwright test` in `apps/web` boots the real app against `foundry_test`, and one spec proves the auth redirect and sign-in form work end to end.

**Time:** 20 min. **Depends on:** 03 (`test/seed.ts`). **Unblocks:** 11–18.

## Ground rules

- UI tests act through the browser and finish by querying the database, like the integration tests. No fixed sleeps; wait on visible text or URL.
- Locators by role and visible text. If a control has no accessible name, add an `aria-label` to the component; no test ids.
- 4-space indent. No single-line ifs.

## Read first

- `apps/web/proxy.ts`, `apps/web/app/(account)/AccountForm.tsx`, `apps/web/app/(account)/sign-in/page.tsx`, `apps/web/app/page.tsx`
- `test/database.ts`, `test/accounts.ts`, `test/seed.ts`
- `README.md` → "Getting started" for env

## Build

1. `npm i -D @playwright/test` in `apps/web`, then `npx playwright install chromium`.

2. `apps/web/playwright.config.ts`:
   - `testDir: "./e2e"`, Chromium only, `workers: 1`, `retries: 0`, `use.baseURL: "http://localhost:3200"`.
   - `webServer`: `command: "npx next build && npx next start -p 3200"`, `port: 3200`, `reuseExistingServer: !process.env.CI`, `timeout: 180_000`, `env`: `DATABASE_URL` and `DATABASE_URL_UNPOOLED` set to `testDatabaseUrl()` from `test/database.ts`, `FOUNDRY_E2E: "1"`, `BETTER_AUTH_SECRET: "e2e-secret"`, and pass through `FOUNDRY_SECRETS_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` from `.env.local` (load it with `process.loadEnvFile` the way `database.ts` does).
   - `globalSetup` that runs the same create-and-migrate as `test/global-setup.ts` (import and call its `setup`).
   - Add `apps/web/e2e/**` to `vitest.config.ts` `exclude`.

3. `test/e2e.ts` helpers (root `test/`, imported by specs with a relative path):
   - `resetDatabase` re-export.
   - `signInAs(context, email)`: calls `signUpWithCookie(email)` from `test/accounts.ts` **with `ORIGIN` overridable** to `http://localhost:3200` (add an optional param or env to `test/accounts.ts`; Better Auth checks `host`/`origin`). Parses the returned cookie string into `context.addCookies([...])` for `localhost`. Returns `{ userId }`.
   - `waitForSaved(page)`: `await expect(page.getByText("Saved", { exact: true })).toBeVisible()` after first seeing "Saving…" (check `FactoryBuilder.tsx` ~line 818 for the exact strings and whether the status element has a role; add `role="status"` to it if it helps).
   - `db()`: returns `getDb()` for assertions.

4. `apps/web/e2e/signed-out.spec.ts`:
   - `beforeEach(resetDatabase)`.
   - Visit `/`. URL becomes `/sign-in?next=%2F` (or `/sign-in?next=/`; assert on the `next` param value).
   - Click the link to sign up. Fill name, email, password. Submit. URL becomes `/`. Header shows the email. "No factories yet." is visible.
   - DB: one `User`, one `UserSession`, `Account.password` does not contain the password.
   - Click "Sign out". URL becomes `/sign-in`. Visit `/` again: redirected to sign in.

5. Add `"test:e2e": "npm --workspace web exec playwright test"` to the root `package.json`.

## Verify

```sh
cd apps/web && npx playwright test e2e/signed-out.spec.ts
```

## Report

- Whether `next build` succeeds with `FOUNDRY_E2E=1` and no `AI_GATEWAY_API_KEY`/OIDC token. If the build or the home page needs network, note exactly which call; chunk 11 mocks it.
- The exact form labels and the "Saved" element you used, so later chunks reuse them.
