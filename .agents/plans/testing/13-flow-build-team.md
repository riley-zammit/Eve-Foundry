# 13: Flow: build a team (agents and skills)

**Goal:** Renames, instructions, a new skill, drag-attach, subagents up to the cap, delete. Everything survives a reload and matches the database.

**Time:** 20 min. Includes the `dragTo` spike. **Depends on:** 11.

## Ground rules

- Browser actions, then DB assertions. No fixed sleeps; use `waitForSaved`.
- Roles and visible text. Add `aria-label`s where needed (chip ×, section + buttons). No test ids.
- 4-space indent. No single-line ifs.

## Read first

- `apps/web/app/factories/[factoryId]/_components/FactoryBuilder.tsx` (save status ~line 818, `addSubagent` ~line 361, drag handlers)
- `Library.tsx` (section titles "Skills", add buttons, subagent counter), `Inspector.tsx` (fields "Factory name", "Name", "When to delegate", "Instructions", "Delete subagent", "Delete skill", skill editor), `AgentCard.tsx`, `ItemChip.tsx`
- `test/e2e.ts`

## Spike first (5 min)

Seed a factory with one skill. Open it. `await page.getByText("triage").dragTo(orchestratorCard)`. If the chip doesn't appear, try `page.dragAndDrop(...)` and then a manual `dispatchEvent` sequence (`dragstart` → `dragover` → `drop`) with a `DataTransfer` built in `page.evaluate`. Read how the library row sets `dataTransfer` and what the card reads. Whatever works, wrap it as `dragItemToAgent(page, itemName, agentName)` in `test/e2e.ts`. If nothing works in 10 minutes, stop and report.

## Build

`apps/web/e2e/build-team.spec.ts`. `beforeEach`: reset, `signInAs`, `seedFactory({ name: "Support Desk" })`, open it.

Test 1: **rename and instructions persist**

- Click the orchestrator card. In the inspector set "Factory name" to `Helpdesk` and "Instructions" to `Always be kind.` `waitForSaved`.
- Reload. Header reads `Helpdesk`; the inspector shows both values.
- DB: `Factory.name === "Helpdesk"`, orchestrator `Agent.name === "Helpdesk"`, `instructions === "Always be kind."`

Test 2: **new skill, attached immediately**

- Click the Skills section's add button. Set Name `triage`, "When to load" `Tickets`, Content `# Triage`. Do **not** wait for Saved.
- Drag `triage` onto the orchestrator card. Chip `triage` appears. `waitForSaved`.
- Click the skill in the library: "Used by" lists the orchestrator (or whatever the inspector shows; read `Inspector.tsx`).
- Reload. Chip still there.
- DB: one `Skill` named `triage` with that content; one `AgentSkill` to the orchestrator.

Test 3: **subagents stop at three; deleting a skill detaches everywhere**

- Click add subagent three times. Each new card appears in the right-hand lane; the button reads `3/3` and is disabled.
- Name subagent 1 `Researcher`, set "When to delegate" to `Research questions.` `waitForSaved`.
- Drag `triage` (seed it in this test's `seedFactory`) onto the orchestrator and onto `Researcher`.
- Delete `triage` from the library ("Delete skill"). Both chips disappear without a reload. Reload: still gone.
- Click subagent 3's card, "Delete subagent". Button reads `2/3`.
- DB: `Agent` slots `{0, 1, 2}`; slot 1 named `Researcher`; zero `Skill` rows; zero `AgentSkill` rows.

## Verify

```sh
cd apps/web && npx playwright test e2e/build-team.spec.ts
```

## Report

- The drag approach that worked and the helper's signature.
- Any `aria-label`s you added and to which components.
