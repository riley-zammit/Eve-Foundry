# 09: `connectionToken` refresh, race, and revocation

**Goal:** Tokens go only to the URL that earned them, refresh exactly once under concurrency, and a revoked grant flips the connection to "needs reconnect" instead of looping.

**Time:** 15 min. **Depends on:** 07.

## Ground rules

- Real database. MSW fake server only. Fake `Date` only when needed.
- 4-space indent. No single-line ifs. One step per statement.

## Read first

- `packages/factory/src/auth/index.ts`: `connectionToken`, `forgetConnectionToken`, `signOut`, `NotSignedInError`, the row lock (search for `FOR UPDATE` or `$transaction`)
- `packages/factory/src/auth/oauth.ts`: `refreshOAuth`
- `test/seed.ts` (`signedIn: true` writes a credential), `test/oauth-server.ts` (`options.rotate`, `rt-revoked`)

## Build

`packages/factory/src/auth/token.test.ts`.

Seed A with a connection at `MCP_URL`, `signedIn: true`. You'll need to control `expiresAt` and the refresh token on the seeded credential; either extend `seedFactory` with `credential: { expiresAt, refreshToken }` or write the row with Prisma in this file using the same encrypt helper `seed.ts` uses.

- Fresh token: `connectionToken({ factoryId, connectionId, url: MCP_URL })` returns the access token; `hits.token === 0`.
- Different URL: `url: "https://other.example.test/mcp"` throws `NotSignedInError`; `hits.token === 0`.
- Other factory's id with this connection id: throws `NotSignedInError`.
- Expired: set `expiresAt` in the past. Returns a new token; `hits.token === 1`; the stored refresh token now decrypts to the rotated one.
- No rotation: `options.rotate = false`; the stored refresh token is unchanged after refresh.
- **Race:** expired token, `await Promise.all([connectionToken(...), connectionToken(...), connectionToken(...)])`. All three resolve to the same token and `hits.token === 1`. Prisma's pool must have ≥2 connections for this to be a real race; if it serialises anyway, note it.
- `invalid_grant`: seed refresh token `rt-revoked`. `connectionToken` throws `NotSignedInError`; the credential row (or the connection) is marked `needsReconnect`; a second call throws without hitting `/token` again (`hits.token` still 1).
- `signOut(factoryId, connectionId)`: credential row gone; subsequent `connectionToken` throws `NotSignedInError`.
- Cross-row copy: copy A's credential ciphertext onto B's connection with Prisma. `connectionToken` for B throws (decrypt fails under B's context). This is the strongest "binding" check.

## Verify

```sh
npx vitest run packages/factory/src/auth/token.test.ts
```

## Don't

- Don't test Vercel Connect revocation; it needs `vi.mock("@vercel/connect")` and isn't on the critical path yet.
