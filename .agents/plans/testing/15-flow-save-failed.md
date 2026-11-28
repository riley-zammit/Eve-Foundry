# 15: Flow: a failed save is visible

**Goal:** When autosave fails, the person is told, and a reload shows what was actually kept.

**Time:** 10 min. **Depends on:** 11.

## Ground rules

- Browser actions, then DB assertions. No fixed sleeps.
- 4-space indent. No single-line ifs.

## Read first

- `apps/web/app/factories/[factoryId]/_components/FactoryBuilder.tsx` ~lines 138–200 (save queue) and ~818 (status strings: `Saved`, `Saving…`, `Save failed. Reload to see what was kept.`)
- `test/e2e.ts`

## Build

`apps/web/e2e/save-failed.spec.ts`, one test:

- Reset, `signInAs`, `seedFactory({ name: "Support Desk" })`, open.
- `await page.route("**/*", route => { const isAction = route.request().method() === "POST" && route.request().headers()["next-action"]; if (isAction) { route.abort(); } else { route.continue(); } })`. Server actions are POSTs carrying a `next-action` header; confirm by logging one request first if unsure.
- Click the orchestrator card, change "Factory name" to `Broken`.
- The status reads `Save failed. Reload to see what was kept.`
- `page.unroute("**/*")`. Reload. Header reads `Support Desk`.
- DB: `Factory.name === "Support Desk"`; orchestrator `Agent.name === "Support Desk"`.

Second test, **recovery**: same setup, but abort only the first action request, then let the rest through. Change the name to `Broken`, then to `Fixed`. Status ends at `Saved`. Reload: `Fixed`. DB agrees. If the builder doesn't retry or re-save after a failure and `Fixed` never lands, pin what actually happens with a `// TODO:` and report it.

## Verify

```sh
cd apps/web && npx playwright test e2e/save-failed.spec.ts
```
