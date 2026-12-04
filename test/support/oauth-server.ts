import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

// MCP servers and their authorization servers are third parties, so MSW plays one at
// https://mcp.example.test. MSW intercepts `fetch` before DNS, so the fake passes
// isAllowedMcpUrl, which a local http.Server on localhost wouldn't. It serves the MCP
// authorization spec's discovery, dynamic registration, the token endpoint, and the MCP endpoint
// itself, and counts every call.
//
// Each test file that needs it starts and stops it (MSW 3 calls the unhandled-request option
// `onUnhandledFrame`):
//
//     const fake = fakeServer();
//     beforeAll(() => fake.server.listen({ onUnhandledFrame: "error" }));
//     afterEach(() => {
//         fake.server.resetHandlers();
//         fake.reset();
//     });
//     afterAll(() => fake.server.close());

export const ISSUER = "https://mcp.example.test";
export const MCP_URL = `${ISSUER}/mcp`;
export const RESOURCE_METADATA_URL = `${ISSUER}/.well-known/oauth-protected-resource`;
export const AUTH_METADATA_URL = `${ISSUER}/.well-known/oauth-authorization-server`;
export const AUTHORIZATION_ENDPOINT = `${ISSUER}/authorize`;
export const REGISTRATION_ENDPOINT = `${ISSUER}/register`;
export const TOKEN_ENDPOINT = `${ISSUER}/token`;

// A refresh with this token gets `invalid_grant`, like a grant the person revoked.
export const REVOKED_REFRESH_TOKEN = "rt-revoked";

// One token response the fake handed out.
export type IssuedGrant = {
    grantType: string;
    accessToken: string;
    refreshToken: string | null;
};

type FakeServerOptions = {
    // Whether a refresh returns a new refresh token. Servers that don't rotate leave it out.
    rotate: boolean;
};

type FakeServerSetup = {
    // The MCP endpoint takes any token in the fake's format, issued or not: `at-<n>`, or the one
    // test/support/seed.ts seeds. A request with no token is still refused.
    acceptAnyIssuedToken?: boolean;
};

// The access token test/support/seed.ts saves for a signed-in connection.
const SEEDED_ACCESS_TOKEN = "seeded-access-token";

type RpcRequest = {
    id?: number;
    method: string;
    params?: Record<string, unknown>;
};

const SEARCH_CONTACTS_TOOL = {
    name: "search_contacts",
    description: "Search contacts.",
    inputSchema: {
        type: "object",
        properties: { query: { type: "string" } },
    },
};

export function fakeServer({ acceptAnyIssuedToken = false }: FakeServerSetup = {}) {
    const hits = {
        resourceMetadata: 0,
        authMetadata: 0,
        register: 0,
        token: 0,
        mcp: 0,
    };
    const issued: IssuedGrant[] = [];
    const options: FakeServerOptions = { rotate: true };
    // Numbers the tokens, so the first grant is at-1 and rt-1.
    let tokenCount = 0;

    function issue(grantType: string, withRefreshToken: boolean) {
        tokenCount += 1;
        const grant: IssuedGrant = {
            grantType,
            accessToken: `at-${tokenCount}`,
            refreshToken: withRefreshToken ? `rt-${tokenCount}` : null,
        };
        issued.push(grant);
        const body: Record<string, unknown> = {
            access_token: grant.accessToken,
            expires_in: 3600,
            token_type: "Bearer",
        };
        if (grant.refreshToken) {
            body.refresh_token = grant.refreshToken;
        }
        return HttpResponse.json(body);
    }

    function isIssuedAccessToken(authorization: string | null) {
        const token = authorization?.match(/^Bearer (.+)$/)?.[1];
        if (!token) {
            return false;
        }
        if (acceptAnyIssuedToken) {
            return /^at-\d+$/.test(token) || token === SEEDED_ACCESS_TOKEN;
        }
        return issued.some((grant) => grant.accessToken === token);
    }

    const handlers = [
        http.get(RESOURCE_METADATA_URL, () => {
            hits.resourceMetadata += 1;
            return HttpResponse.json({
                resource: MCP_URL,
                authorization_servers: [ISSUER],
            });
        }),
        http.get(AUTH_METADATA_URL, () => {
            hits.authMetadata += 1;
            return HttpResponse.json({
                issuer: ISSUER,
                authorization_endpoint: AUTHORIZATION_ENDPOINT,
                token_endpoint: TOKEN_ENDPOINT,
                registration_endpoint: REGISTRATION_ENDPOINT,
                code_challenge_methods_supported: ["S256"],
                // False, so Foundry registers itself instead of using its client metadata URL.
                client_id_metadata_document_supported: false,
            });
        }),
        http.post(REGISTRATION_ENDPOINT, () => {
            hits.register += 1;
            return HttpResponse.json({
                client_id: "client-1",
                client_secret: "secret-1",
            });
        }),
        http.post(TOKEN_ENDPOINT, async ({ request }) => {
            hits.token += 1;
            const params = new URLSearchParams(await request.text());
            const grantType = params.get("grant_type");
            if (grantType === "authorization_code") {
                return issue(grantType, true);
            }
            if (grantType === "refresh_token" && params.get("refresh_token") === REVOKED_REFRESH_TOKEN) {
                return HttpResponse.json({ error: "invalid_grant" }, { status: 400 });
            }
            if (grantType === "refresh_token") {
                return issue(grantType, options.rotate);
            }
            return HttpResponse.json({ error: "unsupported_grant_type" }, { status: 400 });
        }),
        http.post(MCP_URL, async ({ request }) => {
            hits.mcp += 1;
            if (!isIssuedAccessToken(request.headers.get("authorization"))) {
                return new HttpResponse(null, {
                    status: 401,
                    headers: { "www-authenticate": `Bearer resource_metadata="${RESOURCE_METADATA_URL}"` },
                });
            }
            const rpc = await request.json() as RpcRequest;
            if (rpc.id === undefined) {
                return new HttpResponse(null, { status: 202 });
            }
            return HttpResponse.json({
                jsonrpc: "2.0",
                id: rpc.id,
                result: rpcResult(rpc),
            });
        }),
    ];

    function reset() {
        for (const name of Object.keys(hits) as (keyof typeof hits)[]) {
            hits[name] = 0;
        }
        issued.length = 0;
        options.rotate = true;
        tokenCount = 0;
    }

    return {
        server: setupServer(...handlers),
        handlers,
        hits,
        issued,
        options,
        reset,
    };
}

// tools/call echoes its arguments back as text.
function rpcResult(rpc: RpcRequest) {
    if (rpc.method === "initialize") {
        return { protocolVersion: "2025-06-18" };
    }
    if (rpc.method === "tools/list") {
        return { tools: [SEARCH_CONTACTS_TOOL] };
    }
    if (rpc.method === "tools/call") {
        return {
            content: [{ type: "text", text: JSON.stringify(rpc.params?.arguments ?? {}) }],
        };
    }
    return {};
}
