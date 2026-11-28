# 02: Save actions that cross tenants or lose data

**Goal:** Pin the handful of save behaviours where a bug leaks between factories or destroys state.

**Time:** 15–20 min. **Depends on:** 01 (uses `test/actions.ts` and its `vi.mock` lines).

## Ground rules

- Integration-first per `.agents/skills/testing/SKILL.md`: real database, real action functions, mock only `next/headers` and `next/navigation`.
- Match `packages/factory/src/accounts.test.ts` and the file from chunk 01.
- 4-space indent. No single-line ifs. One step per statement. Name unpacked values.
- Don't fix app bugs. Pin current behaviour with a `// TODO:` and report.

## Read first

- `test/actions.ts` and `apps/web/app/factories/actions.test.ts` (from chunk 01)
- `apps/web/app/factories/actions.ts`: `saveAgent`, `saveConnection`, `deleteItem`
- `packages/factory/prisma/schema.prisma`: cascades on `AgentSkill`, `AgentTool`, `AgentConnection`, `ToolGate`, `ConnectionCredential`

## Build

Add to `apps/web/app/factories/actions.test.ts`, or make a sibling `actions-saves.test.ts` if the first file is getting long. Seed Ada (owns A) and Grace (owns B); each factory has an orchestrator, a skill, a tool, and a connection.

### `saveAgent`

- As Ada, save A's orchestrator with `skillIds`/`toolIds`/`connectionIds` that include B's ids alongside A's. The DB has attachment rows for A's ids only.
- As Grace, save an agent whose `id` is A's orchestrator id but with `factoryId` B. Expect it to throw (today: unique-key error; pin whatever it throws with a `// TODO:` to give a clear error). `rowsOf(A)` is unchanged.
- Attachments are replaced, not merged: save with `skillIds: [s1]`, then `[s2]`; only `s2` remains.

### `saveConnection`

- Seed a `ConnectionCredential` on A's connection (any encrypted string is fine; use `encryptSecret` from `@foundry/factory/secrets` with the context the app uses, or copy how `completeSignIn` stores it). Save the connection with a new URL. The credential row is gone.
- Save with the same URL. The credential stays.

### `deleteItem`

- `deleteItem(A, "agents", orchestratorId)` throws and the row remains.
- Deleting a skill removes its `AgentSkill` rows.
- Deleting a tool removes its `ToolGate`.
- Deleting a connection removes its credential and every `ToolGate` whose key starts with `<connectionId>:`.
- As Ada, `deleteItem(A, "skills", <B's skill id>)` leaves B's skill in place.

## Verify

```sh
npx vitest run apps/web/app/factories/actions.test.ts
```

(or the sibling file)

## Don't

- Don't cover slugging, truncation, schedules, folders, or plugin secrets. Low blast radius.
