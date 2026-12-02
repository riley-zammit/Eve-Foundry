# 05: Keep references working when an item is renamed

**Confirm with the user before starting.** Today, renaming `classify` to `sort` leaves `@tool:classify` in instructions and skills. The editor then flags it as "Not in the library".

**Goal:** Renaming a skill, library tool, or connection rewrites `@<kind>:<old>` to `@<kind>:<new>` in every agent's instructions and every skill's content in the factory.

**Time:** 20 min. **Depends on:** 02.

## Ground rules

- A pure function plus its unit tests, then the builder wiring, then one Playwright flow with DB assertions.
- 4-space indent, no single-line ifs, one step per statement.
- Don't commit.

## Read first

- `packages/factory/src/references.ts`: `REFERENCE_PATTERN` and `parseReferences`.
- `FactoryBuilder.tsx`: `edit()` and how saves queue, in order, per entity.
- `Inspector.tsx`: where skills, tools, and connections are renamed (`SkillEditor`, the tool settings form, `ConnectionEditor`).

## Build

1. `renameReference(text, kind, oldName, newName)` in `packages/factory/src/references.ts`. It reuses the same pattern, so `@tool:classify_2` and `ada@tool:classify` stay as they are. Unit tests next to it.
2. In `FactoryBuilder.tsx`, wrap `edit` for `skills`, `tools`, and `connections`: when the name changed, call `edit` on each agent and skill whose text changes. Only those, so unrelated entities don't save.
3. Plugins can't be renamed: built-in ids are fixed, and a catalog plugin's title only changes when it's added again. Leave them out, and say so in a comment.

## Verify

- Unit: `npx vitest run references`.
- E2E: seed instructions `Use @tool:classify.` and a tool `classify`. Rename the tool to `sort` in the inspector. `waitForSaved`. DB: the instructions read `Use @tool:sort.`
- `npx tsc --noEmit` in the root and in `apps/web`.

## Report

Files changed, and whether renaming in the middle of a debounced instructions edit loses any typing. Test it by hand if the spec can't.
