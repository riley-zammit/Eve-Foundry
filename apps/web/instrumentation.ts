// Under FOUNDRY_E2E the server answers its outbound HTTP from test/support/e2e-server.ts, so UI tests
// reach no external service.
export async function register() {
    if (process.env.FOUNDRY_E2E !== "1" || process.env.NEXT_RUNTIME !== "nodejs") {
        return;
    }
    const { e2eServer, logUnhandledFrame } = await import("../../test/support/e2e-server");
    e2eServer.listen({ onUnhandledFrame: logUnhandledFrame });
}
