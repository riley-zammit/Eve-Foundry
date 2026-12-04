import { getDb } from "@foundry/factory/db";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { browserHeaders, ORIGIN, signUpWithCookie } from "../../../../test/support/accounts";
import { resetDatabase } from "../../../../test/support/database";
import { AUTHORIZATION_ENDPOINT, fakeServer, ISSUER, MCP_URL } from "../../../../test/support/oauth-server";
import { seedFactory } from "../../../../test/support/seed";
import { GET as callback } from "../../app/oauth/callback/route";
import { GET as start } from "../../app/oauth/start/route";

// The sign-in popup's two routes, called directly with real requests against a real database. The
// MCP server and its authorization server are third parties, so MSW plays them
// (test/support/oauth-server.ts). The callback must only store a credential for the browser that started
// the sign-in, within 10 minutes, with the matching state, on the connection it started from.

const TEN_MINUTES_MS = 10 * 60 * 1000;

const fake = fakeServer();

beforeAll(() => {
    fake.server.listen({ onUnhandledFrame: "error" });
});

afterEach(() => {
    fake.server.resetHandlers();
    fake.reset();
    vi.useRealTimers();
});

afterAll(() => {
    fake.server.close();
});

let adaCookie: string;
let graceCookie: string;
let factoryAId: string;
let connectionAId: string;

beforeEach(async () => {
    await resetDatabase();
    const ada = await signUpWithCookie("ada@example.com");
    const grace = await signUpWithCookie("grace@example.com");
    adaCookie = ada.cookie;
    graceCookie = grace.cookie;
    const factoryA = await seedFactory({
        name: "Sales",
        ownerId: ada.userId,
        connections: [{ name: "crm", url: MCP_URL }],
    });
    await seedFactory({
        name: "Support",
        ownerId: grace.userId,
    });
    factoryAId = factoryA.id;
    connectionAId = factoryA.connections.crm;
});

function startRequest(cookie: string | undefined, factoryId: string, connectionId: string) {
    const url = new URL("/oauth/start", ORIGIN);
    url.searchParams.set("factory", factoryId);
    url.searchParams.set("connection", connectionId);
    return new NextRequest(url, { headers: browserHeaders(cookie) });
}

function callbackRequest(pendingCookieHeader: string | undefined, params: Record<string, string>) {
    const url = new URL("/oauth/callback", ORIGIN);
    for (const [name, value] of Object.entries(params)) {
        url.searchParams.set(name, value);
    }
    return new NextRequest(url, { headers: browserHeaders(pendingCookieHeader) });
}

// The `foundry-sign-in-<state>` cookie, as the browser sends it back, and the state from the
// consent page URL.
function pendingFromStart(response: Response) {
    const location = response.headers.get("location") ?? "";
    const state = new URL(location).searchParams.get("state") ?? "";
    const setCookies = response.headers.getSetCookie();
    const pendingSetCookie = setCookies.find((setCookie) => setCookie.startsWith(`foundry-sign-in-${state}=`));
    if (!state || !pendingSetCookie) {
        throw new Error(`The start didn't set a pending cookie for its state. Location: ${location}`);
    }
    return {
        state,
        cookie: pendingSetCookie.split(";")[0],
    };
}

async function startAsAda() {
    const response = await start(startRequest(adaCookie, factoryAId, connectionAId));
    return pendingFromStart(response);
}

async function credentialCount() {
    return getDb().connectionCredential.count();
}

// The page shows a reason and posts nothing to the builder.
async function expectRefused(response: Response, reason: string) {
    const html = await response.text();
    expect(response.status).toBe(400);
    expect(html).toContain(reason);
    expect(html).toContain("const message = null;");
    expect(await credentialCount()).toBe(0);
}

// Flips one character in the middle of the sealed value.
function tamper(cookie: string) {
    const separator = cookie.indexOf("=");
    const name = cookie.slice(0, separator);
    const value = decodeURIComponent(cookie.slice(separator + 1));
    const index = Math.floor(value.length / 2);
    const original = value[index];
    const replacement = original === "A" ? "B" : "A";
    const tampered = `${value.slice(0, index)}${replacement}${value.slice(index + 1)}`;
    return `${name}=${encodeURIComponent(tampered)}`;
}

