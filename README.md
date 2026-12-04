# Foundry

A visual builder for teams of AI agents, built on [eve](https://eve.dev). No code needed: you design the team on a canvas and chat with it right away.

![Foundry builder](docs/screenshot.png)

## What you can do

- **Build a team of agents.** A lead agent takes every request and hands work to up to three helper agents.
- **Choose each agent's AI model and instructions**, including models from OpenAI, Anthropic, and Google. Instructions are written in plain language.
- **Teach skills.** Write down know-how once, like "how we reply to support tickets", and give it to any agent.
- **Give agents abilities.** They can search the web, read pages, run Python and JavaScript to analyze data, create images and short videos, and edit images and video. Code runs in a sandbox that reaches only package mirrors, so it can install programs with apt-get and packages with pip and npm. The opt-in Browser plugin drives a real browser in a separate sandbox that does have internet access.
- **Connect your apps.** Sign in to Gmail, Google Calendar, Google Sheets, and hundreds of other services so agents can send emails, book meetings, and update spreadsheets.
- **Chat and tweak as you go.** Talk to your team from the builder. Changes save automatically and apply from the next message.
- **Keep your factories private.** Sign up with an email and password; only you can open, edit, or chat with your factories.
- **Keep sign-ins safe.** Passwords and sign-ins are encrypted, and agents never see them.
- **Export** a team's setup as a file.
- **Reach your agents from Discord and Telegram.** Link a server or chat to a factory with a code from the builder.
- **Coming soon:** run tasks on a schedule.

POC factory runs on one shared eve deployment. Recommend forking repo for production to create separate tenants. Factories are stored as data and built into an agent at runtime, so edits apply from the next message without a redeploy. See [architecture.md](architecture.md) for details.

## Layout

- `agent/`: the shared eve agent that runs every factory
- `apps/web`: the Next.js builder
- `packages/factory`: Prisma schema, database reads, secrets, accounts, and connection sign-in

## Getting started

The dev database is a Neon Postgres (`foundry-dev`) provisioned through the Vercel project, so `.env.local` comes from Vercel: link the project and pull it (see [Vercel](#vercel)). Without Vercel, add a `.env.local` at the root with:

```bash
DATABASE_URL=postgres://...
FOUNDRY_SECRETS_KEY=...
```

On Neon, `DATABASE_URL` is the pooled connection the app uses, and `DATABASE_URL_UNPOOLED` is the direct one that migrations and tests use.

`FOUNDRY_SECRETS_KEY` encrypts secrets stored in the database (plugin env values and OAuth tokens). Generate it once with `openssl rand -base64 32` and never change it, or stored secrets become unreadable.

`BETTER_AUTH_SECRET` signs account session cookies. It's optional locally, but production refuses to start without it. Generate it the same way; changing it signs everyone out.

The first person to sign up gets every factory made before accounts existed.

Models run through [Vercel AI Gateway](https://vercel.com/docs/ai-gateway). Either link a Vercel project (below) or add `AI_GATEWAY_API_KEY` to `.env.local`. Every chat also gets its own [Vercel Sandbox](https://vercel.com/docs/sandbox), on localhost too, which needs the linked project.

Then link it into `apps/web`, install, migrate, and start the builder:

```bash
ln -s ../../.env.local apps/web/.env.local
npm install
npm run db:migrate
npm run dev:web
```

To talk to the agent directly in eve's dev TUI, run `npm run dev`.

Run the tests with `npm test`. The first run creates a `foundry_test` database on the same Postgres server (the Neon dev project), and the tests empty it as they go.

## Vercel

Linking a Vercel project gives Foundry an OIDC token, which it uses for AI Gateway, Vercel Sandbox, and [Vercel Connect](https://vercel.com/docs/connect) sign-in to MCP servers. Without it, MCP sign-in falls back to Foundry's own OAuth, which only some servers support.

1. Link the project from the repo root: `npx vercel link`.
2. Add `FOUNDRY_SECRETS_KEY`, `BETTER_AUTH_SECRET`, and the Google variables below to the project's environment variables in the Vercel dashboard. The Neon integration sets `DATABASE_URL` and friends; it's connected to Development only, so production needs its own database.
3. Pull them, along with the OIDC token, into `.env.local`: `npx vercel env pull .env.local`. This overwrites the file, so keep every variable in Vercel.

The local OIDC token expires after about 12 hours. Run `vercel env pull` again when AI Gateway, the sandbox, or MCP sign-in starts failing.

## Google services

Gmail, Google Calendar, and Google Sheets connections sign in through your own Google OAuth app.

1. Create a project in the [Google Cloud console](https://console.cloud.google.com).
2. Enable the Gmail API, Google Calendar API, and Google Sheets API.
3. Set up the OAuth consent screen with these scopes:
    - `https://www.googleapis.com/auth/gmail.send`
    - `https://www.googleapis.com/auth/calendar.events`
    - `https://www.googleapis.com/auth/calendar.events.freebusy`
    - `https://www.googleapis.com/auth/spreadsheets`
4. While the app is in testing, add your Google account as a test user.
5. Create an OAuth client ID of type **Web application**. Add `<origin>/oauth/callback` as an authorized redirect URI for every place Foundry runs, like `http://localhost:3000/oauth/callback` and `https://your-app.vercel.app/oauth/callback`.
6. Add the client's credentials to `.env.local` (or Vercel):

```bash
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
```

Until Google verifies the app, sign-in shows an "unverified app" warning, is capped at 100 users, and expires after 7 days in testing mode.

## Channels

People can message a factory from Discord or Telegram. Each platform runs on one Foundry bot shared by every factory (`agent/channels/`). Anyone can add these bots themselves, so there's no install flow to build. Slack and Teams need one bot per workspace, so they're left out for now.

Connecting a channel takes two parts:

1. **Once per deployment, you set up the bots** and connect them to the agent (steps 1 to 5). [Vercel Connect](https://vercel.com/docs/connect) holds each bot's token and forwards its messages to the deployed agent.
2. **Each factory owner links a place** to their factory with a code from the builder. A place is a Discord server, a DM with the Discord bot, or a Telegram chat. See [Link a factory](#link-a-factory).

Before you start:

- Link the Vercel project and sign in to the Vercel CLI (see [Vercel](#vercel)). Setup creates the Connect connectors on the project's team.
- Connect forwards bot messages to the production deployment, never to localhost. Production reads its own database, so test links from the deployed builder. A code from your local builder lives in the dev database, and the bot won't find it.

### 1. Create the Discord bot

1. In the [Discord Developer Portal](https://discord.com/developers/applications), choose **New Application**. People see its name and icon, so call it something like "Foundry".
2. Under **Bot**, keep **Public Bot** on so anyone can add it. Choose **Reset Token** and copy the token.
3. Leave everything else. Setup sets the Interactions Endpoint URL, registers the slash command, and makes the install URL.

### 2. Create the Telegram bot

1. In Telegram, open [@BotFather](https://t.me/BotFather) and send `/newbot`.
2. Give it a display name, like "Foundry", and a username ending in `bot`, like `foundry_agents_bot`. The username becomes `TELEGRAM_BOT_USERNAME` in step 4.
3. Copy the token BotFather replies with.
4. Leave BotFather's defaults: groups allowed (`/setjoingroups`) and group privacy on (`/setprivacy`).

### 3. Connect the bots to the agent

Setup writes its own channel files and won't write over existing ones. Foundry's files hold its routing hooks, so move them aside, run setup, then put them back:

```bash
mv agent/channels/discord.ts agent/channels/telegram.ts /tmp/
eve add channel/discord --skip-install
eve add channel/telegram --skip-install
```

Answer the Discord setup like this:

- **How should people reach the agent in Discord?** A slash command. Foundry's Discord channel has no Gateway relay, so DMs and mentions wouldn't reach it.
- **Discord bot token:** the token from step 1. Paste it, or export `DISCORD_BOT_TOKEN` before running setup. Setup reads your shell, not `.env.local`.
- **Discord command name:** `ask`. The builder tells people to run `/ask`.
- **Discord command description:** up to 100 characters, like "Ask this server's Foundry factory".
- **Vercel project:** the linked Foundry project.

Setup ends by printing the **Discord bot install URL**. Copy it for step 4.

Answer the Telegram setup like this:

- **How would you like to configure Telegram?** Set up Vercel Connect.
- **Telegram bot token:** the token from step 2, pasted or exported as `TELEGRAM_BOT_TOKEN`.
- **Name your Telegram connector:** a name that's free on your Vercel team, like `foundry-telegram`. Connector names are unique per team, so the suggested one can clash with the Discord connector.

See which connector names setup used, then put Foundry's files back:

```bash
grep -h "Credentials(" agent/channels/discord.ts agent/channels/telegram.ts
mv /tmp/discord.ts /tmp/telegram.ts agent/channels/
```

Foundry's files use `discord/foundry` and `telegram/foundry-telegram`. If setup used another name, put it in that file's `connect…Credentials(...)` call. Neither token goes in `.env.local` or Vercel: Connect keeps them.

### 4. Set the environment variables and deploy

Add these to the Vercel project's Production environment, and to Development if you want the links in your local builder too:

- `DISCORD_INSTALL_URL`: the install URL from step 3, like `https://discord.com/oauth2/authorize?client_id=…&scope=bot%20applications.commands&permissions=3072`. The builder's **Add the bot to your Discord server** link opens it.
- `TELEGRAM_BOT_USERNAME`: the bot's username, without `@`. The builder's **Open a chat with the bot** link opens a chat with it, and the Telegram channel needs it to notice mentions and `/command@bot` in groups.

```bash
npx vercel env add DISCORD_INSTALL_URL production
npx vercel env add TELEGRAM_BOT_USERNAME production
npm run deploy
```

Without them, the builder still gives out codes, just without a link to add the bot.

### 5. Check the bots reach the agent

- **Discord:** open the install URL, pick a test server, and authorize. Run `/ask message: hi` in a channel. A new slash command can take up to an hour to show up.
- **Telegram:** open `https://t.me/<bot username>` and send `hi`.

Each bot should reply that the place isn't linked to a Foundry factory yet. That reply means the bot reaches the agent.

### Link a factory

In the builder:

1. Open the factory and choose **+ Channel** in the library. A channel card appears on the left of the canvas, feeding the orchestrator.
2. Select the card and pick **Discord** or **Telegram** under **Platform**. A factory has at most one channel per platform. Keep **Enabled** on.
3. Choose **Get a link code**. The code looks like `foundry-ab3cd4ef5g`. It works once, for an hour, and a new code replaces the last one.
4. Send the code from the place the factory should answer:
    - **Discord server:** follow **Add the bot to your Discord server**, pick the server, and authorize. You need Manage Server there. Then run `/ask message: <code>` in any channel the bot can see.
    - **Discord DM:** open a DM with the bot from the member list of a server you share, and run `/ask message: <code>`.
    - **Telegram private chat:** follow **Open a chat with the bot** and press **Start**. Telegram sends the code for you. You can also paste the code into the chat.
    - **Telegram group:** add the bot to the group (Add Members, then search its username), and send `/start@<bot username> <code>`.
5. The builder checks every few seconds. Once the bot gets the code, the channel shows where it answers, and the bot replies that it's connected.

After that, people message the factory like this, and every message goes to its orchestrator:

- **Discord:** `/ask message: <request>` in any channel of the server, or in the DM.
- **Telegram:** any message in a private chat. In a group, a command like `/ask@<bot username> <request>`, a reply to the bot, or an @mention. Telegram's group privacy only promises commands and replies to the bot, so if mentions go unanswered, make the bot a group admin.

To change a link:

- **Unlink** on the channel frees the place. Changing the channel's platform or deleting the channel unlinks it too.
- A channel answers in one place. Sending a new code from somewhere else moves it there.
- A place answers as one factory. To move it to another factory, unlink it in the first one.
- Turning **Enabled** off pauses the channel: the bot ignores messages from the place but keeps the link.

### Troubleshooting

- **"That link code doesn't work."** The code expired, was already used, or is for the other platform. Get a new one.
- **"This … is already linked to another factory."** Unlink it in that factory first.
- **"This … isn't linked to a Foundry factory yet."** The bot works. Send a link code from this place.
- **The builder keeps waiting for the code.** The bot looks codes up in production's database, so get the code from the deployed builder. In a Telegram group, use `/start@<bot username>`: plain `/start` only reaches the bot if it was the last bot to post there.
- **`/ask` doesn't show up in Discord.** A new global command can take up to an hour to appear.
- **The Discord bot doesn't post in a channel.** It needs View Channel and Send Messages there.
- **A Telegram group stopped answering.** A group that becomes a supergroup gets a new chat id. Link it again.
- **Nothing reaches the agent.** Check that the connector names in `agent/channels/` match the connectors in Vercel Connect, then deploy.

## Deploy

```bash
npm run deploy
```

Set `BETTER_AUTH_SECRET` in the Vercel project's Production and Preview environments first. People then sign up on the deployment, and the builder's chat accepts their session. See the [eve deployment docs](https://eve.dev/docs/guides/deployment/vercel) for authentication and environment variables.
