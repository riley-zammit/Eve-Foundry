# 08: `/oauth/start` and `/oauth/callback`

**Goal:** The callback can't be forged. Only the browser that started a sign-in, within 10 minutes, with the matching `state`, gets a credential stored, and only on the connection it started from.

**Time:** 15–20 min. **Depends on:** 07 (`test/oauth-server.ts`).

## Ground rules

- Call the Next route handlers directly with a real `NextRequest` and assert on the `Response` and the database. No port, no Supertest (there is no server to bind).
- Mock nothing but the fake server (MSW) and `Date` (`vi.useFakeTimers({ toFake: ["Date"] })`; faking all timers hangs pg).
- 4-space indent. No single-line ifs. One step per statement.

## Read first

- `apps/web/app/oauth/start/route.ts`, `apps/web/app/oauth/callback/route.ts`, `apps/web/app/oauth/sign-in.ts`
- `packages/factory/src/auth/index.ts`: `completeSignIn` and every `throw` in it
- `test/accounts.ts` (`signUpWithCookie`, `browserHeaders`), `test/oauth-server.ts`

## Build

`apps/web/app/oauth/oauth.test.ts`.

Helpers inside the file:

- `startRequest(cookie, factoryId, connectionId)` → `new NextRequest("http://localhost:3000/oauth/start?factory=...&connection=...", { headers: browserHeaders(cookie) })`
- `callbackRequest(pendingCookieHeader, params)` → `NextRequest` to `/oauth/callback?code=...&state=...&iss=...` with the `cookie` header
- `pendingFromStart(response)`: pulls the `foundry-sign-in-<state>` cookie and the `state` from the redirect `Location`.

Seed: Ada (owner) with factory A and a connection at `MCP_URL`; Grace with factory B.

### Start

- Grace → A's connection: 200 HTML containing "account that owns this factory", no `set-cookie`.
- Signed out: same.
- Ada: 302 to the fake issuer's authorization endpoint; `Location` has `code_challenge_method=S256`, `state`, `redirect_uri=http://localhost:3000/oauth/callback`. `set-cookie` has `HttpOnly`, `Path=/oauth/callback`, `Max-Age=600`, `SameSite=Lax`.

### Callback, happy path

- Start as Ada, then callback with the cookie, the same `state`, `code=abc`, `iss=ISSUER`.
- 200 HTML containing `"foundry:sign-in"` and the connection id; `set-cookie` clears the pending cookie (`Max-Age=0`).
- One `ConnectionCredential` for A's connection, `serverUrl === MCP_URL`, stored tokens do not contain `at-1` or `rt-1` in plaintext. `hits.token === 1`.

### Callback, rejections

Each returns 200 HTML with an error paragraph (the page is always 200; assert on text), **no** `BroadcastChannel` script payload (`const message = null;`), and zero credential rows:

- no cookie
- cookie value with one character changed
- `state` from a different start (cookie name won't match)
- 11 minutes later (`vi.setSystemTime`)
- `iss` of `https://evil.example.test`
- `error=access_denied` and no code
- connection URL changed with Prisma between start and callback

## Verify

```sh
npx vitest run apps/web/app/oauth/oauth.test.ts
```

## Don't

- Don't test token refresh or sign-out; chunk 09.
- Don't test Google or Vercel Connect paths.
