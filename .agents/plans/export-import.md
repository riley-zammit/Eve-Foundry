# Export, import, and templates

Export a factory as one JSON file. Import that file to make a new factory that works right away. Ship a few of those files as templates people can start from.

## Where we are

- `FactoryBuilder.tsx` has an **Export JSON** button that dumps the builder's `FactoryData` state. That shape is for the builder: it carries database ids, sign-in status, plugin secret names, and installed plugin ids. Nothing reads it back.
- `createFactory` (`apps/web/app/factories/actions.ts`) is the only way a factory is made: name, `STARTER_TOOLS`, a web channel, an orchestrator.
- `test/seed.ts` already builds a factory from a name-keyed description. That's the shape an import wants, minus the test-only bits.
- `templates/first-set.md` lists the templates we want. No template exists as data.
- Every cross-reference inside a factory is by database id: `AgentSkill`, `AgentTool`, `AgentConnection`, `Agent.plugins` (installed plugin ids), `ToolGate.toolKey` (tool id or `connectionId:toolName`), `Factory.folders[].itemIds`.

## Design

### One document format, three uses

A **factory document** is the portable form of a factory. It's keyed by name, not id, so it reads like something a person wrote and survives being copied between databases. It powers:

1. **Export:** `toFactoryDocument(factory)` from the builder's state.
2. **Import:** `createFactoryFromDocument(ownerId, document)`, one transaction, returns the new factory id.
3. **Templates:** documents checked into the repo. Picking one calls the same import.
4. **Blank factory:** `createFactory` builds a document with the starter tools and the web channel and imports it. One code path makes every factory.

### What travels and what doesn't