describe("GET /oauth/start", () => {
    it("refuses someone who doesn't own the factory", async () => {
        const response = await start(startRequest(graceCookie, factoryAId, connectionAId));

        expect(response.status).toBe(400);
        expect(await response.text()).toContain("account that owns this factory");
        expect(response.headers.get("set-cookie")).toBeNull();
    });

    it("refuses someone signed out", async () => {
        const response = await start(startRequest(undefined, factoryAId, connectionAId));

        expect(response.status).toBe(400);
        expect(await response.text()).toContain("account that owns this factory");
        expect(response.headers.get("set-cookie")).toBeNull();
    });

    it("sends the owner to the consent page with PKCE and keeps the attempt in a callback-only cookie", async () => {
        const response = await start(startRequest(adaCookie, factoryAId, connectionAId));

        // NextResponse.redirect's default.
        expect(response.status).toBe(307);
        const consent = new URL(response.headers.get("location") ?? "");
        expect(`${consent.origin}${consent.pathname}`).toBe(AUTHORIZATION_ENDPOINT);
        expect(consent.searchParams.get("code_challenge_method")).toBe("S256");
        expect(consent.searchParams.get("state")).toBeTruthy();
        expect(consent.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/oauth/callback`);
        const setCookie = response.headers.get("set-cookie") ?? "";
        expect(setCookie).toContain(`foundry-sign-in-${consent.searchParams.get("state")}=`);
        expect(setCookie).toContain("HttpOnly");
        expect(setCookie).toContain("Path=/oauth/callback");
        expect(setCookie).toContain("Max-Age=600");
        expect(setCookie).toMatch(/SameSite=Lax/i);
    });
});

describe("GET /oauth/callback", () => {
    it("stores an encrypted credential on the connection the owner started from", async () => {
        const pending = await startAsAda();

        const response = await callback(callbackRequest(pending.cookie, {
            code: "abc",
            state: pending.state,
            iss: ISSUER,
        }));

        const html = await response.text();
        expect(response.status).toBe(200);
        expect(html).toContain("\"foundry:sign-in\"");
        expect(html).toContain(connectionAId);
        const clearing = response.headers.getSetCookie().find((setCookie) => setCookie.startsWith(`foundry-sign-in-${pending.state}=`));
        expect(clearing).toContain("Max-Age=0");
        const credentials = await getDb().connectionCredential.findMany();
        expect(credentials).toHaveLength(1);
        expect(credentials[0].connectionId).toBe(connectionAId);
        expect(credentials[0].serverUrl).toBe(MCP_URL);
        expect(credentials[0].encrypted).not.toContain("at-1");
        expect(credentials[0].encrypted).not.toContain("rt-1");
        expect(fake.hits.token).toBe(1);
    });

    it("refuses a callback without the pending cookie", async () => {
        const pending = await startAsAda();

        const response = await callback(callbackRequest(undefined, {
            code: "abc",
            state: pending.state,
            iss: ISSUER,
        }));

        await expectRefused(response, "started in another browser");
    });

    it("refuses a pending cookie with one character changed", async () => {
        const pending = await startAsAda();

        const response = await callback(callbackRequest(tamper(pending.cookie), {
            code: "abc",
            state: pending.state,
            iss: ISSUER,
        }));

        await expectRefused(response, "couldn't be verified");
    });

    it("refuses a state from a different start", async () => {
        const first = await startAsAda();
        const second = await startAsAda();

        const response = await callback(callbackRequest(first.cookie, {
            code: "abc",
            state: second.state,
            iss: ISSUER,
        }));

        await expectRefused(response, "started in another browser");
    });

    it("refuses a sign-in finished more than 10 minutes after it started", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const startedAt = Date.now();
        const pending = await startAsAda();
        vi.setSystemTime(startedAt + TEN_MINUTES_MS + 60 * 1000);

        const response = await callback(callbackRequest(pending.cookie, {
            code: "abc",
            state: pending.state,
            iss: ISSUER,
        }));

        await expectRefused(response, "took too long");
        expect(fake.hits.token).toBe(0);
    });

    it("refuses a callback that names a different issuer", async () => {
        const pending = await startAsAda();

        const response = await callback(callbackRequest(pending.cookie, {
            code: "abc",
            state: pending.state,
            iss: "https://evil.example.test",
        }));

        await expectRefused(response, "different server than it started with");
        expect(fake.hits.token).toBe(0);
    });

    it("shows the server's error when the person declines", async () => {
        const pending = await startAsAda();

        const response = await callback(callbackRequest(pending.cookie, {
            error: "access_denied",
            state: pending.state,
        }));

        await expectRefused(response, "The server said access_denied.");
        expect(fake.hits.token).toBe(0);
    });

    it("refuses a sign-in whose connection URL changed after it started", async () => {
        const pending = await startAsAda();
        await getDb().connection.update({
            where: { id: connectionAId },
            data: { url: `${ISSUER}/other-mcp` },
        });

        const response = await callback(callbackRequest(pending.cookie, {
            code: "abc",
            state: pending.state,
            iss: ISSUER,
        }));

        await expectRefused(response, "URL changed during the sign-in");
        expect(fake.hits.token).toBe(0);
    });
});
