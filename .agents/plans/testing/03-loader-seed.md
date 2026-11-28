# 03: Seed helper and tenant-loader isolation

**Goal:** A reusable `seedFactory` helper, and proof that `loadFactoryConfig(A)` never returns anything from B. `architecture.md` names this loader as the one place a bug leaks data across factories.

**Time:** 15–20 min. **Depends on:** nothing. **Unblocks:** 04, 10, and every e2e flow.

## Ground rules

- Integration-first per `.agents/skills/testing/SKILL.md`: real database, no mocks.
- Match `packages/factory/src/installed-plugins.test.ts`.
- 4-space indent. No single-line ifs. One step per statement. Name unpacked values.

## Read first

- `packages/factory/src/db.ts`: `loadFactoryConfig` (line ~364 to end), `loadToolGates`
- `packages/factory/src/index.ts`: `AgentConfig`, `isAllowedMcpUrl`, `ORCHESTRATOR_SLOT`
- `packages/factory/prisma/schema.prisma`: `Factory`, `Agent`, `Skill`, `Tool`, `Connection`, `ConnectionCredential`, `ToolGate`, and the join tables
- `packages/factory/src/installed-plugins.test.ts` for how existing tests seed

## Build

### `test/seed.ts`

One function, Prisma only:

```ts
seedFactory({
    name,
    ownerId,
    skills?: { name, description?, content? }[],
    tools?: { name, template, description?, model? }[],
    connections?: { name, url, service?, signedIn?: boolean }[],
    subagents?: { name, model?, description?, attach?: { skills?, tools?, connections? } }[],
    orchestratorAttach?: { skills?, tools?, connections? },   // by name
    gates?: { toolKey, run, result, criterion? }[],
})
```

Returns ids keyed by name (`{ id, orchestratorId, skills: { [name]: id }, tools: {...}, connections: {...}, subagents: {...} }`). `signedIn: true` writes a `ConnectionCredential` whose tokens are `encryptSecret(...)` under the context `packages/factory/src/auth/index.ts` uses (read `completeSignIn` to copy it exactly), with `serverUrl` equal to the connection's URL. Keep it flat and readable; no generics.

### `packages/factory/src/db.test.ts`

- Seed A and B with identically named skills (`triage`), tools (`generate_image`), connections (`crm` at different https URLs), one subagent each, and a gate each on `generate_image`.
- `loadFactoryConfig(A.id)`: every skill, tool, mcp, and gate across every returned `AgentConfig` belongs to A. Check by name and by URL. Do the same for B.
- Unknown factory id returns `[]`.
- Connections at `http://x.example.com`, `https://localhost`, `https://box.local`, `https://10.0.0.1` are not in `mcps`. One at `https://mcp.example.com` is.
- `signedInAt` is set when the credential's `serverUrl` matches the connection's URL, and `null` after the connection's URL is changed with Prisma to something else.
- `allowedTools`: `restrictTools: false` gives `null`; `restrictTools: true` with an empty list gives `[]`; with a list gives that list.

## Verify

```sh
npx vitest run packages/factory/src/db.test.ts
```

## Don't

- Don't test `getFactory` or `loadToolModel`; chunk 04.
- Don't test description defaults or template resolution.
