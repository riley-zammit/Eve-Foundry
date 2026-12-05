# Plan: the in-app Foundry guide

An assistant inside the builder that knows what Foundry can and can't do, explains it, walks people through tasks in their own factory, and scaffolds simple factories from templates. Working name: **the Guide**.

## What it does

1. **Explain.** "What's a skill vs a tool?", "Why does my agent need approval before sending email?", "Can my agents reach Slack?" Answers come from one capabilities doc, so it says no to things Foundry doesn't do (local MCP servers, nested subagents, Slack, live schedules) instead of guessing.
2. **Guide.** It sees the open factory (redacted) and gives steps against it: "Your `linear` connection isn't signed in. Select it in the library and press Sign in." It never signs in, enters keys, or links channels itself; those stay human-only.
3. **Create.** From a template or from a description, it proposes a factory (agents, instructions, skills, tools, plugins, connections to add, channels), shows the proposal as a card, and applies it after the person approves. Templates come from `templates/first-set.md`: inbox triage, daily briefing, lead research to a Sheet, starter, personal assistant, content repurposer.

## Where it runs

The Guide is a second **mode of the shared eve agent**, not a second deployment. The dynamic files already rebuild the agent per session from `auth.initiator.attributes`; the Guide adds one more branch.

- The builder sends `x-foundry-assistant: guide` alongside `x-foundry-factory` (optional, the open factory). `onMessage` in `agent/channels/eve.ts` verifies factory ownership exactly as today, then pins `{ mode: "guide", factoryId }` into the session's auth attributes.
- A `sessionMode(ctx)` helper in `agent/lib/factory.ts` replaces the bare `factoryIdOf` for the dynamic files: `{ kind: "factory", factoryId }`, `{ kind: "guide", factoryId | null }`, or `null`. Model, instructions, skills, and tools each return the Guide's definitions in guide mode. Subagent slots return `null`.
- No sandbox: eve starts the sandbox on first use, and the Guide has no sandbox tools, so guide sessions never pay for one.
- Fixed model and low reasoning (pick one fast, cheap model; set in `agent/lib/guide/agent.ts`), not the factory's model.

Rejected: a separate eve project (second deploy, duplicated auth and chat plumbing); a subagent slot (only reachable through a factory's orchestrator, can't exist on the home page); a plain AI SDK call from the web app (no durable sessions, no approvals, no shared tool code).

## What it knows

- **Capabilities doc** (`agent/lib/guide/capabilities.ts`): one authored markdown document for the model, written from the README and `architecture.md`: concepts, limits, what's not supported, and how each task is done in the UI (where the button is, what happens next). The parts that can drift are generated from code at build time: plugins from `PLUGINS`, tool templates from `prebuilt-tools.ts`, services from `services.ts`, channel kinds, slot limits. A test asserts every catalog id appears in the doc.
- **The open factory** via a `read_factory` tool that returns a redacted view: agents, instructions, skills, attached items, tool gates, connection sign-in status (signed in / not / needs reconnect), channel link status. Never headers, keys, tokens, or placeIds. A short summary (names and counts) also goes into instructions per turn through the same `ctx.memo` pattern the factory uses, so the Guide doesn't have to call the tool for simple questions.
- **Catalogs** via tools: `search_connectors`, `list_plugins`, `list_tool_templates`, `list_models`. The catalog code lives in `apps/web/app/factories/connector-catalog/` and `plugin-catalog/` today; the parts the agent needs move to `packages/factory` so both the builder and the Guide import them.
- **Guide skills** (`agent/lib/guide/skills/`): longer walkthroughs loaded on demand so the base prompt stays small: connecting Google services, linking Discord/Telegram, writing good instructions and skills, choosing approvals, troubleshooting connections.

## What it can change

Writes go through approval and reuse the builder's write path.

- **Refactor first:** the write logic in `apps/web/app/factories/actions.ts` (`saveAgent`, `saveSkill`, `saveTool`, `saveConnection`, `saveChannel`, `addPlugin`, `saveToolGate`, `createFactory`) moves into `packages/factory/src/writes.ts`. Server actions become thin wrappers that call `requireFactoryOwner` then the write. The Guide's tools call the same writes after their own owner check against `ctx.session.auth.initiator.principalId`, the same rule `chatFactory` uses.
- **Templates as data** (`packages/factory/src/templates/`): each template is a `FactoryTemplate` object (agents with instructions, skills, tools, plugins, connections to add by service or connector, channels, suggested gates). The home page's New factory picker and the Guide both read the same list.
- **Tools:**
    - `create_factory({ template, name, adaptations })`: new factory from a template, with the Guide's edits to instructions and skill text for the person's case. Approval `always`. Returns the factory URL.
    - `propose_changes({ changes })` on the open factory: a typed list of adds and edits (add skill, attach to agent, add plugin, add connection, set gate, edit instructions). The chat renders it as a diff card; approving applies it. Approval `always`. Deletes are left out of v1.
