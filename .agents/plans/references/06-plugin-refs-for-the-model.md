# 06: Tell the model what a plugin reference contains

**Confirm with the user before starting.** Agents read references as written. `@tool:x`, `@skill:x`, and `@connection:x` match names the model already sees. `@plugin:x` doesn't: the model never sees plugin names, and a catalog plugin's name is its title as a slug, like `sentry_tools`.

**Goal:** When an agent's text names a plugin, its instructions say which tools and skills that plugin gave it.

**Time:** 15 min. **Depends on:** 02, ideally 03.

## Ground rules

- Keep the text the model reads short. Only plugins that are actually named get a line.
- 4-space indent, no single-line ifs, one step per statement.
- Don't commit.

## Read first

- `agent/lib/factory.ts`: `factoryInstructions`, `referencesNote`, and `connectionsNote` for the style.
- `packages/factory/src/db.ts`: `loadFactoryConfig`. Catalog plugins' skills are merged into `agent.skills`, and only built-in plugin ids reach `agent.plugins`.
- `packages/factory/src/plugins.ts`: `pluginToolNames`.
- `apps/web/app/factories/[factoryId]/_components/references.ts`: `referenceOptions`, for how plugin names are made. Built-in: the id. Catalog: `toSlug(title)`.

## Build

1. In `loadFactoryConfig`, add `pluginRefs: { name: string; tools: string[]; skills: string[] }[]` to each `AgentConfig`, for every plugin the agent has, built-in and catalog. Use the same naming as `referenceOptions`. Move that naming into `packages/factory/src/references.ts` as `pluginReferenceName` so the builder and the loader share it.
2. In `referencesNote`, for each `@plugin:` reference whose name is in `pluginRefs`, add a line like ``- `@plugin:browser`: the tools `browser_open`, … and the skill `browser`.`` Cut long tool lists after 8 with "and N more".
3. Update `AgentConfig` in `packages/factory/src/index.ts` and the "Compiled" diagram in `architecture.md`.

## Verify

- A `loadFactoryConfig` test in `packages/factory/src/db.test.ts`: an agent with the browser plugin and a catalog plugin gets both in `pluginRefs`, with their tools and skills.
- A unit test for the note's plugin lines.
- `npx vitest run db references` and `npx tsc --noEmit` in the root.

## Report

Files changed, and an example of the final note for an agent naming `@plugin:browser`.
