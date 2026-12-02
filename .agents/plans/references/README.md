# References plan: chunks

Each file here is one unit of work for a subagent, sized at 10–20 minutes. Hand a subagent one file. It's self-contained: what to read, what to do, how to verify, and what not to touch.

What's already built, and why, is in `../references.md`. Subagents only need it when a chunk says so.

## Order and dependencies

```
01 verify-suites ─► 02 review-conventions ─► 03 package-tests
                                           ├► 04 ask-on-drag      (needs the user's OK)
                                           ├► 05 rename-rewrite   (needs the user's OK)
                                           └► 06 plugin-refs-for-the-model (needs the user's OK)
```

01 must go first: everything else assumes the current code passes. 03 to 06 can run in parallel once 02 is done, but 04, 05, and 06 each touch `Inspector.tsx` or `FactoryBuilder.tsx`, so give them separate worktrees or run them one at a time.

04, 05, and 06 are follow-ups the user hasn't asked for yet. Confirm with the user before starting them.

## Prompt to give each subagent

> Read `.agents/plans/references/NN-name.md` and do exactly what it says. Follow its "Ground rules". When done, report: files changed with a one-liner each, the verification commands you ran and their results, and any decision the chunk asked you to bring back.

## Ground rules (repeated in each chunk)

- Read `AGENTS.md` (root) for the coding conventions: 4-space indent, no single-line ifs, one step per statement, name unpacked values, one property per line in multi-property object literals.
- Tests follow `.agents/skills/testing/SKILL.md`: real database, real handlers, mock only third parties. UI flows are Playwright specs in `apps/web/e2e/`, using roles and visible text, `waitForSaved`, and DB assertions at the end.
- Unit tests: `npx vitest run <name>` from the repo root (a path with `[factoryId]` won't match; pass a name fragment like `references`).
- E2E: `cd apps/web && npx playwright test e2e/<file> --reporter=line`. The first run builds eve and Next, about a minute. Ignore `GitHub returned 500` / `ClawHub returned 500` noise from the stubbed catalog.
- Leave formatting the user changed by hand alone.
- Don't commit.
