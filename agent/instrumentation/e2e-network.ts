import { defineInstrumentation } from "eve/instrumentation";

// Under FOUNDRY_E2E the agent answers its outbound HTTP from test/support/e2e-server.ts, as the web app
// does in apps/web/instrumentation.ts. `next start` runs the agent in its own process, so it
// needs its own server. It takes no events.
//
// Both modules load from the repo root at runtime, so eve's bundler never follows them and
// neither jiti nor msw ships in the agent's output. jiti loads the TypeScript, which Node alone
// can't: the test helpers import @foundry/factory, whose source uses extensionless imports. eve
// starts the agent from the repo root.
export default defineInstrumentation({
    tracePolicy: () => ({ emit: false }),
    async setup() {
        if (process.env.FOUNDRY_E2E !== "1") {
            return;
        }
        const { createRequire } = await import("node:module");
        const { join } = await import("node:path");
        const root = process.cwd();
        const rootPackage = join(root, "package.json");
        const requireFromRoot = createRequire(rootPackage);
        const { createJiti } = requireFromRoot("jiti") as typeof import("jiti");
        const jiti = createJiti(rootPackage);
        const serverPath = join(root, "test/support/e2e-server.ts");
        const { agentE2eServer, refuseUnhandledFrame } = await jiti.import<typeof import("../../test/support/e2e-server")>(serverPath);
        agentE2eServer.listen({ onUnhandledFrame: refuseUnhandledFrame });
    },
});
