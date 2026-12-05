# Manual testing: connections and channels

A checklist for trying every connection sign-in method and every channel by hand. Tick each box as you go and note anything odd under it.

## Setup

- [ ] `npx vercel link` and `npx vercel env pull .env.local` (gives the OIDC token for AI Gateway, Sandbox, and Connect). Pull again if things start failing after ~12 hours.
- [ ] `.env.local` has `FOUNDRY_SECRETS_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
- [ ] The Google OAuth client lists `http://localhost:3000/oauth/callback` and the deployed `<origin>/oauth/callback` as redirect URIs, and your Google account is a test user.
- [ ] `npm run db:migrate`, then `npm run dev:web`.
- [ ] Sign up, create a test factory, and keep its builder chat open.
- [ ] For the deployed tests: `BETTER_AUTH_SECRET` is set in Production, `npm run deploy`, and sign up on the deployment too.

## Checks for every connection

Run these on each connection below unless it says otherwise:

1. **Add:** Library → Connection → "Add a connection", search for it, add it. It shows up in the library with its icon, summary, and tools.
2. **Attach:** drag it onto the orchestrator. Its tools are listed and can be turned on and off.
3. **Sign in / keys:** do the method-specific step below. The inspector shows the connection as ready, and the popup closes on its own.
4. **Read:** ask the chat for something read-only. The tool runs and the answer uses real data.
5. **Write + gate:** ask for a write. If the tool is set to ask first, the approval card shows up. Approve once and deny once, and check that each does the right thing.
6. **Subagent:** attach it to a subagent instead and have the orchestrator hand off a task that needs it.
7. **Sign out:** sign out (or clear the key) and ask again. The agent should say someone needs to sign in from the builder, not crash.
8. **Re-sign-in:** sign in again and the read works.
9. **Delete:** delete the connection. The agent no longer has its tools.

## Connections by auth type

### 1. Google services (Foundry's own Google app)

Sign-in: Google consent popup through `auth/google.ts`. Works on localhost.

- [ ] **Gmail:** `send_email` to yourself. It's a write, so it should ask first.
- [ ] **Google Sheets:** paste a sheet link, `read_range`, then `append_rows`.

Extra checks:
- [ ] On the consent screen, untick a scope. The sign-in should be refused with a clear message.
- [ ] Sign in with a different Google account than your usual one (account picker shows).
- [ ] Optional: Google Calendar `list_events` and `create_event`.

USER FEEDBACK:
we need instructions inline (on the right panel)
on how to create and configure your own google oauth app. as a user i
should be able to follow Foundry's instructinos to connect. that goes
for ALL connections

### 2. MCP OAuth through Vercel Connect

The default for any MCP server when the OIDC token is present. Works on localhost and deployed.

- [ ] **Linear:** list my issues, then create an issue in a test team.
- [ ] **Notion:** search a page, then create a page in a test workspace.

Extra checks:
- [ ] The dev server log has no "Vercel Connect can't sign in" line, so Connect really ran it.
- [ ] Delete the connection and check the grant is gone in Connect (its revoke ran).
- [ ] Repeat one of them on the deployment.

### 3. MCP OAuth with dynamic registration (Foundry's own client)

Connect is tried first, so you have to turn it off to reach this. Comment out `VERCEL_OIDC_TOKEN` in `.env.local` and restart `dev:web`. The log should say "Vercel Connect can't sign in to …, so Foundry will". After signing in, put the token back and restart so chat (sandbox, gateway) works. The stored sign-in keeps working without Connect.

- [ ] **Stripe** (test mode): list customers, then create a test customer.
- [ ] **Supabase:** list projects, then run a read-only SQL query.

Both don't accept client metadata documents, so they always register dynamically.

Extra checks:
- [ ] Sign in to a second connection on the same server. It reuses the cached `RegisteredClient` rather than registering again.
- [ ] Leave the chat idle until the access token expires (or set `expiresAt` in the past in the DB). The next call refreshes on its own.

USER FEEDBACK: How is a user supposed to use Foundry with only one at a time? we need both live.

### 4. MCP OAuth with a client metadata document

Deployed only: the auth server has to fetch `<origin>/oauth/client-metadata.json` over public https.

