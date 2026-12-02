# 01: Verify the whole suites

**Goal:** Confirm the references change broke nothing outside its own tests.

**Time:** 15 min, mostly waiting. **Depends on:** nothing.

## Ground rules

- Don't change app code in this chunk. Report failures; don't fix them.
- Don't commit.

## Do

1. From the repo root: `npx tsc --noEmit`. Then `cd apps/web && npx tsc --noEmit`.
2. From the repo root: `npx vitest run`. It needs the test database from `.env.local`; files run one at a time, so it takes a few minutes.
3. `cd apps/web && npx playwright test --reporter=line`.

## For each failure

Decide whether the references change caused it. The changed files are listed in `../references.md` under "Built". Likely suspects:

- A Playwright locator using `getByLabel("Instructions")` or `getByLabel("Content (markdown)")` that now resolves differently. `ReferenceTextarea` renders its own `<label>`, a hint line ("Type @ to name…"), and a listbox while suggesting.
- Anything relying on `EditorModal`'s markup or its Escape handling, which moved into the new `Dialog` in `Inspector.tsx`.
- `agent/lib/factory.ts` now imports `parseReferences` and `REFERENCES_NOTE` from `@foundry/factory`.

To check whether a failure predates the change: `git stash -u`, rerun that one test, then `git stash pop`.

## Report

Each command and its result. For each failure: the test, the error, and whether the references change caused it.
