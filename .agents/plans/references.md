# References in skills and instructions

Let a skill's content and an agent's instructions name library items as `@skill:<name>`, `@plugin:<name>`, `@tool:<name>`, or `@connection:<name>`. When an agent that will read the text doesn't have a named item, tell the person and offer to add it. Adding may change several agents, and the UI says so.

Only items in the left-hand library can be named: skills, plugins (built-in and catalog), library tools, and connections. A plugin's own tools and skills, a connection's single tools, and `run_code` can't.

## Where we are

The feature is built and verified, and chunks 01–03 are done. 04–06 are optional follow-ups that need the user's OK.

### Built

| File | What it does |
|---|---|
| `packages/factory/src/references.ts` (new) | The syntax: `parseReferences`, `referenceText`, `REFERENCE_KINDS`, and `REFERENCES_NOTE`, the note the model reads. Exported from `src/index.ts`. |
| `apps/web/app/factories/[factoryId]/_components/references.ts` (new) | Builder logic: `referenceOptions` (what the library offers; a catalog plugin goes by `toSlug(title)`), `unknownReferences`, `missingReferences` (per agent, what it lacks), `withReferences` (attaches them; a connection gets all its tools), and `queryAt` / `matchingOptions` for suggestions. |
| `_components/ReferenceTextarea.tsx` (new) | A labeled textarea. Typing `@` opens a menu at the caret (arrow keys, Enter or Tab, Escape, mouse). Flags names the library doesn't have. Only the textarea sits inside its `<label>`, so the menu and notes stay out of its accessible name. |
| `_components/Inspector.tsx` | Instructions and skill content use `ReferenceTextarea`. Skill Save checks the agents using the skill and, when any lack something, shows `AddReferencesDialog`: each agent with what it gets, the Browser warning when it's included, and "Back to editing", "Save without adding", "Add to N agents and save". Instructions autosave, so the agent form shows a notice under the field with "Add to <agent>". `EditorModal` now renders through a new `Dialog` shell, which the new dialog shares. |
| `_components/FactoryBuilder.tsx` | `attachReferences` applies `withReferences` to each agent and saves it. Passed to the Inspector as `onAttachReferences`. |
| `agent/lib/factory.ts` | `factoryInstructions` appends `referencesNoteFor(...)`: `REFERENCES_NOTE` when the agent's instructions or skills hold a reference. Agents otherwise read references as written. |
| `architecture.md` | New "References" section under Implementation. |

### Tests

- `packages/factory/src/references.test.ts` (new, 8 unit tests): parsing, round-trip, backticks and bold, punctuation, case, and the runtime note.
- `_components/references.test.ts` (new, 6 unit tests): options, unknown names, per-agent missing items, attaching, suggestions.
- `apps/web/e2e/references.spec.ts` (new, 3 flows): skill save asks and adds to 2 agents; back to editing, then save without adding; instructions notice adds a connection and flags an unknown name. Passes.
- Also re-run and passing after the change: `build-team.spec.ts`, `connection.spec.ts`. One run of the whole e2e suite passed except `build-team`, which broke on an accessible-name clash and was fixed.
- `npx tsc --noEmit` passes in the root and in `apps/web`.

### Verified

- The whole vitest suite (21 files, 208 tests) and the whole e2e suite (20 specs) pass.
- ESLint can't run: typescript-eslint doesn't support TS 7. That predates this change.

## Decisions made

- **Typed syntax** (`@tool:x`, not `@x`): names can clash across kinds, like the `browser` plugin and its `browser` skill.
- **Agents read references as written.** A short note explains the syntax only when it's used, so other factories pay no tokens.
- **One level deep.** Adding a skill doesn't add what that skill names.
- **Skills ask on Save; instructions ask under the field**, because instructions autosave and have no Save moment.
- **Only skill content and instructions.** Not a skill's "When to load", or a subagent's "When to delegate".

## Chunks

See `references/README.md`.
