# 05: Secrets at rest

**Goal:** Encryption is bound to where a value is stored, tampering fails loudly, and a bad key refuses to start.

**Time:** 10 min. **Depends on:** nothing.

## Ground rules

- Pure crypto for most of it; two tests hit the real database.
- 4-space indent. No single-line ifs. One step per statement.

## Read first

- `packages/factory/src/secrets.ts` (whole file, it's short)
- `test/setup.ts` to see what env is set. `FOUNDRY_SECRETS_KEY` comes from `.env.local` via `process.loadEnvFile`. For the bad-key tests, use `vi.stubEnv("FOUNDRY_SECRETS_KEY", ...)` and `vi.unstubAllEnvs()` in `afterEach`.

## Build

`packages/factory/src/secrets.test.ts`:

- Round trip: `decryptSecret(encryptSecret("v", "ctx"), "ctx") === "v"`.
- Two encryptions of the same value differ (random IV).
- Different context fails: `decryptSecret(encryptSecret("v", "a"), "b")` throws.
- Tampered ciphertext fails: flip one character in the last segment; throws.
- Unknown format version fails: replace the leading `v1` with `v9`; throws.
- Key not 32 bytes: stub `FOUNDRY_SECRETS_KEY` to `"short"` and to a base64 of 16 bytes. `encryptSecret` throws the message that mentions `openssl rand -base64 32`.
- Empty key: stub to `""`; same error.

Database:

- `storePluginSecret(factoryId, pluginId, name, "plain")`: the `PluginSecret` row's stored value does not contain `"plain"`, and `loadPluginEnv(factoryId, pluginId, [name])` returns `{ [name]: "plain" }`.
- `loadPluginEnv` for another factory id returns nothing for that name (or throws; pin whichever).
- Copy the ciphertext into a row for a different factory with Prisma; `loadPluginEnv` for that factory throws.

Use any real `pluginId` and declared env name from `packages/factory/src/plugins.ts`; if no plugin declares env vars yet, `storePluginSecret` probably doesn't validate names, so any name works. Check first.

## Verify

```sh
npx vitest run packages/factory/src/secrets.test.ts
```
