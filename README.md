# Foundry

A visual builder for teams of AI agents, built on [eve](https://eve.dev). No code needed: you design the team on a canvas and chat with it right away.

![Foundry builder](docs/screenshot.png)

## What you can do

- **Build a team of agents.** A lead agent takes every request and hands work to up to three helper agents.
- **Choose each agent's AI model and instructions**, including models from OpenAI, Anthropic, and Google. Instructions are written in plain language.
- **Teach skills.** Write down know-how once, like "how we reply to support tickets", and give it to any agent.
- **Give agents abilities.** They can search the web, read pages, run Python and JavaScript to analyze data, create images and short videos, and edit images and video. Code runs in a sandbox with no internet access. The opt-in Browser plugin drives a real browser in a separate sandbox that does have internet access.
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

Discord and Telegram each run on one Foundry bot shared by every factory (`agent/channels/`). Anyone can add these bots themselves, so there's no install flow to build. Slack and Teams need one per workspace, so they're left out for now. [Vercel Connect](https://vercel.com/docs/connect) holds each bot's credentials, so a deployment needs a linked Vercel project. Set up each platform once, with `DISCORD_BOT_TOKEN` and `TELEGRAM_BOT_TOKEN` exported in your shell (setup doesn't read `.env.local`):

```bash
mv agent/channels/discord.ts agent/channels/telegram.ts /tmp/   # setup won't write over them
eve add channel/discord --skip-install    # choose the slash command, named ask
eve add channel/telegram --skip-install   # connector names are unique per team, e.g. foundry-telegram
mv /tmp/discord.ts /tmp/telegram.ts agent/channels/             # keep Foundry's routing hooks
```

Setup writes its own channel files, so put Foundry's back afterward. If setup named a connector other than the one in the file, like `discord/foundry`, put its name in the file's `connect…Credentials(...)` call. Then deploy.

Set these in the Vercel project:

- `DISCORD_INSTALL_URL`: the bot install URL that setup prints. The builder links to it.
- `TELEGRAM_BOT_USERNAME`: the bot's username, without `@`. The builder's link opens a chat with it, and the Telegram channel needs it to notice mentions in groups.

To link a factory, select its channel in the builder, choose **Get a link code**, add the bot, and send the code from the place it should answer. Each server or chat answers as one factory.

## Deploy

```bash
npm run deploy
```

Set `BETTER_AUTH_SECRET` in the Vercel project's Production and Preview environments first. People then sign up on the deployment, and the builder's chat accepts their session. See the [eve deployment docs](https://eve.dev/docs/guides/deployment/vercel) for authentication and environment variables.
