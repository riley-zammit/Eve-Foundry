# 03: Tests for the shared syntax and the runtime note

**Goal:** The syntax in `packages/factory` has its own tests, and the agent's note is pinned.

**Time:** 15 min. **Depends on:** 02.

## Ground rules

- Unit tests only here: pure functions, no database.
- 4-space indent, no single-line ifs, one step per statement.
- Don't commit.

## Read first

- `packages/factory/src/references.ts`
- `apps/web/app/factories/[factoryId]/_components/references.test.ts`: its `describe("parseReferences")` block belongs with the package.
- `agent/lib/factory.ts`: `referencesNote` and `factoryInstructions`.
- An existing agent unit test for style, like `agent/lib/long-results.test.ts`.

## Build

1. **Move** the `parseReferences` tests into a new `packages/factory/src/references.test.ts`. Add cases:
   - `referenceText` round-trips what `parseReferences` reads.
   - A reference in backticks or bold still counts: `` `@tool:x` ``, `**@skill:y**`.
   - Trailing punctuation isn't part of the name: `@tool:classify.` reads `classify`.
   - Uppercase doesn't count: `@Tool:x`.
2. **Pin the runtime note.** Export `referencesNote` from `agent/lib/factory.ts` (or move it into `packages/factory/src/references.ts` as `referencesNoteFor(texts: string[])`, whichever is simpler) and test:
   - No references in the instructions or any skill: empty string.
   - A reference in only one skill's content: `REFERENCES_NOTE`.

   If importing `agent/lib/factory.ts` in vitest pulls in eve runtime modules that fail to load, take the second option.

## Verify

`npx vitest run references` and `npx tsc --noEmit` in the root.

## Report

Files changed, test count before and after, and which option you took for the note.
