# 01: Server-action harness and the ownership table

**Goal:** Every server action that takes a `factoryId` refuses non-owners and signed-out callers. One table-driven test derived from the modules' exports, so a new action that forgets the check fails the test.

**Time:** 15–20 min. **Depends on:** nothing. **Unblocks:** 02, 19.

## Ground rules

- Integration-first per `.agents/skills/testing/SKILL.md`: real database, real action functions, mock only `next/headers` and `next/navigation`.
- Match `packages/factory/src/accounts.test.ts`: `beforeEach(resetDatabase)`, arrange with `getDb()`, act through the real function, assert on the database.
- 4-space indent. No single-line ifs. One step per statement. Name unpacked values.
- Run only your file. If the spike fails, stop and report.

## Read first

- `apps/web/app/account.ts` (`requireUser`, `requireFactoryOwner`)
- `apps/web/app/factories/actions.ts` (skim the exports and the first line of each)
- `apps/web/app/factories/connect.ts`
- `test/accounts.ts` (`signUpWithCookie`, `browserHeaders`)
- `test/database.ts`
- `vitest.config.ts` (note `include` already covers `apps/**/*.test.ts`)

## Spike (do this first, 5 min)

Confirm Vitest can import `apps/web/app/factories/actions.ts` with:

```ts
vi.mock("next/headers", () => ({ headers: async () => currentHeaders }));
vi.mock("next/navigation", () => ({
    redirect: (path: string) => { throw new RedirectError(path); },
}));
```

where `currentHeaders` is a module-level `let` the test sets. The file has `"use server"` and imports `next/cache` or similar; if any import fails under Vitest, mock that module too and note it. If `actions.ts` can't be imported at all, stop and report what broke.

## Build

### `test/actions.ts`

Helpers the action tests share:

- `actAs(cookie: string | null)`: sets the headers the mocked `next/headers` returns. `null` means signed out.
- `RedirectError` with a `path` field, thrown by the mocked `redirect`.
- `rowsOf(factoryId)`: returns every row that references the factory (agents, skills, tools, connections, channels, schedules, gates, agentSkills/agentTools/agentConnections, credentials, plugin secrets) as one plain object, sorted deterministically. Used to assert "nothing changed" with `toEqual`.

The `vi.mock` calls must live in the test file (Vitest hoists them per file), so export a `mockNext()` helper that the test file calls, or document the two `vi.mock` lines to paste at the top of each action test file. Pick whichever works with hoisting; the second is fine.

### `apps/web/app/factories/actions.test.ts`

- Seed: `signUpWithCookie("ada@example.com")`, `signUpWithCookie("grace@example.com")`. Ada creates factory A with `getDb().factory.create` (orchestrator at slot 0, one skill, one tool, one connection, one channel, one gate). Snapshot `rowsOf(A)`.
- Build the action table from `import * as actions from "./actions"` and `import * as connect from "./connect"`: every exported function except `createFactory`. For each, a minimal valid argument list with A's id first (e.g. `saveSkill(A, { id: "x", name: "n", description: "", content: "" })`). Fail the test if an export appears that the table doesn't cover, so new actions must be added here.
- `describe.each(table)`:
  - as Grace: rejects with an error whose message is "This factory doesn't exist."
  - signed out: throws `RedirectError` with path `/sign-in`
  - after both: `rowsOf(A)` equals the snapshot
- `createFactory`: as Ada, with `FormData` name "Support Desk", throws `RedirectError` to `/factories/<id>`, and the new factory's `ownerId` is Ada's. Signed out, redirects to `/sign-in` and creates nothing.

## Verify

```sh
npx vitest run apps/web/app/factories/actions.test.ts
```

## Don't

- Don't test what each action saves. That's chunk 02.
- Don't change `actions.ts`. If an action lacks `requireFactoryOwner`, let the test fail and report it.