- [ ] Open `<deployed origin>/oauth/client-metadata.json` and check it's valid JSON with the right redirect URI.
- [ ] **Neon** and **Vercel** both support client metadata documents.

⚠️ Today this path is close to unreachable. On Vercel the OIDC token is always there, so Connect runs the sign-in unless it refuses the server. There's no switch to force this path. Treat this section as "check the document is served" until there's a way to skip Connect.

USER FEEDBACK: Maybe we get rid of this path?

### 5. API key in a header

These come from plugins, not from "Add a connection". PostHog's ClawHub key version is replaced by Connect's OAuth version in the catalog. Library → "Add a plugin", add the plugin, and its connection appears with an **API keys** section.

- [ ] **GitHub** plugin (`Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}`): use a fine-grained PAT on a test repo. List issues, then open one.
- [ ] **PagerDuty** plugin (`Token token=${PAGERDUTY_API_KEY}`): use a free-trial account. List incidents, then create a test incident.

Extra checks:
- [ ] The builder only shows that a key is set, never its value (reload and check).
- [ ] A wrong key makes a clear error in chat, not a hang.
- [ ] Change the connection's URL. The warning shows, and saving clears the keys.
- [ ] Optional: **TinyFish** (`${TINYFISH_API_KEY:-}`) uses the empty default while the key is unset.

### 6. No auth

- [ ] **DeepWiki:** ask about a public GitHub repo's architecture.
- [ ] **Context7:** ask for the current docs of a library.

Extra checks:
- [ ] No sign-in button or API keys section shows.
- [ ] Long results get handled (DeepWiki answers are big).

## Connection edge cases

- [ ] **Custom URL:** "Add a connection" → "Custom URL", paste `https://mcp.globalping.dev/mcp`. Sign-in is discovered from the server's 401.
- [ ] **Blocked URL:** paste `http://localhost:5000/mcp` and `https://127.0.0.1/mcp`. Both show "Needs a public https URL", and agents skip them.
- [ ] **OAuth with client hints:** Granola or Luma. Expected to fail cleanly if the server only accepts Claude's client. Check the error is readable.
- [ ] **Plugin with a service-named server:** add a marketplace plugin that declares `gmail`. It becomes a Gmail service connection, not a broken MCP one.
- [ ] **Two connections, one gate each:** the approval card names the right connection and tool.

## Channels

### Web (builder chat)

- [ ] **Localhost:** chat works, tool calls and approvals show in the chat, and edits in the builder apply from the next message.
- [ ] **Deployed:** same as above.
- [ ] **Isolation:** sign in as a second account and try the first account's factory URL. It should 404.

### Discord and Telegram

Deployed only: Connect forwards bot messages to production, and link codes live in production's database. The bots need to be set up first (README → Channels, steps 1–5). Check that before starting.

- [ ] Both bots answer "isn't linked to a Foundry factory yet" when you message them unlinked.

**Discord**
- [ ] **Server:** + Channel → Discord → "Get a link code", add the bot to a test server, run `/ask message: <code>`. The builder shows the server, and the bot confirms.
- [ ] `/ask message: <request>` gets an answer from the orchestrator, including a tool call.
- [ ] **DM:** unlink, get a new code, DM the bot `/ask message: <code>`, then ask something.

**Telegram**
- [ ] **Private chat:** "Open a chat with the bot" → Start. The code is sent for you, and the link shows in the builder.
- [ ] Plain messages get answers.
- [ ] **Group:** add the bot to a group and send `/start@<bot> <code>`. Check that `/ask@<bot> …`, a reply to the bot, and an @mention each get an answer.

**Link lifecycle** (on either platform)
- [ ] A used or expired code, or one for the other platform, gets "That link code doesn't work."
- [ ] A new code replaces the old one, and the old one stops working.
- [ ] Linking a place that's already on another factory gets "already linked to another factory".
- [ ] Sending a code from a new place moves the channel there.
- [ ] Turning **Enabled** off: the bot ignores messages but the link stays. Turning it on again works.
- [ ] **Unlink**, changing the platform, and deleting the channel each free the place.
- [ ] A gated tool from Discord or Telegram: check what happens to the approval (the card only exists in the builder).
