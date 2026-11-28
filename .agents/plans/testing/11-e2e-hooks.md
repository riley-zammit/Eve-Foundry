# 11: `FOUNDRY_E2E` hooks: mocked outbound HTTP and a mock model

**Goal:** Under `FOUNDRY_E2E=1`, the running app reaches no external service, and the chat panel talks to the real eve channel with a deterministic model that reports which tools it was given. After this, every builder flow can be tested offline, including chat.

**Time:** 20 min. Two spikes. **Depends on:** 07 (MSW handlers), 10.

## Ground rules

- Only two hooks in app code, both keyed on `FOUNDRY_E2E`. Nothing else changes behaviour.
- 4-space indent. No single-line ifs.

## Read first

- `apps/web/app/factories/models.ts` (AI Gateway model list fetch)
- `apps/web/app/factories/connector-catalog/clawhub.ts`, `plugin-catalog/clawhub.ts`, `plugin-catalog/github.ts` (what the builder page fetches server-side)
- `agent/agent.ts`, `agent/lib/factory.ts` → `factoryModel()`
- `node_modules/eve/docs/evals/index.mdx` → "Deterministic fixture models" (`mockModel` from `eve/evals`, callback receives `tools`, `toolResults`, `lastUserMessage`; can return `{ toolCalls }`)
- `node_modules/eve/docs/dynamic-configuration/index.md` → "Dynamic models" (a dynamic model may return a provider instance)
- `test/oauth-server.ts`

## Build

### Hook 1: `apps/web/instrumentation.ts`

```ts
export async function register() {
    if (process.env.FOUNDRY_E2E !== "1" || process.env.NEXT_RUNTIME !== "nodejs") {
        return;
    }
    const { e2eServer } = await import("../../test/e2e-server");
    e2eServer.listen({ onUnhandledRequest: "bypass" });
}
```

`test/e2e-server.ts` composes handlers:

- AI Gateway models endpoint → a fixed list of three models (match the shape `models.ts` parses; include whatever `DEFAULT_MODEL` is).
- ClawHub and GitHub catalog URLs → 500, so the pickers show the built-in services plus the error notice.
- The fake OAuth + MCP handlers from `test/oauth-server.ts`.
- `onUnhandledRequest: "bypass"` here (not "error"), because Next itself fetches things. Log unhandled requests to a non-localhost host so we can see leaks.

Check `next.config.ts` for whether `instrumentation.ts` needs enabling (Next 16: on by default) and that `test/` is importable from the web build (may need `transpilePackages` or `outputFileTracingIncludes`; try it first).

### Hook 2: mock model

In `agent/lib/factory.ts` `factoryModel()`, before the DB lookup:

```ts
if (process.env.FOUNDRY_E2E === "1") {
    const { mockModel } = await import("eve/evals");
    return { model: mockModel(e2eReply), modelOptions: MODEL_OPTIONS };
}
```

Spike: if the dynamic `model` field won't accept a provider instance in the selection shape, return `mockModel(...)` directly (the docs say a provider instance is allowed). If that also fails, switch at module level in `agent/agent.ts`: `model: process.env.FOUNDRY_E2E === "1" ? mockModel(e2eReply) : factoryModel()`. Put `e2eReply` in `agent/lib/e2e-model.ts`:

- Default: reply `Tools: a, b, c` listing `tools` names sorted.
- If `lastUserMessage` starts with `call <toolName> <json>`: return `{ toolCalls: [{ name, input }] }` on the first step, then reply `Result: <JSON of toolResults[0].output>`.

Subagents' models (`factorySubagent`) should also use the mock; apply the same guard there.

### Smoke spec `apps/web/e2e/chat.spec.ts`

- `signInAs`, seed a factory via `seedFactory` with the default `web_search` + `web_fetch` tools attached to the orchestrator.
- Open `/factories/:id`. The model picker shows the three mocked models (open the orchestrator inspector → "Model").
- Click "Chat" on the orchestrator card. Type "hello" in "Message your factory…", press Send.
- A reply appears containing `web_fetch` and `web_search`.
- DB: nothing to assert beyond no errors; note whether eve stores sessions in Postgres and, if so, that one session row exists for this factory.

## Verify

```sh
cd apps/web && npx playwright test e2e/chat.spec.ts
```

## Report

- Which hook variant worked for the model.
- Any outbound request MSW logged as unhandled to a non-local host.
