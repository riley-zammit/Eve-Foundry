# Foundry
This project is a visual editor for creating AI factories using eve as a base agent framework. It allows the user to interact with the eve framework via GUI. They can create subagnets, custom skills, connect to external MCPs and APIs, and communicate with their factories via multiple. We'll create some basic prebuilt constructs like an opinionated take on web_search and browser_use

## Runtime model
One shared, multi-tenant eve deployment serves every factory. Factories are data (DB + blob), not eve source files. Each session resolves its `factoryId` from auth, and `defineDynamic` files build that factory's agent before every model call (cached with `ctx.memo`, keyed per turn/config version).

| Factory concept | eve mechanism | Editable live |
|---|---|---|
| Model (root + each subagent) | dynamic `model` / dynamic subagent `defineAgent` | Yes |
| Instructions | dynamic `defineInstructions` | Yes |
| Skills | dynamic `defineSkill` map | Yes |
| MCPs | our own deferred tools per server tool, offered through dynamic tools | Yes |
| Services (Gmail, Calendar, Sheets) | our own tools in the runtime, offered through dynamic tools | Yes (add/sign in only) |
| Tools (decide, generate_image, …) | templates shipped in runtime, library rows per factory via dynamic tools | Yes (add/config only) |
| Plugins (bundled tools + skills) | catalog in code, CLIs baked into the sandbox template | Yes (toggle/config only) |
| Custom code | `run_code` on every agent: model-written Python or JavaScript in the session sandbox | No (always on) |
| Schedules | `defineDynamicSchedules` (experimental) | Yes |
| Subagents | pre-declared generic slots | Partly |
| Channels | all channels shipped, gated per factory | Partly |

Later: compile a factory's config into a standalone eve project for export or dedicated deploys.

