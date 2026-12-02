# 04: Ask when a skill is dragged onto an agent that lacks what it names

**Confirm with the user before starting.** Today the check only runs when a skill is saved. Dragging a skill that names `@tool:classify` onto an agent without `classify` attaches it silently.

**Goal:** Dropping a skill onto an agent that lacks something it names asks first, with the same dialog the skill editor uses.

**Time:** 20 min. **Depends on:** 02.

## Ground rules

- Reuse what exists: `missingReferences`, `withReferences`, `AddReferencesDialog`, `MissingList`. Don't fork them.
- 4-space indent, no single-line ifs, one step per statement.
- Add a Playwright flow in `apps/web/e2e/references.spec.ts`, with DB assertions.
- Don't commit.

## Read first

- `FactoryBuilder.tsx`: `attach()`, and how the Browser plugin's warning uses `window.confirm` before attaching.
- `Inspector.tsx`: `AddReferencesDialog` and `SkillEditor`.
- `_components/references.ts`.
- `test/e2e.ts`: `dragItemToAgent`.

## Build

1. In `attach()`, when `item.collection === "skills"`, run `missingReferences(skill.content, [agent], referenceOptions(factory))`.
2. When something's missing, hold the drop in state (`pendingDrop: { agent, skillId, missing }`) and render the dialog from `FactoryBuilder`. Its buttons:
   - "Add to <agent> and attach": attach the skill and the missing items in one agent save (`withReferences` on the agent with the skill added).
   - "Attach without adding": attach the skill only.
   - "Cancel": attach nothing.
3. `AddReferencesDialog`'s copy and buttons are written for saving a skill. Generalize them with props (title, body, button labels) instead of copying the component. Export it from `Inspector.tsx`, or move it with `MissingList` and `Dialog` into a small `_components/ReferenceDialog.tsx` if that reads better.

## Verify

- New flow: seed `triage` with content `Use @tool:classify.` and a library tool `classify`, attached to nothing. Drag `triage` onto the orchestrator. The dialog lists "Orchestrator gets classify (tool)". Add. `waitForSaved`. DB: the orchestrator has both the skill and the tool.
- `cd apps/web && npx playwright test e2e/references.spec.ts e2e/build-team.spec.ts --reporter=line`.
- `npx tsc --noEmit` in `apps/web`.

## Report

Files changed, and the dialog copy you chose for the drag case.
