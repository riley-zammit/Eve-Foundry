import { DEFAULT_MODEL } from "@foundry/factory";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { fakeServer } from "./oauth-server";

// Outbound HTTP under FOUNDRY_E2E, started in the web app by apps/web/instrumentation.ts and in
// the agent's process by agent/instrumentation/e2e-network.ts. The UI tests run offline: AI Gateway lists three models, the ClawHub and GitHub catalogs fail so the
// pickers show only the built-in services, and test/support/oauth-server.ts plays an MCP server.

const MODELS_URL = "https://ai-gateway.vercel.sh/v1/models";

// The three models the builder's pickers list, in the gateway's shape.
export const E2E_MODELS = [
    {
        id: DEFAULT_MODEL,
        owned_by: "openai",
        name: "GPT-6 Luna Fast",
        description: "The default model.",
        type: "language",
        context_window: 400_000,
        tags: ["tool-use", "reasoning"],
        modalities: { output: ["text"] },
        pricing: { input: "0.000001", output: "0.000004" },
    },
    {
        id: "anthropic/claude-e2e",
        owned_by: "anthropic",
        name: "Claude E2E",
        description: "A second language model.",
        type: "language",
        context_window: 200_000,
        tags: ["tool-use", "vision"],
        modalities: { output: ["text"] },
        pricing: { input: "0.000003", output: "0.000015" },
    },
    {
        id: "google/image-e2e",
        owned_by: "google",
        name: "Image E2E",
        description: "An image model.",
        type: "image",
        context_window: null,
        tags: [],
        modalities: { output: ["image"] },
        pricing: null,
    },
];

function e2eHandlers(fake: ReturnType<typeof fakeServer>) {
    return [
        http.get(MODELS_URL, () => HttpResponse.json({ data: E2E_MODELS })),
        http.all("https://clawhub.ai/*", () => new HttpResponse(null, { status: 500 })),
        http.all("https://api.github.com/*", () => new HttpResponse(null, { status: 500 })),
        http.all("https://raw.githubusercontent.com/*", () => new HttpResponse(null, { status: 500 })),
        ...fake.handlers,
    ];
}

// The web app and the agent each run their own fake, and a token one issued is unknown to the
// other, as is the one test/support/seed.ts seeds. So both take any token in the fake's format.
export const e2eServer = setupServer(...e2eHandlers(fakeServer({ acceptAnyIssuedToken: true })));

export const agentE2eServer = setupServer(...e2eHandlers(fakeServer({ acceptAnyIssuedToken: true })));

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

type UnhandledFrame = {
    frame: {
        protocol: string;
        data: unknown;
    };
};

// An unhandled request to a host other than this machine, or null. Next and eve call the app's
// own servers on localhost, so those always go through.
function outboundRequest({ frame }: UnhandledFrame) {
    if (frame.protocol !== "http") {
        return null;
    }
    const { request } = frame.data as { request: Request };
    const url = new URL(request.url);
    if (LOCAL_HOSTS.includes(url.hostname)) {
        return null;
    }
    return request;
}

// For the web app: lets an unhandled outbound request through, since Next fetches things itself,
// but logs it so a test run shows what still leaks out.
export function logUnhandledFrame(unhandled: UnhandledFrame) {
    const request = outboundRequest(unhandled);
    if (!request) {
        return;
    }
    console.warn(`[e2e-server] unhandled ${request.method} ${request.url}`);
}

// For the agent: logs an unhandled outbound request and fails it, so a tool can't reach the
// network. MSW errors the request with what this throws.
export function refuseUnhandledFrame(unhandled: UnhandledFrame) {
    const request = outboundRequest(unhandled);
    if (!request) {
        return;
    }
    console.warn(`[e2e-server] refused ${request.method} ${request.url}`);
    throw new Error(`The e2e server has no handler for ${request.method} ${request.url}.`);
}
