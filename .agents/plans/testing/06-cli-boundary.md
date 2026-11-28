# 06: Sandbox CLI boundary

**Goal:** `cliTool` is the one place model-controlled strings become shell commands. Prove the allow list, quoting, secret scrubbing, and fail-fast on missing env all hold.

**Time:** 15 min. **Depends on:** nothing.

## Ground rules

- No network, no database. A fake `SandboxSession` records commands, the same way `agent/lib/browser-tools.test.ts` does.
- 4-space indent. No single-line ifs. One step per statement.

## Read first

- `agent/lib/plugin-tools.ts` (whole file)
- `agent/lib/browser-tools.test.ts` for the fake-sandbox pattern and how a `defineTool` result is executed in a test
- `packages/factory/src/plugins.ts`: `PLUGINS`, `PluginCli`, `cliToolSpec`
- `agent/lib/long-results.test.ts` for the fake tool context (`ctx.getSandbox`, `writeTextFile`)

## Build

`agent/lib/plugin-tools.test.ts`:

- `loadEnv` reads from the database via `loadPluginEnv`. Mock **only** that: `vi.mock("@foundry/factory/secrets", ...)` returning a fixed env like `{ API_TOKEN: "tok-secret-123" }`, or whatever `loadEnv` in `plugin-tools.ts` imports. It's a data boundary into another package's DB layer; the secrets package has its own tests (chunk 05).
- Build a `PluginCli` fixture inline: `programs: ["himalaya"]`, a couple of env names.
- Fake sandbox: `run({ command, env })` records both and returns a canned `{ exitCode: 0, stdout, stderr }`. Make `command -v` succeed.

Tests:

- Program not in `programs` (`["bash", "-c", "x"]`): throws a message naming the CLI and its allowed programs. No sandbox call recorded.
- Quoting: `["himalaya", "read", "'; rm -rf /", "$(whoami)", "a b"]`. The recorded command has each argument single-quoted and the dangerous strings inert. Assert the exact string.
- Env reaches only the command: the recorded `run` call for the command has `env` equal to the loaded env; the `command -v` call has none.
- Scrubbing: sandbox stdout contains `tok-secret-123` twice and stderr once. The tool output contains none, and contains the redaction placeholder (read `redact()` for the exact marker).
- Missing env var: make the mocked loader return `{}` or throw as the real one does for a missing name (read `loadEnv` to see). The tool throws before `getSandbox` is called; assert no sandbox calls.
- Timeout: fake `run` rejects with an error whose `name` is `"TimeoutError"`. The thrown message names the program and the timeout.

## Verify

```sh
npx vitest run agent/lib/plugin-tools.test.ts
```

## Don't

- Don't test image reading or output truncation; `long-results.test.ts` covers truncation.