- **Not allowed:** sign-ins, API keys, link codes, turning gates to `never` on write-capable tools, touching another factory.

## Builder integration

- **Entry points:** an "Ask Foundry" button in the builder's top bar and on the home page. In the builder it opens a drawer next to the existing test chat; both can be open.
- **Component:** reuse `FactoryChat` with a `kind: "factory" | "guide"` prop instead of a copy. Guide mode changes the header text, empty-state prompt chips ("What can Foundry do?", "Set up inbox triage", "Why isn't my connection working?"), and adds the proposal card renderer.
- **Session:** a second `useEveAgent` with the two headers. Separate session from the factory chat.
- **Refresh after writes:** the Guide's writes bypass the builder's optimistic state. When a `propose_changes` tool result lands, the builder waits for its pending autosaves to drain, then refetches `getFactory` and replaces state. `create_factory` just navigates.
- **Pointing at the UI (later):** a `point_to({ target })` tool whose result the builder turns into a highlight on the library item, card, or inspector field. Useful for "guide" answers; not needed for v1.

## Safety and tenancy

- Only `user` principals (signed-in builder sessions) and operators get guide mode. Channel sessions never do.
- Every read and write checks ownership with the session's principal, in `packages/factory`, not in the tool.
- `read_factory` redaction is tested like `loadFactoryConfig`: a leak here crosses the same boundary.
- The Guide has no web, sandbox, MCP, or service tools, so no untrusted content enters it except the person's own instructions and skills.
- Per-user turn quota on guide sessions once `Usage` exists.

## Phases

**Phase 0: groundwork.** Move writes and catalog listing into `packages/factory`. Add `sessionMode` and the `x-foundry-assistant` header. Tests: `chat-access` accepts the header only for owners; factory mode behaviour is unchanged.

**Phase 1: read-only Guide.** Capabilities doc with generated catalog sections, Guide instructions, `read_factory` and catalog tools, guide skills, the drawer and button. Tests: every plugin, template, and service id appears in the doc; `read_factory` output has no secret fields; a guide session defines no factory tools and no subagents.

**Phase 2: templates.** `FactoryTemplate` data for the first set, New factory picker on the home page, `create_factory` tool with approval. Tests: applying each template produces a factory that passes the schema constraints and `loadFactoryConfig`; names don't collide with reserved tool names.

**Phase 3: edit the open factory.** `propose_changes`, diff card, approval, builder refresh. Tests: a change list maps to the same rows the server actions write; a non-owner's session gets a 404-equivalent; disallowed changes (gate to `never` on a write tool) are rejected before approval.

**Phase 4: polish.** `point_to` highlights, proactive hints (unsigned connection, empty subagent, no channel), an `eve eval` suite of common questions scored against the capabilities doc, usage tracking.

## Files

- `agent/channels/eve.ts`: read the assistant header, pin the mode.
- `agent/lib/factory.ts`: `sessionMode`, branch in `factoryModel`, `factoryInstructions`, `factorySkills`, `factoryTools`.
- `agent/lib/guide/`: `agent.ts` (model), `instructions.ts`, `capabilities.ts`, `tools.ts`, `skills/`.
- `packages/factory/src/writes.ts`, `templates/`, `guide-view.ts` (redacted read), catalog modules moved from `apps/web`.
- `apps/web/app/factories/actions.ts`: thin wrappers.
- `apps/web/app/factories/[factoryId]/_components/FactoryChat.tsx`: `kind` prop, prompt chips, proposal card.
- `apps/web/app/factories/[factoryId]/_components/FactoryBuilder.tsx`: second session, drawer, refresh after writes.
- `apps/web/app/page.tsx`: Ask Foundry entry and template picker.
- `test/agent/guide/`, `packages/factory/test/templates.test.ts`, `writes.test.ts`.

## Open questions

- Name and placement: "Ask Foundry" button, or a tab in the existing chat panel?
- Which model for the Guide, and whether to let it be changed per deployment via env.
- Should a Guide session on the home page be able to open an existing factory for context, or only create new ones?
- Whether the test chat and the Guide should share one panel with tabs once both exist.