## Limitations & decisions
- **Build-time vs runtime:** tool code, subagent directories, and channels are fixed at build time. Users configure and compose; they don't ship code into the runtime.
- **Subagents:** use a fixed number of generic slots (`agent/subagents/subagent_N/`) whose files are all dynamic. Slot count and nesting depth are capped. A deeper or larger setup can call another factory as a remote agent.
- **Channels:** every channel is installed; a factory's enabled flag gates incoming messages in channel auth/hooks. v1 uses Foundry-owned bots on platforms where anyone can add the bot themselves (Discord and Telegram), so a place on a platform (a Discord server or DM, a Telegram chat) answers as at most one factory. See [Bot channels](#bot-channels). Bring-your-own bots later need custom channels with per-factory routes.
- **User MCPs:** supported. Credentials are read for each call, never put in memos, prompts, or the sandbox. Block private/metadata IPs and require https. Treat MCP tools as untrusted and use approvals for writes.
- **Only package mirrors in the sandbox:** every session's Vercel Sandbox, on localhost too, reaches only Ubuntu's apt mirrors, PyPI, and npm, because the model writes the code that runs there. It can install programs and Python packages, but other data gets in only as files our tools write. All other network access goes through connections and tools, which run in the agent runtime.
- **Long results:** like pi, the model sees at most 2000 lines or 50KB of a tool result. See [Long results](#long-results).
- **Connection sign-in:** happens in the builder, never in a chat, so agents never handle tokens and scheduled turns can use the sign-in. A sign-in belongs to the connection, not to whoever is chatting (`principalType: "app"`). See [Connection sign-in](#connection-sign-in).
- **Tenant isolation:** all config loading goes through one tenant-scoped loader. A bug there leaks data across factories, so test it heavily.
- **Shared blast radius:** a bad deploy affects every tenant, and deploys reset memo caches. Per-tenant quotas protect against noisy neighbors and feed token billing.
- **Prompt cache:** switching models mid-session reduces cache reuse.
- **Accounts:** people sign up with an email and password, and each factory belongs to the person who made it. No teams or sharing yet. See [Accounts](#accounts).
- **`web_search` per agent:** eve's `web_search` is a provider tool and can only be static, so it can't be switched on per agent. The Web Search plugin's is a `defineTool` that runs the same AI Gateway Exa search (see [Plugins](#plugins)).
- **Browser, the one sandbox with internet:** the opt-in Browser plugin runs Chromium in a second Vercel Sandbox per session with full internet access, apart from the session's own. Nothing crosses from the session's sandbox into it, so websites only see what the model types into the browser tools. Prompt injection can still lead the model to type in data from connections or the conversation, so the plugin carries a warning, the builder asks before adding it, and its tools can be gated. See [Browser](#browser).

## Implementation (v1)
- **Layout:** npm workspaces. The root is the eve agent (`agent/`). `apps/web` is the Next.js builder. `packages/factory` holds the Prisma schema and client, the shared types and constants (`src/index.ts`), the database reads (`src/db.ts`), secret encryption (`src/secrets.ts`), builder accounts (`src/accounts.ts`), and connection sign-in (`src/auth/`).
- **Storage:** Postgres via Prisma, in the tables under [Data model](#data-model). The builder's server actions (`apps/web/app/factories/actions.ts`) do the writes.
- **Hosting:** Next.js hosts the agent (`withEve`, `eveRoot: "../.."`). The builder's chat calls `/eve/v1/*` on the same origin.
- **Factory selection:** the chat sends an `x-foundry-factory` header. The eve channel's `onMessage` checks that the caller owns the factory (see [Accounts](#accounts)) and copies its ID into the session's auth attributes. Dynamic files read it from `auth.initiator`, so it's pinned for the whole session and inherited by subagent sessions.
- **Live edits:** the builder autosaves. The agent memoizes the factory per turn, so edits apply from the next message.
- **Wired up:** model, instructions, skills, library tools from templates (`decide`, `generate_image`, `generate_video`), plugins (see [Sandboxes](#sandboxes)), MCP connections (https only, no localhost or IP literals; see [MCP tools](#mcp-tools)), service connections (see [Services](#services)), and 3 subagent slots, one level deep. `defaultTools` is off, so a factory only gets the tools attached to it.
- **Connector catalog:** the Connections **+** opens one list of services from two sources (`apps/web/app/factories/connector-catalog/`). The picker never says which source a service came from.
  - **Vercel Connect:** its MCP services that someone can sign in to from the builder (about 560). About 520 use Connect's own OAuth client. The rest, like Shop and PagerDuty, are listed by Connect as needing an API key or an OAuth app of our own, but their servers pass Foundry's own sign-in discovery (`canSignInWithoutConnect`). Finding them needs Connect's per-service detail, which needs a Vercel login, so they're a committed snapshot refreshed with `npm run sync:connect` in `apps/web`.
  - **Foundry's services:** Gmail, Google Calendar, and Google Sheets, from `packages/factory/src/services.ts`. They win over a same-named entry from the other sources. See [Services](#services).
  - **Not offered:** other Connect services with no MCP server, only REST API tokens from an OAuth app we'd register ourselves (Shopify, HubSpot, Figma, Zoom, Dropbox, and about 30 more), and MCP servers that need an API key or our own OAuth app (Asana, Box, Xero, Wrike, and others).
  - **ClawHub:** OpenClaw's official connectors only, never community packages. Loaded live and kept in the shared remote cache for hours. Each card links back to its ClawHub listing, as ClawHub asks.
  - **Duplicates:** a service on both keeps Connect's version. Two entries are the same service when their MCP hosts or names match.
  - **Channel services** (Slack, Discord, Teams, Telegram) stay out of the catalog; channels come from eve.
  - The page starts loading the catalog without waiting on it, so the picker is usually ready when it opens.
  - Adding a connector creates a connection with the server's URL; OAuth connectors are then signed in from the inspector, and API-key connectors take their keys there (see [Connection patterns](#connection-patterns)). Icons go through `/connector-icons/[hash]`: Connect's from the snapshot, ClawHub's proxied because ClawHub serves them same-origin only. Custom URLs still work.
- **Saved but not live:** schedules.

### Bot channels
Discord and Telegram each run on one Foundry bot, through eve's channel for the platform (`agent/channels/`). Vercel Connect holds each bot's credentials.

- **Why only these two:** anyone can add these bots themselves, with Discord's invite link or by messaging the Telegram bot. Slack and Teams need an install per workspace or organization, with a token per install. Vercel Connect's channel helpers only use one install, and its API for starting an install is experimental. Slack and Teams wait for that, or for bring-your-own bots.

- **Linking:** the channel's inspector asks for a one-time code (`foundry-` and 10 characters, good for an hour). Someone sends it to the bot from the place the channel should answer, and the bot saves that place's id on the channel (`Channel.placeId`). The builder checks every few seconds until it's linked.
- **Places:** a Discord server (`guildId`, or `dm:<channelId>` in a DM), or a Telegram chat (`chat.id`). `@@unique([kind, placeId])` keeps a place on one factory. A place linked to another factory stays theirs until they unlink it. A channel moved to another platform starts unlinked.
- **Routing:** each channel's message hook hands the message to `agent/lib/channels/routing.ts`. A code links its place. A linked place's message runs its factory with `factoryId` pinned in the sender's auth, as the eve channel does, unless the channel is off. An unlinked place gets a note on how to link it.
- **What each bot answers:** Discord's `/ask` command (eve's Gateway relay for DMs and mentions isn't set up); Telegram private chats, and commands, mentions, and replies in groups.
- **Approvals:** button answers keep each platform's default identity. They resume a session that already has its factory.
- **Relinking:** old threads in a place keep their sessions and the factory they started with. A message routed to a different factory than its session's doesn't run the old one (`factoryIdOf` in `agent/lib/factory.ts`).
- **Not built yet:** rendering of approvals/questions in the chat.

### Accounts
People sign up with an email and password. Each factory belongs to the person who made it (`Factory.ownerId`), and only they can open, edit, or chat with it.

- **Library:** Better Auth (`packages/factory/src/accounts.ts`, `@foundry/factory/accounts`), the same library eve's Web Chat scaffold uses. Sessions live in Postgres, so signing out ends one at once. Its tables keep the field names it expects; its `session` table is `UserSession`, so it isn't mistaken for eve's chat sessions.
- **Pages:** `/sign-up` and `/sign-in` (`apps/web/app/(account)/`) share one form. It calls `/api/auth` from the browser, so Better Auth's origin check and rate limits apply (3 tries per 10 seconds per IP, production only). Sign out is a server action on the home page. `apps/web/proxy.ts` sends signed-out visitors to `/sign-in?next=…` before a builder page renders; it only checks that the cookie exists.
- **Builder checks:** every server action that takes a factory id calls `requireFactoryOwner` (`apps/web/app/account.ts`) first. The home page lists only the person's factories, the builder page opens only theirs, and `/oauth/start` refuses anyone else.
- **Chat:** the builder's chat is same-origin, so the session cookie reaches `/eve/v1/*`. The eve channel's first auth entry (`builderSession`, `agent/lib/channels/chat-access.ts`) turns it into a `user` caller. `onMessage` (`chatFactory`) only pins a factory that caller owns, and someone else's factory gets the same 404 as a missing one. Operators (`localDev()` and this project's Vercel OIDC tokens) can reach any factory, or none.
- **Factories from before accounts:** they have no owner until the first person to sign up claims them. That's the only reason `ownerId` is nullable; once every database is claimed, a migration can require it. Deleting a person deletes their factories.
- **`BETTER_AUTH_SECRET`:** signs the session cookie. Production refuses to start without it; development falls back to Better Auth's default.
- **Hosts:** sign-in only answers for localhost in development, and for the deployment's own Vercel URLs in production (`VERCEL_URL`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL`). Another custom domain needs adding to `allowedHosts`.
- **Not built yet:** email verification and password reset (both need an email sender), Google sign-in, and teams.

### Connection sign-in
One module, `packages/factory/src/auth/` (`@foundry/factory/auth`), handles every sign-in. A service connection always uses **`google`** (`auth/google.ts`; see [Services](#services)). An MCP server tries three methods in this order:
1. **`vercel-connect`** (`auth/vercel-connect.ts`): Connect provisions a managed OAuth connector for the server URL (`POST /v1/connect/connectors/managed/oauth`, UID `host/foundry-<urlhash>`), runs the OAuth, and keeps the tokens. The subject is the connection (`foundry-connection-<id>`) until sign-ins are per user. Needs the Vercel OIDC token, so locally it needs `vercel link` and `vercel env pull`. Without one, Foundry falls back to its own client.
2. **`client-metadata`** (`auth/oauth.ts`): Foundry's own OAuth client, identified by the document at `/oauth/client-metadata.json` (its URL is the client id). Only on a public https origin, and only for servers that advertise `client_id_metadata_document_supported`.
3. **`dynamic-registration`** (`auth/oauth.ts`): Foundry registers itself at the server's `registration_endpoint` once per issuer and redirect URI, and caches the result in `RegisteredClient`.

- **Flow:** the inspector's Sign in button opens `/oauth/start` in a popup. It discovers the server (401 `WWW-Authenticate`, RFC 9728 resource metadata, then RFC 8414/OIDC metadata), keeps the attempt (PKCE verifier, client, state) in an encrypted, httpOnly cookie scoped to the callback, and redirects to the consent page. `/oauth/callback` exchanges the code, stores the credential, and tells the builder over the `foundry:sign-in` BroadcastChannel. The builder only ever sees a `SignInStatus`.
- **Safety:** every URL a server hands back must pass `isAllowedMcpUrl`, and nothing follows redirects. The issuer must match its metadata, and the resource must be a prefix of the server URL. Tokens are only sent to the exact URL that signed in. Saving a new URL signs the connection out and deletes its API keys, and deleting a connection revokes its Connect grant.
- **Runtime:** `agent/lib/mcp-tools.ts` reads the token with `connectionToken` for each list and call. It refreshes under a `SELECT … FOR UPDATE` row lock, so concurrent turns refresh once. Servers that rotate refresh tokens revoke the whole grant when an old one is reused. A rejected token is forgotten and the call retried once; after that, and after a rejected refresh (`needsReconnect`), calls fail telling the model someone must sign in again from the builder.
- **Coverage:** all 50 OAuth servers in the ClawHub catalog passed discovery. 16 accept a client metadata document and 34 need dynamic registration.

### Connection patterns
Every way a plugin or catalog listing describes an MCP server, and what Foundry does with each. Surveyed on 2026-11-30: about 300 distinct servers in Anthropic's two marketplaces (`claude-plugins-official`, `knowledge-work-plugins`) and the outside repos they point to, plus the 74 servers in OpenClaw's official ClawHub packages. Vercel Connect's snapshot only lists OAuth servers. A server's config says two things, where the server is and how it signs in, so there's a table for each.

**The rule:** any plugin can be added, and setup happens afterwards on its connections: API keys, sign-in. A server Foundry can't use is counted under the plugin's "Left out" and never becomes a connection. The parsing is `remoteServer` (`apps/web/app/factories/plugin-catalog/marketplace.ts`) and `packageConnectors` (`connector-catalog/clawhub.ts`).

**Where the server is**

| Pattern | Config | Examples | Count | Foundry |
|---|---|---|---|---|
| https URL | `"url": "https://mcp.notion.com/mcp"` | Notion, Linear, Atlassian, Stripe, HubSpot | ~219, plus 74 on ClawHub | A connection to the URL. |
| No URL, named after a service | `"gmail": { "type": "http" }` | Gmail, Google Calendar | 8 | A service connection when the name matches one of Foundry's (`toConnectionSlug`). Google Drive, Snowflake, Databricks, Benchling, and Informatica don't, so they're left out. |
| Settings in the URL | `"${JFROG_URL}/mcp"`, `"${user_config.server_url}"`, `"https://${DD_MCP_DOMAIN:-not-setup}/v1/mcp"` | JFrog, ActiveCampaign, Datadog's plugin, Logfire, AWS DevOps Agent, Sourcegraph, SigNoz | 7 | Left out for now. Needs non-secret settings on the connection. |
| Local program | `"command": "npx", "args": [...]`, often with `env` | Playwright, Firebase, Cloud SQL, Looker, Pinecone | 66 | Left out. The sandbox reaches only package mirrors, and nothing else runs programs. |
| localhost URL | `"url": "http://127.0.0.1:5000/mcp"` | Autodesk Fusion, CockroachDB toolbox | 3 | Left out: `isAllowedMcpUrl` refuses it. |
| Old SSE transport | `"type": "sse"` | PayPal sandbox | 1 | Left out: Foundry's client (`src/mcp.ts`) only speaks Streamable HTTP. |

**How it signs in** (servers with an https URL)

| Pattern | Config | Examples | Count | Foundry |
|---|---|---|---|---|
| None | Nothing | PubMed, Context7, DeepWiki, Excalidraw | 16 on ClawHub; plugins don't say | Works without a sign-in. |
| OAuth | Nothing. The server answers 401 and publishes its auth metadata | Notion, Linear, Atlassian, Asana | Most of the rest | Sign in from the inspector. See [Connection sign-in](#connection-sign-in). |
| OAuth with client hints | `"oauth": { "clientId": "…", "callbackPort": 3118 }`, `{ "scope": "mcp" }`, `{ "authServerMetadataUrl": "…" }` | Slack, Render, MongoDB Atlas, Wingspan, CodeRabbit; on ClawHub Granola, Luma, Indeed, Justworks, Enterpret | 10 | Ignored, since the client ids are Claude's. Normal sign-in, which fails when the server accepts neither Connect nor Foundry's own client. |
| API key in a header | `"Authorization": "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}"`; other schemes like `"Token token=${PAGERDUTY_API_KEY}"` and `"X-API-Key": "${TINYFISH_API_KEY:-}"` | GitHub, Zoom (3 servers), Sonatype, PagerDuty, TinyFish, PostHog on ClawHub | 8, plus 4 left out for their URL or transport | Each `${NAME}` becomes an API key on the connection, set after it's added and stored encrypted (`ConnectionSecret`). They're filled in for each request. `${NAME:-default}` uses the default while the key is unset. A server can need more than one key, like Datadog's `DD_API_KEY` and `DD_APPLICATION_KEY`. |
| Setting in a header | `"mcp-cluster-id": "${COCKROACHDB_CLUSTER_ID}"` | CockroachDB Cloud | 1 | Treated as an API key: every header placeholder is stored encrypted. |
| Fixed headers | `"x-posthog-mcp-consumer": "plugin"`, `"User-Agent": "…"` | PostHog, Figma, Miro, Exa, Supabase, Postman, Lusha, MercadoPago, Confidence (2 servers) | 10 | Sent as is. |
| Placeholder Foundry can't fill | `"x-region": "${user_config.region}"` | None seen yet | 0 | Left out. |
| Placeholder without `${}` | `"cld-api-key": "api_key"` | Cloudinary MediaFlows | 1 | Sent as is, so it won't authenticate. It looks the same as a fixed header. |

- **Headers:** stored on the connection (`Connection.headers`) when it's created and never changed. A connection added by URL has none. Names are lowercased. A header the client sets itself (`accept`, `content-type`, `mcp-session-id`, …) or a value with a line break leaves the server out.
- **Keys and sign-in together:** a sign-in's token replaces any `authorization` header the connection sends.
- **Keys only go to their URL:** saving a new URL deletes the connection's keys, as it signs the connection out. The builder learns which keys are set, never their values.
- **`userConfig`:** a `plugin.json` can declare settings with a title, description, and `sensitive` flag (ActiveCampaign, Grafana, Dash0, Langfuse, and others). Claude Code asks for them when a plugin is turned on. Foundry ignores it for now; it's the format to read when URL settings come.

### Services
Some products have no MCP server we can sign in to, so Foundry connects to them itself: its own OAuth app and its own tools. Today that's Gmail, Google Calendar, and Google Sheets.

- **Catalog:** `packages/factory/src/services.ts` lists each service's title, the scopes it asks for, a plain-words summary of that access, and its tools. Each tool is marked if it writes. Adding a service means a spec entry, a `SERVICE_TOOL_DEFS` entry in `agent/lib/factory.ts` (typecheck fails without it), and an icon in `apps/web/public/service-icons/`.
- **A service is a connection.** `Connection.service` holds its id, set when it's created and never changed, and its URL is empty. Agents attach it and allow its tools like an MCP server's, and its gates use the same `connectionId:tool` keys. Its name follows eve's connection rule like any connection's (`toConnectionSlug`: no `_`), so its tools read `google-sheets__read_range`. Adding one from the picker sets the tools that write to ask a person first (`run: always`). People can turn that off.
- **One service per product, not one Google connection.** Each asks only for its own scopes, so its consent screen stays small. A factory using all three signs in three times.

| Service | Scopes | Tools (writes in bold) |
|---|---|---|
| `gmail` | `gmail.send` | **`send_email`** |
| `google-calendar` | `calendar.events`, `calendar.events.freebusy` | `list_events`, `check_availability`, **`create_event`**, **`update_event`**, **`delete_event`** |
| `google-sheets` | `spreadsheets` | `get_spreadsheet`, `read_range`, **`append_rows`**, **`update_range`**, **`create_spreadsheet`** |

- **Sign-in (`auth/google.ts`):**
  - Foundry's own Google app runs it, with `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, PKCE, and the same popup, cookie, and callback as MCP sign-in.
  - It asks for offline access and always shows consent, so Google sends a refresh token. It lets the person pick an account.
  - A grant missing any scope is refused, since Google lets people untick boxes.
  - The client secret is read from env for each request, never stored with the tokens, so rotating it signs nobody out.
  - Tokens are stored and refreshed like Foundry's own MCP sign-in, under the same row lock.
  - Signing out only deletes the tokens. Google keeps one grant per account and app, so revoking would end that account's other Foundry sign-ins too.
  - The token's URL is empty. Service tools only call their own Google API hosts.
  - Not Vercel Connect: Connect's callback is on vercel.com, and Google's verification needs every redirect domain to be ours.
- **Tools (`agent/lib/services/gmail.ts`, `google-calendar.ts`, `google-sheets.ts`):**
  - Hand-written, one `defineTool` each, offered by `factoryTools` as `<connection>__<tool>` with the connection's gates.
  - `agent/lib/services/google-api.ts` reads the token for each call. If Google rejects it, it gets a fresh one and tries once more. It passes Google's error message to the model.
  - Unlike MCP tools, they're always in the tool list, not behind `eve__search`.
  - Only before-the-call approvals for now.
- **Gmail only sends.** Reading, searching, and drafts need restricted scopes, and those need Google's paid yearly security assessment. Until then, an approval on `send_email` stands in for drafts: the agent writes the email, and a person approves the send.
- **Sheets can't search Drive.** The `spreadsheets` scope opens any spreadsheet the account can, by link or id, but can't list them. People paste a link.
- **Google verification:** until Google reviews the app, sign-in shows an "unverified app" warning and is capped at 100 users. An app in testing mode also ends sign-ins after 7 days, and the connection then shows it needs a new sign-in. Every scope above is sensitive, not restricted, so verification is the standard review with no assessment.

### References
An agent's instructions and a skill's content can name library items as `@skill:<name>`, `@plugin:<name>`, `@tool:<name>`, or `@connection:<name>` (`packages/factory/src/references.ts`).

- **Only the library:** what the left-hand menu lists can be named: skills, plugins, tools, and connections. A built-in plugin goes by its id, a catalog plugin by its title as a slug. A plugin's own tools and skills, a connection's single tools, and `run_code` can't. Typing `@` suggests them (`ReferenceTextarea`), and a name the library doesn't have is flagged under the field.
- **Skills ask on Save:** when an agent using the skill lacks something it names, Save opens a dialog that lists each agent with what it would get, plus the warning of a risky plugin like Browser. It can add them all and save, save without adding, or go back. A skill used by no agent saves without asking.
- **Instructions ask under the field:** they save as you type, so the agent form shows what they name that the agent lacks, with an Add button.
- **Adding** attaches each item as dragging it on would, and a connection comes with all its tools. It's one level deep: a skill added this way doesn't bring what it names.
- **The agent** reads references as written. When its instructions or skills hold one, `factoryInstructions` adds a short note explaining them (`REFERENCES_NOTE`).
- **Not checked:** dragging a skill onto an agent, or renaming or deleting a named item, doesn't ask or rewrite references. The editor flags the stale names the next time it opens.

## Data model
### Principles
- **The orchestrator is the rock.** Every factory has exactly one orchestrator. It's created with the factory and can't be deleted or moved. Everything else hangs off it.
- **The canvas shows structure, not wiring.** The only canvas nodes are the orchestrator, subagents, channels, and schedules. Users never draw edges: each node attaches to the orchestrator when it's dropped, and the edges are derived from the data.
- **Capabilities live inside agents, not next to them.** Skills, tools, and connections (MCPs) are items in a **library**. Users drag them onto the orchestrator or a subagent, and they show up as chips on that card.
- **Illegal shapes can't be stored.** The schema itself enforces the rules below, so neither the UI nor the compiler has to check them.

| Rule | Enforced by |
|---|---|
| Exactly one orchestrator per factory | `Agent.slot = 0`, `@@unique([factoryId, slot])`, created with the factory |
| At most 3 subagents, no nesting | `slot` is limited to 0–3 by a check constraint; agents have no parent field |
| Channels and schedules only trigger the orchestrator | `Channel` and `Schedule` belong to `Factory`, not to `Agent` |
| One install of each channel kind per factory | `@@unique([factoryId, kind])` |
| An attached skill or connection belongs to the same factory `saveAgent` keeps only IDs from the agent's own factory |

### Builder layout
```
┌──────────────┬──────────────────────────────────────────────────────┬────────────────┐
│ LIBRARY      │  TRIGGERS           ORCHESTRATOR          SUBAGENTS  │ INSPECTOR      │
│ Skills    +  │                                                      │ (orchestrator  │
│  ▪ triage    │  ┌─────────┐      ╔══════════════════╗   ┌─────────┐ │  when nothing  │
│  ▪ refunds   │  │ Discord │─────▶║ Support Desk     ║──▶│Research │ │  is selected)  │
│ Tools        │  └─────────┘      ║ claude-opus-5.5  ║   │ ▪ web   │ │                │
│  ▪ web_fetch │  ┌─────────┐      ║ instructions…    ║   └─────────┘ │ name, model,   │
│  ▪ bash      │  │ Web chat│─────▶║ ▪ triage ▪ bash  ║   ┌─────────┐ │ instructions,  │
│ Connections+ │  └─────────┘      ║ ▪ linear (MCP)   ║──▶│Billing  │ │ attached items │
│  ▪ linear    │  ┌─────────┐      ║ [ Chat ]         ║   │ ▪refunds│ │                │
│              │  │ ⏰ 9am  │─────▶╚══════════════════╝   └─────────┘ │                │
│ + Subagent   │  └─────────┘                                         │                │
│ + Channel    │                                                      │                │
│ + Schedule   │   drag skills/tools/connections onto any agent card  │                │
└──────────────┴──────────────────────────────────────────────────────┴────────────────┘
```
- **Orchestrator card:** pinned at the canvas origin. It's larger, styled differently from the other cards, and shows its model, the start of its instructions, and its attached items inline. It's also where you open the chat, and it's what the inspector shows when nothing else is selected.
- **Lanes:** triggers (channels and schedules) sit on the left and feed in; subagents sit on the right and receive delegated work. Cards can move up and down their lane, but they can't be connected to anything other than the orchestrator.
- **Library:** the left sidebar lists the factory's skills, tools, and connections. Clicking an item opens it in the inspector. Skills get a wide markdown editor; connections get a URL field (credentials come later). Dragging an item onto an agent card attaches it, and the chip's × detaches it. Deleting an item from the library detaches it everywhere.
- **Tools:** every library tool is a `Tool` row made from a template in the code catalog. The Tools **+** opens a picker of templates, and adding one makes a row named after it (`generate_image`, then `generate_image_2`). A template can be added any number of times, say to run two image models. A new factory's orchestrator starts with the Web Search plugin (`STARTER_PLUGINS`); tools that cost money per call wait for someone to add them.
- **Shared edits:** skills, tools, and connections are references. Editing one changes it for every agent it's attached to, and the inspector lists those agents under **Used by**. A tool used by more than one agent says so above its settings, with a Duplicate link. To give one agent a different model, duplicate the tool. The library item says what it is; the attachment only says which agents use it (plus a connection's tool allow list).

### Stored: Postgres
```mermaid
erDiagram
    USER ||--o{ FACTORY : owns
    FACTORY ||--|| AGENT : "orchestrator, slot 0"
    FACTORY ||--o{ AGENT : "subagents, slots 1-3"
    FACTORY ||--o{ SKILL : library
    FACTORY ||--o{ CONNECTION : library
    FACTORY ||--o{ CHANNEL : triggers
    FACTORY ||--o{ SCHEDULE : triggers
    FACTORY ||--o{ TOOL : library
    AGENT ||--o{ AGENT_SKILL : attaches
    SKILL ||--o{ AGENT_SKILL : "attached to"
    AGENT ||--o{ AGENT_TOOL : attaches
    TOOL ||--o{ AGENT_TOOL : "attached to"
    AGENT ||--o{ AGENT_CONNECTION : attaches
    CONNECTION ||--o{ AGENT_CONNECTION : "attached to"
    CONNECTION ||--o| CONNECTION_CREDENTIAL : "signed in with"
    CONNECTION ||--o{ CONNECTION_SECRET : "API keys"
    FACTORY ||--o{ PLUGIN_SECRET : "sets env for plugins"
    FACTORY ||--o{ TOOL_GATE : "approvals per tool"

    USER {
        string id PK "Better Auth's"
        string name
        string email "unique"
    }
    FACTORY {
        string id PK "cuid"
        string ownerId FK "null only before accounts"
        string name
        datetime createdAt
        datetime updatedAt
    }
    AGENT {
        string id PK
        string factoryId FK
        int slot "0 orchestrator, 1-3 subagent; unique per factory"
        string name "orchestrator's is the factory name"
        string description "subagents: when to delegate"
        string model "AI Gateway id"
        string instructions
        string[] plugins "plugin catalog ids"
        float y "lane position; orchestrator ignores it"
    }
    SKILL {
        string id PK
        string factoryId FK
        string name "slug, unique per factory"
        string description "when to load it"
        string content "markdown"
        datetime updatedAt
    }
    CONNECTION {
        string id PK
        string factoryId FK
        string name "eve connection name: a-z, 0-9, dashes; unique per factory"
        string url "https only; empty for a service"
        string service "service id such as gmail; null for an MCP server"
        json headers "sent with each request; ${NAME} is an API key; set on create"
    }
    CONNECTION_SECRET {
        string connectionId PK, FK
        string name PK "a placeholder in the connection's headers"
        string encrypted "AES-256-GCM, v1.iv.tag.ciphertext"
        datetime updatedAt
    }
    CONNECTION_CREDENTIAL {
        string connectionId PK, FK
        string method "vercel-connect | client-metadata | dynamic-registration | google"
        string serverUrl "the URL it signed in to; tokens go nowhere else"
        string connector "Vercel Connect connector id, nullable"
        string encrypted "own-OAuth tokens and client, AES-256-GCM, nullable"
        datetime expiresAt "access token, nullable"
        boolean needsReconnect "the server rejected a refresh"
        datetime signedInAt
    }
    REGISTERED_CLIENT {
        string issuer PK
        string redirectUri PK
        string clientId
        string encryptedSecret "nullable"
        string authMethod
        datetime createdAt
    }
    AGENT_SKILL {
        string agentId PK, FK
        string skillId PK, FK
    }
    AGENT_TOOL {
        string agentId PK, FK
        string toolId PK, FK
    }
    AGENT_CONNECTION {
        string agentId PK, FK
        string connectionId PK, FK
    }
    CHANNEL {
        string id PK
        string factoryId FK
        string kind "web, discord, telegram; unique per factory"
        boolean enabled
        float y
        string placeId "where a bot channel answers; unique per kind"
        string linkCode "one-time, until linkCodeExpiresAt"
    }
    SCHEDULE {
        string id PK
        string factoryId FK
        string name
        string cron
        string task "prompt sent to the orchestrator"
        boolean enabled
        float y
    }
    TOOL {
        string id PK
        string factoryId FK
        string template "catalog template it runs"
        string name "what the model calls; slug, unique per factory"
        string description "empty uses the template's"
        string model "AI Gateway id; empty uses the template's"
    }
    TOOL_GATE {
        string factoryId PK, FK
        string toolKey PK "tool id, plugin tool name, or connectionId:tool"
        string run "never, once, always, auto"
        string criterion "what auto checks"
        string result "never, always"
    }
    PLUGIN_SECRET {
        string factoryId PK, FK
        string pluginId PK
        string name PK "env var the plugin declares"
        string encrypted "AES-256-GCM, v1.iv.tag.ciphertext"
        datetime updatedAt
    }
```

- **Deletes:** deleting a factory cascades to everything. Deleting an agent, skill, tool, or connection cascades to its attachment rows only (and a connection's credential and API keys). Gates are keyed by string, so deleting a tool or connection drops its gates by hand.
- **Positions:** only `y` is stored. The lane fixes `x`, and the orchestrator is always at the origin.
- **Saving:** each entity saves on its own through an upsert server action (`saveAgent`, `saveSkill`, …, `deleteItem`), 600ms after its last edit. The builder generates IDs, so new items show up instantly. Next.js runs a client's actions in order, so a create always lands before an attach. An agent's save replaces its attachments with only this factory's items.
- **Library scope:** items belong to one factory.
- **Channel links:** `placeId` is where a bot channel answers. `linkCode` and `linkCodeExpiresAt` hold the code that links it, cleared once it's used. See [Bot channels](#bot-channels).

### Tool templates (code)
`packages/factory/src/prebuilt-tools.ts` holds each template's summary, picker group, default description, and, for a template that calls a model, the AI Gateway model type and default model. Each library `Tool` picks a template and can change its name, description, and model in the inspector. The code itself is fixed.

| Template | Backed by | Model | Notes |
|---|---|---|---|
| `decide` | our `defineTool` calling `decide` from `eve/ai` | evaluation, default `typesafe-ai/jev` | Typed boolean/choice/score questions about text; returns answers with probabilities. Evaluation models only run in tools like this. They return no text, so the agent model picker leaves them out. |
| `generate_image` | our `defineTool` calling `generateImage` | image, default `openai/gpt-image-2` | Text to image, or edits with up to 4 sandbox images as references. Saves to `/workspace/out/` and shows the model each image up to 3 MiB. |
| `generate_video` | our `defineTool` calling `experimental_generateVideo` | video, default `google/veo-3.1-fast-generate-001` | Text to video, or a sandbox image as the first frame. Up to 15 seconds. Saves to `/workspace/out/` and returns the path; the model can't watch it. Runs inside the model step and waits up to 10 minutes. |

Web search and fetch come from the Web Search plugin, not tool templates; see [Plugins](#plugins).

**Generated files** go to the sandbox, so other tools can use them: the image plugin can edit an image, and `generate_video` can animate one. Names carry a time suffix, so a later call never overwrites an earlier one. The person can't see them yet, because the chat renders no files.

**Library tools.** A `Tool` row runs its template's code under its own name. The model calls it by `name`. Agents attach it by `id` (`AgentTool`), and its gate is keyed by `id`, so a rename keeps both. The inspector's Duplicate button copies a tool with its settings and gate. Names can't take a plugin tool name or `subagent_N`, which eve also uses for tool names. `loadFactoryConfig` fills in the template's defaults, and a plain tool gets its description and model when it's defined for the turn. A tool with result review spreads the template's shared reviewed workflow tool, which keeps eve's brand and compiled entry point, and sets its description and an approval that reads the tool's gate. A workflow can't close over settings, so its step looks up the model with `loadToolModel(factoryId, ctx.toolName)`. Migration `library_tools` turned each old copy into a row with the same id, and each prebuilt tool a factory used, configured, or gated into a row named after it.

**Tool gates.** `ToolGate` sets each tool's approvals, keyed by library tool id, plugin tool name, or `connectionId:tool`. `run` gates the call before it starts: `never` runs it, `once`/`always` ask a person, and `auto` uses eve's `auto()` decision model (Jev). With an empty `criterion`, `auto` is eve's built-in risk review. With one, the criterion replaces it as `auto({ instructions, criteria })`: a call that clearly meets it runs, and anything else asks a person. eve's `auto()` can't deny on its own, and we don't override that. `result` (library tools only) has a person accept the output.

### Compiled: what the runtime reads
`loadFactoryConfig` runs one Prisma query (agents → attached skills, tools, and connections) and returns one `AgentConfig` per agent. Each dynamic file picks its agent by slot. There's no graph walking or name deduplication, because the schema already guarantees those rules. The only filtering left drops unknown tools and MCP URLs that fail the safety check.

```mermaid
classDiagram
    class AgentConfig {
        int slot, 0 orchestrator
        string name
        string description
        string model
        string instructions
        Skill[] skills
        Tool[] tools
        PluginId[] plugins
        Mcp[] mcps
        Service[] services
    }
    class Skill {
        string name
        string description
        string content
    }
    class Mcp {
        string name
        string url, https only
        number signedInAt, null when not signed in
    }
    class Service {
        string id, the connection's
        string name, prefixes its tool names
        ServiceId service
        string[] allowedTools, null for all
    }
    class Tool {
        string id, also its gate key
        string name, what the model calls
        PrebuiltTool template
        string description, template default filled in
        string model, null for templates without one
    }
    class PrebuiltTool {
        <<enumeration>>
        decide
        generate_image
        generate_video
    }
    AgentConfig *-- Skill
    AgentConfig *-- Mcp
    AgentConfig *-- Service
    AgentConfig *-- Tool
    Tool --> PrebuiltTool
```

### Request flow
```mermaid
flowchart TD
    B["<b>apps/web</b> builder<br/>server actions per edit"]
    DB[("<b>Postgres</b><br/>Factory, Agent, Skill, Connection,<br/>Channel, Schedule")]
    Chat["<b>apps/web</b> chat on the orchestrator<br/>sends x-foundry-factory header"]
    CH["<b>agent/channels/eve.ts</b><br/>onMessage verifies the factory"]
    S["<b>eve session</b><br/>auth.initiator.attributes.factoryId"]
    D["<b>agent defineDynamic files</b><br/>run before every model call"]
    L["<b>packages/factory</b><br/>loadFactoryConfig"]
    E["<b>eve definitions</b><br/>model, instructions, skills, tools,<br/>connections, subagent_1..3"]

    B -- "saveAgent, saveSkill, …" --> DB
    DB -- "page load" --> B
    Chat --> CH
    CH -- "pins factoryId" --> S
    S --> D
    D -- "ctx.memo, once per turn" --> L
    L -- "one query" --> DB
    D --> E
```

### Runtime mapping
Each agent's config is read by the files for its slot: the root `agent/` files for slot 0, and `agent/subagents/subagent_N/` for slot N.

| Compiled field | eve file | eve definition |
|---|---|---|
| orchestrator `model` | `agent/agent.ts` | dynamic `model` |
| `instructions` | `instructions/factory.ts` | `defineInstructions` (system role) |
| `skills[]` | `skills/factory.ts` | map of `defineSkill` |
| `tools[]` | `tools/factory.ts` | map of eve built-in tools |
| `mcps[]` | `tools/factory.ts` | deferred `defineTool` per allowed server tool, named `<connection>__<tool>`, listed once per turn |
| `services[]` | `tools/factory.ts` | `defineTool` per allowed service tool, named `<connection>__<tool>` |
| subagent `name`, `description`, `model` | `subagents/subagent_N/agent.ts` | `defineAgent`, or `null` when the slot is empty |
| `Channel.placeId`, `Channel.enabled` | `channels/discord.ts`, `telegram.ts` | message hooks pin the linked factory, and drop messages for disabled channels |
| `Schedule` rows (planned) | `defineDynamicSchedules` | sends `task` to the orchestrator |

Session state, which eve keeps:
- `auth.initiator.attributes.factoryId` is set once by the first message's `onMessage`. Subagent sessions inherit it.
- The memo key is `["factory", factoryId, turnId]`, so each turn queries Postgres once.
- Conversation history lives in eve's workflow store, not in Postgres. A `Chat` table can be added later for titles and listing.

### Planned additions
- Settings for MCP connections whose URL needs them (see [Connection patterns](#connection-patterns)).
- Per-user connection sign-ins: the Connect subject becomes the user, and chat sign-in through eve's interactive authorization can sit on the same storage.
- `Usage` (factory, agent, model, tokens per turn), for quotas and billing.
- `FactoryVersion` (immutable snapshots) if sessions need to stay on the config they started with.

## Development
### Setup
- **Postgres:** Neon Postgres `foundry-dev` (iad1, free plan), provisioned through the Vercel Marketplace and connected to the `eve-foundry` project's Development environment. `vercel env pull .env.local` writes `DATABASE_URL` (pooled, used by the app) and `DATABASE_URL_UNPOOLED` (direct, used by `prisma migrate` and the tests' `foundry_test` database) into the root `.env.local`. `apps/web/.env.local` is a symlink to it. Both are gitignored, so recreate them on a new machine.
- **Commands:** `npm install`, then `npm run db:migrate` (migrates and regenerates the Prisma client), then `npm run dev:web` (Next.js plus the eve agent). Pick a free port with `-p`; 3123 is taken by an unrelated server on this machine.
- **`FOUNDRY_SECRETS_KEY`:** in `.env.local`, 32 random bytes in base64 (`openssl rand -base64 32`). Needed in every environment; changing it makes stored plugin secrets unreadable.
- **`BETTER_AUTH_SECRET`:** signs account session cookies, also `openssl rand -base64 32`. Required in production and preview; optional locally. Changing it signs everyone out.
- **Google sign-in (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`):** Without them, service connections can be added but not signed in to. Set them up once in a Google Cloud project:
  1. Turn on the Gmail, Google Calendar, and Google Sheets APIs.
  2. Set up the OAuth consent screen: External, Foundry's name, privacy policy, and domain. Add the scopes under [Services](#services).
  3. Create a "Web application" OAuth client. Add each origin's `<origin>/oauth/callback` as a redirect URI, such as `http://localhost:3000/oauth/callback` and the production URL. They must match exactly, port included.
  4. Put the client id and secret in `.env.local` and in the Vercel project's env.
  5. Add test users while the app is in testing, or publish it and send it for verification.
- **Model credential:** none is set up. Every chat turn fails at the model call until you add `AI_GATEWAY_API_KEY` to `.env.local` or run `/login` in `npx eve dev`. The model IDs in `MODELS` haven't been checked against AI Gateway.
- **Docs:** read the eve docs in `node_modules/eve/docs/` before writing eve code. Next.js 16 is newer than most training data, so check `node_modules/next/dist/docs/` too.

### Known issues
- **Lint is broken:** the root uses TypeScript 7, and typescript-eslint only supports versions below 6.1, while `apps/web` uses TS 5.9. Typecheck and build still pass (`npx tsc --noEmit` in the root and in `apps/web`; run `next typegen` first if route types are missing). The fix is to choose one TypeScript version for the whole repo.
- **Prisma install scripts:** npm 11 warns that they aren't in allowScripts. Generation and migration work anyway.
- **Prisma 7:** `migrate dev` doesn't regenerate the client; the `migrate` script runs `prisma generate` afterwards.
- **Unsaved edits on leave:** edits made less than 600ms before leaving the page are lost, because pending saves aren't flushed. A failed save shows "Save failed" until reload.
- **No automated tests:** everything was checked by hand in headless Chrome and with SQL queries. The tenant-scoped loader and the save actions should get tests first.
- **Git:** nothing after eve's initial commit has been committed.
- **Connection sign-ins aren't per user:** each connection has one sign-in that every chat and schedule in its factory uses. That's acceptable while each factory has one owner.
- **A session id is the only lock on a conversation:** eve doesn't check who may use a session. `onMessage` checks the factory a message names, but a follow-up or stream for someone else's session id would still be accepted. Ids are random and stay in the browser that made them. Closing this needs a session-to-owner record checked in route auth.
- **Signed-out chat in `next dev`:** `localDev()` accepts browser requests on a dev server, so locally a signed-out browser can chat with any factory. Production rejects them.
- **Sign-in rate limits are per instance:** Better Auth counts attempts in memory, so each serverless instance counts on its own. `rateLimit.storage: "database"` would share the count.
- **Google sign-in tested with a stubbed Google only:** the consent URL, code exchange, refresh, rejected refresh, partial grants, and every tool's request were checked against a stubbed Google (one-off script, not checked in). No real Google app exists yet.
- **Sign-in tested with a fake server only:** discovery ran against the real catalog servers. The callback, storage, and refresh lock were tested against a stubbed OAuth server (one-off script, not checked in). Neither the Connect path nor a real consent screen has been tried, because the repo isn't `vercel link`ed and needs a person to approve.

### Gotchas learned
- **Dynamic tools:** they must return `defineTool` values. Provider tools such as `webSearch()` fail the turn with `DefinitionFailedError`.
- **Subagent auth:** subagent sessions inherit the parent's `auth.initiator`, so `factoryId` reaches the subagent slots.
- **React Flow sizes:** the canvas is controlled and its nodes are rebuilt from state on every render. Measured sizes are kept in their own state and passed back as `measured`, or nodes stay hidden. Position changes only update `y`, which keeps cards in their lanes.
- **Save order:** Next.js runs a client's server actions one at a time. The builder relies on that order, for example so a skill is created before an agent save attaches it.
- **Base prompt:** the root `agent/instructions.md` is a short Foundry base prompt. Each factory's orchestrator instructions are added on top through `agent/instructions/factory.ts`.

### State and next steps
- **Test data:** the database has one test factory, "Support Desk", with a web channel, a schedule, a connection whose localhost URL is filtered out, and the Web Search plugin on the orchestrator.
- **Likely next work, roughly by value:**
  1. A model credential, then a real end-to-end chat that includes delegating to a subagent.
  2. Rendering approvals and questions in the chat, and the files tools save in the sandbox.
  3. Wiring schedules (`defineDynamicSchedules`).
  4. DNS-rebinding protection.
  5. Tests for `loadFactoryConfig` and the save actions.
  6. Fixing lint.

## Sandboxes
Each session gets its own Vercel Sandbox (`agent/sandbox.ts`), in production and on localhost, opened with a network policy that allows only Ubuntu's apt mirrors, PyPI, and npm. A declared subagent falls back to eve's default sandbox, which has network access, never to the root's, so each helper slot re-exports the root's sandbox file and gets its own sandbox set up the same way. Model-written code can install programs and Python and JavaScript packages, but can't reach the rest of the internet. Existing sessions keep the policy their sandbox opened with. The build's `prepare` has network access and bakes in every plugin's packages plus a Python venv (`CODE_PYTHON_PACKAGES`). Running it locally needs a linked Vercel project.

We wrap sandbox capabilities in tools. There's no general `bash`: the agent starts only programs a plugin allows, or runs a script through `run_code`.

### Running code
Every agent has `run_code` and its `running_code` skill (`packages/factory/src/code.ts`), so it can always work on data too big to read. `agent/lib/run-code.ts` writes the script to `/workspace/.code/` and runs it with the venv's Python or with Node as an ES module. Scripts install what they need with `pip`, `npm`, and `sudo apt-get`, run from the script. npm packages go in `/workspace/node_modules`, where scripts in `/workspace/.code/` find them. Files persist between calls; nothing else does. `show` returns images it made, like a CLI's. It never asks for approval: it reaches only package mirrors and only touches sandbox files. `run_code` is a reserved name for library tools.

### Long results
Like pi, the model sees at most 2000 lines or 50KB of a tool result (`agent/lib/long-results.ts`).
- **Data** (service, MCP, and browser tools) keeps its start. The full result is saved to `/workspace/.results/<tool>-<callId>.json`, and the cut result names the file and points at `run_code`. If saving fails, the model is told to ask for less.
- **Command output** (`run_code`, plugin CLIs) keeps its end, where errors land, and is always saved, since the command already ran in the sandbox.
- **Not covered:** `web_search` and `web_fetch` (eve already caps fetches, and search returns 10 short results), and the reviewed (result-approval) workflow versions of library tools.

### MCP tools
eve's MCP connections have no hook for a tool's result, so `agent/lib/mcp-tools.ts` replaces them with our own tools. Each turn it lists every visible server's tools (`packages/factory/src/mcp.ts`, a small Streamable HTTP client the builder also uses) and makes one deferred `defineTool` per allowed tool, named `<connection>__<tool>` and gated by `connectionId:tool` like service tools. Deferred tools aren't named in context, so the agent's instructions list its connections and point at `eve__search`. A server that can't list its tools becomes one tool under the connection's name that explains why.

### Plugins
A plugin bundles tools, such as sandbox CLIs, with the skills that teach an agent to use them. It's one library item: dragging it onto an agent attaches all of it, and the library row expands to show what's inside.

- **Catalog:** `packages/factory/src/plugins.ts`, in code like tool templates. `Agent.plugins` stores the ids. Today: `web_search` (Web Search) and `browser` (see [Browser](#browser)). No plugin brings a sandbox CLI right now, but the CLI support below stays for the next one. None needs credentials yet.
- **Install:** `agent/sandbox.ts` installs every plugin's apt packages in the snapshot's `prepare`, so sessions start with them. Adding a plugin means a rebuild.
- **Tools:** each CLI becomes one `defineTool` (`agent/lib/plugins/cli.ts`). It takes `command: string[]`, checks the program against the CLI's allow list, and single-quotes every argument, so there's no shell to escape into. `show` returns output images to the model.
- **Web Search:** `web_search` (our `defineTool` running AI Gateway's Exa search; a small fixed model, `openai/gpt-5.4-nano`, makes one forced call and the tool returns the raw results: title, URL, date, excerpts; filters `domains`, `category`, `since`) and eve's `web_fetch`. Both run in the agent, outside the sandbox. Like other plugin tools, they can pause before they run but can't review results.
- **Skills:** added after the factory's own skills, so a plugin skill wins a name clash.
- **Gates:** keyed by tool name (`web_search`). Only "before it runs" for now; result review needs a top-level workflow tool per CLI.
- **Inspector:** clicking a plugin lists each tool exactly as the model gets it: description, inputs, allowed programs, packages. One source, `cliToolSpec`, feeds both the tool and the panel.
- **Credentials:** a plugin declares the env vars its CLIs read (`env`), so any auth style fits.
  - **Stored** per factory in Postgres (`PluginSecret`), so schedules work without sign-in. AES-256-GCM under `FOUNDRY_SECRETS_KEY` (`packages/factory/src/secrets.ts`), bound to factory/plugin/name. No external vault.
  - **Trade-off:** env + DB leak = everything leaks; no audit; rotation needs a re-encrypt (`v1.` prefix). Upgrade path: KMS via Vercel OIDC inside `secrets.ts`. Vercel env vars ruled out (shared, deploy-time, size-limited).
  - **Flow:** builder is write-only (sees names, never values). Each call loads fresh, passes env to that command only, redacts values in output, fails naming any missing var.
  - **Per CLI:** prefer Vercel Connect where supported (`gh`; `principalType: "app"` for schedules). Block leaky subcommands (`auth`, `config`, `alias`, `extension`). Never run the CLI's own login.
  - **Later:** a CLI that needs the network would need a per-domain allow rule with a header transform. That opens the domain to `run_code` too, so it needs its own decision.
- **Not built yet:** returning output files to the person in the chat (it renders no files today), and live Homebrew search for long-tail CLIs, installed on first use.

### Browser
The opt-in `browser` plugin is the one exception to the offline sandbox. Its tools are eve's agent-browser tools, renamed `browser_<tool>` (`agent/lib/plugins/browser.ts`), and they run in a second Vercel Sandbox per session with full internet access, not in the session's own. Each browser sandbox starts from a snapshot with Chromium installed, which the first call after an agent-browser upgrade builds in a minute or two. It shuts down after 15 minutes without a call, and open pages go with it. Nothing crosses from the offline sandbox into the browser, so websites only see what the model types into the tools. Screenshots come back as images, and long results are saved in the offline sandbox for `run_code`. The page-JavaScript tool is left out. Prompt injection can still trick the model into typing in data from connections or the conversation. So the plugin shows a warning, the builder asks before adding it to an agent, and each tool can be gated. Browser sandboxes aren't stopped when a turn ends or deleted when a session ends yet.

## Monetization
Hosted version is free. We'll try to monetize on tokens. We WILL provide bring-your-own API key, but recommend against it for the legitimate reason that you'll lock yourself in to less model selection, meaning you can't easily optimize model use for specific use cases