Travels: agents (every field), skills, library tools, connections (name, URL, service), installed plugins (the copied skills and servers, so the import doesn't depend on the catalog being up or unchanged), channels, schedules, tool gates, folders, card positions (`y`).

Stays behind, on purpose:

- `ConnectionCredential`: sign-ins belong to the person and the factory they were made in. The import leaves every connection signed out.
- `PluginSecret` values. The names aren't needed either: the plugin declares them in `PLUGINS[id].env`.
- `id`, `ownerId`, timestamps, `sourceId`-less things like the factory id in the filename.

A test asserts the exported JSON contains none of the keys `id`, `signIn`, `pluginSecrets`, `encrypted`, `ownerId` at any depth.

### The document

```json
{
    "foundry": 1,
    "description": "Labels and summarizes new email, drafts replies, and waits for your OK before sending.",
    "agents": [
        {
            "slot": 0,
            "name": "Inbox Triage",
            "description": "",
            "model": "openai/gpt-6-luna-fast",
            "instructions": "…",
            "plugins": ["image_editing"],
            "installedPlugins": ["knowledge-work-plugins/sales"],
            "skills": ["triage"],
            "tools": ["web_search", "web_fetch"],
            "connections": [
                { "name": "gmail", "allowedTools": ["send_email"] },
                { "name": "docs", "allowedTools": null }
            ],
            "y": 0
        }
    ],
    "skills": [
        { "name": "triage", "description": "How to sort an inbox.", "content": "# Triage\n…" }
    ],
    "tools": [
        { "name": "web_search", "template": "web_search", "description": "", "model": "" }
    ],
    "connections": [
        { "name": "gmail", "url": "", "service": "gmail" },
        { "name": "docs", "url": "https://mcp.example.com/mcp", "service": null }
    ],
    "installedPlugins": [
        { "sourceId": "knowledge-work-plugins/sales", "title": "Sales", "description": "", "author": "Anthropic", "detailsUrl": null, "skills": [], "servers": [], "leftOut": [] }
    ],
    "channels": [
        { "kind": "web", "enabled": true, "y": 0 }
    ],
    "schedules": [
        { "name": "Morning pass", "cron": "0 9 * * *", "task": "Triage anything new.", "enabled": true, "y": 120 }
    ],
    "toolGates": [
        { "tool": "web_fetch", "run": "always", "result": "never", "criterion": "" },
        { "connection": "gmail", "tool": "send_email", "run": "always", "result": "never", "criterion": "" },
        { "pluginTool": "ffmpeg", "run": "once", "result": "never", "criterion": "" }
    ],
    "folders": [
        { "collection": "skills", "name": "Email", "items": ["triage"] }
    ]
}
```

Rules the format relies on, all already enforced by the schema:

- Skill, tool, and connection names are unique per factory, so they work as keys. Installed plugins are keyed by `sourceId` (unique per factory). Channels by `kind`. Agents by `slot`. Nothing references a schedule, so schedules need no key.
- The factory's name is its orchestrator's name (`saveAgent` keeps them in sync), so the document has no top-level `name`. `description` is for template cards and is otherwise optional.
- Built-in plugins (`image_editing`) and installed plugins live in separate lists on the agent, so the two id spaces never meet.
- A tool gate's key is one of three shapes, told apart by which field is present: `tool` alone is a library tool, `connection` + `tool` is a connection tool, `pluginTool` is a plugin CLI.
- Folder items are names (or `sourceId`/built-in id for the `plugins` collection).

### Validation on import

Import is an explicit act on an authored file, so unlike `getFactory`'s "drop what's malformed", it **rejects** with a list of problems a person can fix. A zod schema does the shape (zod 4.6.7 is already pinned at the root; add it to `packages/factory`'s dependencies at the same version). Cross-reference and rule checks follow:

- `foundry` is `1`. Higher versions are refused with "made by a newer Foundry".
- Exactly one agent at slot 0, other slots in `SUBAGENT_SLOTS`, no repeats.
- Skill and tool names pass through `toSlug`, connection names through `toConnectionSlug`, and must still be unique afterwards. Tool names can't be in `reservedToolNames()`.
- `tool.template` passes `isPrebuiltTool`. `connection.service` is null or passes `isServiceId`; a service connection's URL is forced to `""`. An MCP URL passes `isAllowedMcpUrl`.
- Channel `kind` is in `CHANNEL_KINDS`. Gate values pass `isRunApproval` / `isResultApproval`; `result` is forced to `never` for anything but a library tool (same rule as `saveToolGate`).
- Every name an agent, gate, or folder refers to exists in its list. `installedPlugins` names on agents refer to a `sourceId` in the document.
- Sizes: file ≤ 1 MB, tool descriptions ≤ `MAX_TOOL_DESCRIPTION_LENGTH`, at most 200 items per list. Nothing else is capped.
- Model ids are kept as given. Not validated against the gateway, since that's a network call and the model picker shows whatever string is stored. Templates we ship use ids we've checked.

### After import

Connections arrive signed out and plugin env vars unset, so an imported factory can chat right away but its Gmail tool fails until someone signs in. The builder already shows sign-in state per connection and secret state per plugin. Add one dismissable banner at the top of the canvas, derived from `FactoryData` with no new storage: "Sign in to gmail and google-sheets, and set `BROWSERBASE_API_KEY` for Browser, to finish setting up." It shows whenever those conditions hold, which also helps people who built the factory by hand.

## Code

### `packages/factory/src/document.ts` (new)

- `FactoryDocument` type and `factoryDocumentSchema`.
- `DOCUMENT_VERSION = 1`.
- `toFactoryDocument(factory: FactoryData): FactoryDocument`. Pure: maps ids to names using the factory's own lists. Runs in the browser for export and in tests.
- `parseFactoryDocument(input: unknown): FactoryDocument`. Zod plus the cross-reference checks above. Throws `FactoryDocumentError` carrying `problems: string[]`.
- `blankFactoryDocument(name: string)`: orchestrator at slot 0 with `DEFAULT_MODEL`, `STARTER_TOOLS` as tools attached to it, a `web` channel.

Export it from the package: add `"./document": "./src/document.ts"` to `packages/factory/package.json` exports, or re-export from `index.ts` (it's pure, so either works; `index.ts` keeps the import list short).

### `packages/factory/src/db.ts`

- `createFactoryFromDocument(ownerId: string, document: FactoryDocument): Promise<string>`. One interactive `$transaction`, in dependency order: factory → skills, tools, connections, installed plugins (collect `name → id` maps) → agents with their link rows and `plugins` (built-in ids plus the installed ids looked up by `sourceId`) → channels, schedules → tool gates with keys rebuilt from the maps → `folders` with item ids rebuilt. Factory name is the slot 0 agent's name. Lets Prisma generate every id.

### `apps/web/app/factories/actions.ts`

- `createFactory(formData)`: becomes `createFactoryFromDocument(user.id, blankFactoryDocument(name))` then redirect. Behaviour unchanged.
- `importFactory(formData)`: `requireUser`, read the `file` field, check size, `JSON.parse`, `parseFactoryDocument`, create, redirect to the new factory. Parse failures return `{ error }` the way `addPlugin` does, since Next hides thrown messages in production. The home page renders the error above the form.
- `createFactoryFromTemplate(templateId)`: `requireUser`, look the template up, create, redirect. Unknown id returns `{ error }`.

### `apps/web/app/factories/templates/` (new)

- `*.json`: one document per template.
- `index.ts`: `TEMPLATES`, an array of `{ id, document }` where `id` is the filename and `document` is parsed through `parseFactoryDocument` at module load, so a broken template fails loudly on first import rather than at click time. Title and blurb come from the document (`agents[0].name`, `description`), so there's one source of truth.

### `apps/web/app/page.tsx`

Under the create form: **Start from a template**, a grid of cards (name, description, a "Use" button that posts `createFactoryFromTemplate`), and **Import a factory**, a plain form with `<input type="file" accept=".json,application/json">` and a button that posts `importFactory`. No client component needed.

### `FactoryBuilder.tsx`

`exportFactory` serializes `toFactoryDocument(factory)` and names the file after the orchestrator's slug (`inbox-triage.foundry.json`). Disable the button while `saveState === "saving"`, so the file matches the database.

### Docs

- `README.md`: "Export" bullet becomes export, import, and templates.
- `architecture.md`: a short "Export, import, and templates" section under Data model, and a note that the planned "compile to a standalone eve project" would read this document.

## Templates to ship first

From `templates/first-set.md`, the ones that work with what exists today. Each is a JSON file plus a test. Authoring the instructions and skills is its own task after the mechanism lands; the plan here just pins what each contains.

1. **Starter** (#4): orchestrator, one subagent, one skill, one connection (Google Sheets), `web_search` and `web_fetch`. The guided first build.
2. **Lead research to a Sheet** (#3): `web_search`, `web_fetch`, a Google Sheets connection with `append_row`-style tools gated `run: always`, a research skill, a subagent that does the digging.
3. **Content repurposer** (#6): `web_fetch`, a skill for LinkedIn and X voice, no connections. Works with zero sign-ins, which makes it the best "click and chat" demo.
4. **Inbox triage** (#1): Gmail connection, send gated `run: always`, a schedule. Ship it when schedules are live; until then the schedule card is just a card.

Daily briefing (#2) and personal assistant (#5) wait for Slack and Telegram channels.

## Tests

Follows `.agents/skills/testing` and `.agents/plans/testing.md`: real Postgres, real actions, mock only Next's `headers` and `redirect`.

### `packages/factory/src/document.test.ts` (unit, no DB)

- `toFactoryDocument` → `parseFactoryDocument` is a fixed point: parsing an export returns a deep-equal document.
- Export of a factory seeded with a signed-in connection, a plugin secret, and installed plugins has none of the forbidden keys at any depth.
- Rejections, each named in `problems`: no slot 0; two slot 0s; slot 4; skill named twice after slugging; tool named `run_code`; unknown template; unknown service; `http:` MCP URL; agent attaching a skill that isn't listed; gate on a connection tool for a connection that isn't listed; folder item that isn't listed; `foundry: 2`; unknown channel kind; `result: always` on a plugin tool is coerced to `never`.

### `packages/factory/src/db.test.ts` (extend)

- Round trip: `seedFactory` with two skills, two tools (one gated), a signed-in MCP connection with a gated connection tool, a Gmail service connection with an allow list, an installed plugin attached to a subagent, a plugin secret, two subagents, a schedule, folders. Then `getFactory` → `toFactoryDocument` → `createFactoryFromDocument(otherOwner)` → `getFactory(new, otherOwner)` → `toFactoryDocument` deep-equals the first document.
- The new factory has zero `ConnectionCredential` and zero `PluginSecret` rows, and `ownerId` is the importer.
- `loadFactoryConfig(new)` resolves every attachment: skill names, tool names with gates keyed by the *new* tool ids, the MCP with `signedInAt: null`, the service with its allow list, the installed plugin's skills on the subagent.
- `rowsOf(original)` is byte-for-byte unchanged by the import.
- `createFactory`'s blank document imports to the same rows the old code made: starter tools attached, web channel, orchestrator with `DEFAULT_MODEL`.

### `apps/web/app/factories/actions.test.ts` (extend)

The exhaustive action check skips `createFactory` by name; add `importFactory` and `createFactoryFromTemplate` to that skip list, since neither takes a factory id. Then, following the existing `createFactory` block:

- `importFactory` signed out redirects to `/sign-in` and makes no factory.
- `importFactory` with invalid JSON, and with a document that fails parsing, returns `{ error }` and makes no factory.
- `importFactory` with a valid file makes a factory owned by the caller and redirects to it.
- `createFactoryFromTemplate` with each shipped id makes a factory; an unknown id returns `{ error }`.

### `apps/web/app/factories/templates/templates.test.ts`

For every file in the folder: it parses, imports into the real test database, `loadFactoryConfig` returns an orchestrator whose tools include the ones the template promises, and every connection's service is in `SERVICES`. New templates are covered by being added to the folder.

### `apps/web/e2e/templates.spec.ts`

One journey, mock model as in the other specs: signed-in person opens `/`, sees the template cards, uses Content repurposer, lands in the builder with its name and `web_fetch` chip, clicks Export and captures the download, returns to `/`, imports that file, lands in a second factory that shows the same cards, opens chat, and the mock reply names the same tools. DB: two factories for the user, identical `toFactoryDocument` output, zero credentials.

## Phases

1. **Format and import engine:** `document.ts`, `createFactoryFromDocument`, `createFactory` on top of it, unit and DB tests. Nothing visible changes.
2. **Export and import in the UI:** builder export rewired, `importFactory` action, home page form, action tests.
3. **Templates:** folder, index, `createFactoryFromTemplate`, home page cards, Content repurposer and Starter authored, templates test, e2e spec.
4. **Finish-setup banner** and the remaining templates.

## DECISIONS BELOW ARE CONFIRMED BY THE USER:
- **Installed plugins travel as copies**, not as catalog references. Re-adding from the catalog still refreshes them. The alternative (refetch on import) makes import depend on ClawHub and GitHub being up and unchanged.
- **Reject, don't repair.** Any unresolved reference or bad value fails the whole import with a readable list. Templates are tested, and a hand-edited file deserves a clear message rather than silent drops.
- **Import makes a new factory only.** Merging into an existing factory is out of scope.
- **Model ids aren't checked on import.**
- **Schedules keep their `enabled` value.** Fine while schedules don't fire; revisit (default to off on import?) when they do.
