# Testing plan: chunks

Each file here is one unit of work for a subagent, sized at 10–20 minutes. Hand a subagent one file. It's self-contained: what to read, what to build, how to verify, and what not to touch.

The full plan and the reasoning behind it is in `../testing.md`. Subagents don't need it.

## Order and dependencies

```
01 actions-harness ─► 02 actions-saves
03 loader-seed ─────► 04 loader-secrets
05 secrets
06 cli-boundary
07 oauth-fake-server ─► 08 oauth-routes
                     └► 09 oauth-tokens
03 + 07 ─► 10 playwright-setup ─► 11 e2e-hooks ─► 12 flow-first-run
                                                 ├► 13 flow-build-team
                                                 ├► 14 flow-tools-gates
                                                 ├► 15 flow-save-failed
                                                 ├► 16 flow-connection
                                                 ├► 17 flow-approvals
                                                 └► 18 flow-isolation
01 ─► 19 ci
```

Chunks with no arrow between them can run in parallel. 01, 03, 05, 06, and 07 can all start at once.

## Prompt to give each subagent

> Read `.agents/plans/testing/NN-name.md` and do exactly what it says. Follow the "Ground rules" section in it. When done, report: files changed, the verification command you ran and its result, and anything the chunk asked you to spike or decide.

## Ground rules (repeated in each chunk)

- Integration-first per `.agents/skills/testing/SKILL.md`: real database, real HTTP handlers, mock only third parties (`next/headers`, `next/navigation`, MSW for outbound HTTP, SDKs like `@vercel/connect`).
- Match the style of `packages/factory/src/accounts.test.ts`: `beforeEach(resetDatabase)`, arrange with Prisma via `getDb()`, act through the real function, assert by querying the database afterwards. One comment at the top saying what the file covers.
- 4-space indent. No single-line ifs. One step per statement. Name unpacked values.
- Run only the file you wrote: `npx vitest run <path>`. Don't run the whole suite unless the chunk says to.
- If a spike fails, stop and report instead of working around it.
- Don't fix app bugs you find. Write the test so it pins current behaviour, add a `// TODO:` naming the bug, and report it.
