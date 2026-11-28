# 14: Flow: tools, duplicates, and approval gates

**Goal:** Adding tools from the picker, renaming on collision, setting gates, duplicating with settings, and all of it surviving a reload and matching the database.

**Time:** 15 min. **Depends on:** 13 (`dragItemToAgent` helper).

## Ground rules

- Browser actions, then DB assertions. No fixed sleeps; use `waitForSaved`.
- Roles and visible text. `aria-label`s if needed; no test ids.
- 4-space indent. No single-line ifs.

## Read first

- `apps/web/app/factories/[factoryId]/_components/ToolCatalog.tsx` (`aria-label="Add a tool"`)
- `Inspector.tsx` ~lines 232–352: `RUN_OPTIONS`, `RESULT_OPTIONS`, "Before it runs", "What the model checks", "After it returns", "Duplicate", "Delete tool"
- `packages/factory/src/prebuilt-tools.ts` for template names
- `test/e2e.ts`

## Build

`apps/web/e2e/tools-gates.spec.ts`. `beforeEach`: reset, `signInAs`, `seedFactory({ name: "Support Desk", subagents: [{ name: "Artist" }] })`, open.

Test 1: **add twice, gate the first, duplicate**

- Click "Add a tool", pick `generate_image`. Repeat. Library lists `generate_image` and `generate_image_2`.
- Drag `generate_image` onto `Artist`. Chip appears.
- Click `generate_image` in the library. Set "Before it runs" to "A model decides", "What the model checks" to `Only landscapes`, "After it returns" to "Every result". `waitForSaved`.
- Click "Duplicate". A third tool appears (note its name). Its inspector shows the same three settings.
- Reload. All three tools listed; `generate_image`'s gate settings unchanged; the `Artist` chip is there.
- DB: three `Tool` rows with `template === "generate_image"`; two `ToolGate` rows with `run === "auto"`, `result === "always"`, `criterion === "Only landscapes"`; one `AgentTool` to `Artist`.

Test 2: **turning a gate off deletes it; deleting a tool detaches it**

- Seed via `seedFactory` a tool `generate_image` with a gate `run: "always"`, attached to the orchestrator.
- Open its inspector. Set "Before it runs" to "Off". `waitForSaved`. DB: zero `ToolGate` rows.
- Click "Delete tool". Chip gone from the orchestrator card without reload. Reload: still gone.
- DB: zero `Tool` rows, zero `AgentTool` rows.

## Verify

```sh
cd apps/web && npx playwright test e2e/tools-gates.spec.ts
```
