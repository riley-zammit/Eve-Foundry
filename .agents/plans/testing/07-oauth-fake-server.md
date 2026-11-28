# 07: Fake OAuth + MCP server with MSW

**Goal:** A reusable fake authorization server and MCP endpoint that `startSignIn`, `completeSignIn`, `connectionToken`, and `listMcpServerTools` can talk to, with hit counters. Plus a smoke test that discovery works against it.

**Time:** 20 min. This is a spike: MSW must intercept Node's global `fetch` under Vitest. **Depends on:** nothing. **Unblocks:** 08, 09, 11, 16, 17, 18.

## Ground rules

- Third-party servers get mocked; app code doesn't. Match the top-of-file comment style in `packages/factory/src/mcp.test.ts`.
- 4-space indent. No single-line ifs. One step per statement.

## Why MSW and not a local `http.Server`

`isAllowedMcpUrl` rejects `localhost` and IP literals, so the sign-in code refuses a local server. MSW intercepts `fetch` before DNS, so the fake can live at `https://mcp.example.test`.

## Read first

- `packages/factory/src/auth/oauth.ts`: `startOAuth`, discovery (search for `.well-known`), `tokenRequest`, dynamic registration, and the redirect policy (`redirect: "manual"` or similar)
- `packages/factory/src/auth/index.ts`: `startSignIn`, `PendingSignIn`
- `packages/factory/src/mcp.test.ts`: the JSON-RPC shapes for `initialize`, `tools/list`, `tools/call`

## Build

1. `npm i -D msw` at the root.

2. `test/oauth-server.ts` exporting:

   - `MCP_URL = "https://mcp.example.test/mcp"`, `ISSUER = "https://mcp.example.test"`
   - `fakeServer()` returning `{ server, hits, issued, reset() }` where:
     - `server` is `setupServer(...handlers)` from `msw/node`
     - `hits` counts calls per endpoint name: `resourceMetadata`, `authMetadata`, `register`, `token`, `mcp`
     - `issued` records every token the fake handed out
   - Handlers:
     - `GET /mcp` (or whatever discovery first hits) → 401 with `WWW-Authenticate: Bearer resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource"`
     - `GET /.well-known/oauth-protected-resource` → `{ resource: MCP_URL, authorization_servers: [ISSUER] }`
     - `GET /.well-known/oauth-authorization-server` → issuer, `authorization_endpoint`, `token_endpoint`, `registration_endpoint`, `code_challenge_methods_supported: ["S256"]`, and `client_id_metadata_document_supported: false` (so the code picks dynamic registration; read `oauth.ts` for the exact field it checks)
     - `POST /register` → `{ client_id: "client-1", client_secret: "secret-1" }`
     - `POST /token`: `grant_type=authorization_code` with any code → `{ access_token: "at-1", refresh_token: "rt-1", expires_in: 3600, token_type: "Bearer" }`; `grant_type=refresh_token` → new `at-N`, and rotates `rt` unless `options.rotate === false`; a refresh with `rt-revoked` → 400 `{ error: "invalid_grant" }`. Make these behaviours switchable via a small `options` object on the returned fake.
     - `POST /mcp` with a Bearer token in `issued` → JSON-RPC: `initialize`, `tools/list` with one tool `search_contacts`, `tools/call` echoing input. Without a valid token → 401.
   - Everything else: let MSW's `onUnhandledRequest: "error"` throw.

3. Add to `test/setup.ts` **nothing**. Each test file that needs the fake calls `server.listen({ onUnhandledRequest: "error" })` in `beforeAll`, `server.resetHandlers()` + `reset()` in `afterEach`, `server.close()` in `afterAll`. Document this in a comment at the top of `oauth-server.ts`.

4. Smoke test `packages/factory/src/auth/discovery.test.ts`:
   - Seed a factory and a connection at `MCP_URL` with Prisma (no owner needed).
   - `startSignIn({ factoryId, connectionId, origin: "https://foundry.example" })` returns a `url` on `ISSUER` with `code_challenge`, `state`, `redirect_uri` ending in `/oauth/callback`.
   - `hits.register === 1`. Calling `startSignIn` again: still `1` (the `RegisteredClient` row is reused).
   - If `startOAuth` follows a redirect, the fake can return a 302 from the auth-metadata endpoint and the test asserts it is **not** followed.

## Verify

```sh
npx vitest run packages/factory/src/auth/discovery.test.ts
```

## Report

- Whether MSW intercepted `fetch` cleanly under Node 26 / Vitest 5. If it didn't, stop and report; don't fall back to patching `globalThis.fetch` by hand.
- The exact metadata field names the code checks, so chunks 08 and 09 don't rediscover them.
