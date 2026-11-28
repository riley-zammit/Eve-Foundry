# 04: `getFactory` leaks nothing, `loadToolModel` stays in its lane

**Goal:** What the builder receives never contains a token or secret value, and per-tool lookups can't reach across factories.

**Time:** 10 min. **Depends on:** 03 (`test/seed.ts`).

## Ground rules

- Real database, no mocks. Match `packages/factory/src/db.test.ts` from chunk 03.
- 4-space indent. No single-line ifs. One step per statement.

## Read first

- `packages/factory/src/db.ts`: `getFactory`, `loadToolModel`, `loadToolSettings`
- `packages/factory/src/secrets.ts`: `storePluginSecret`
- `test/seed.ts`

## Build

Append to `packages/factory/src/db.test.ts`.

### `getFactory`

- Seed A with a signed-in connection (so a `ConnectionCredential` exists) and call `storePluginSecret(A.id, <a real plugin id from PLUGINS>, <a name>, "hunter2-plaintext")`. Use a plugin and name that exist; check `packages/factory/src/plugins.ts`.
- `JSON.stringify(await getFactory(A.id, ownerId))`:
  - does not contain `"encrypted"`, `accessToken`, `refreshToken`, the plaintext secret, or any substring of the stored ciphertext (grab it from the DB first).
  - does contain the plugin secret's **name** (names are shown, values aren't).
- A connection whose credential `serverUrl` differs from its URL shows `signIn: null`.
- `getFactory(A.id, <other user id>)` is `null`.

### `loadToolModel` / `loadToolSettings`

- Returns the tool's own model when set, else the template default.
- Called with factory B's id and A's tool name: throws (or returns the default, if that's what it does; pin it and add `// TODO:` if it silently returns a default, since that hides a cross-tenant lookup).

## Verify

```sh
npx vitest run packages/factory/src/db.test.ts
```
