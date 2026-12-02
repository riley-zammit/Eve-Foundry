# 02: Review the change against the project conventions

**Goal:** The new code reads like the rest of the repo, and nothing is left over.

**Time:** 15 min. **Depends on:** 01.

## Ground rules

- Read `AGENTS.md` (root) first. Its "Coding conventions" section is the checklist.
- Small, behaviour-preserving edits only. Anything bigger: report it instead.
- Leave formatting the user changed by hand alone.
- Don't commit.

## Read

`git diff` plus the new files:

- `packages/factory/src/references.ts`
- `apps/web/app/factories/[factoryId]/_components/references.ts`
- `apps/web/app/factories/[factoryId]/_components/ReferenceTextarea.tsx`
- `apps/web/app/factories/[factoryId]/_components/references.test.ts`
- `apps/web/e2e/references.spec.ts`

## Check

- No single-line ifs. One step per statement: no chained `.map().filter()`. Unpacked values are named.
- Multi-property object literals go one property per line. Short declarations stay on one line.
- Types only at boundaries. Remove any type written just to feed a helper.
- Comments explain why, in the repo's plain style. No stale comment, for example one still saying the skill content is a plain `<textarea>`.
- `Field` in `Inspector.tsx` is still used. `ReferenceTextarea` repeats its label markup on purpose, so only the textarea sits inside the `<label>`.
- `ReferenceTextarea.tsx` reads no refs during render (it measures the caret in event handlers).
- Nothing unused remains, such as an import left over from the `EditorModal` → `Dialog` split.

## Verify

`npx tsc --noEmit` in the root and in `apps/web`, `npx vitest run references`, and `cd apps/web && npx playwright test e2e/references.spec.ts e2e/build-team.spec.ts --reporter=line`.

## Report

Files changed with a one-liner each, and anything you chose not to change.
