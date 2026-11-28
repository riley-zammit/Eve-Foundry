import { auth } from "@foundry/factory/accounts";

// The UI tests' server runs on another port, so they set FOUNDRY_TEST_ORIGIN.
export const ORIGIN = process.env.FOUNDRY_TEST_ORIGIN ?? "http://localhost:3000";
export const PASSWORD = "correct horse battery";

// The headers a browser on the builder sends, signed in when there's a cookie. Better Auth reads
// the host to check the request is for this site.
export function browserHeaders(cookie?: string) {
    const headers = new Headers({
        host: new URL(ORIGIN).host,
        origin: ORIGIN,
    });
    if (cookie) {
        headers.set("cookie", cookie);
    }
    return headers;
}

// A request to Better Auth's endpoints, as the builder's browser sends it.
export function authRequest(path: string, body: object, cookie?: string) {
    const headers = browserHeaders(cookie);
    headers.set("content-type", "application/json");
    const request = new Request(`${ORIGIN}/api/auth${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
    });
    return auth.handler(request);
}

export function signUp(email: string, password = PASSWORD) {
    return authRequest("/sign-up/email", {
        name: "Ada Lovelace",
        email,
        password,
    });
}

// The `cookie` header a browser sends back after this response.
export function cookieFrom(response: Response) {
    const setCookies = response.headers.getSetCookie();
    const pairs = setCookies.map((setCookie) => setCookie.split(";")[0]);
    return pairs.join("; ");
}

// Signs up and returns the new person's id and the cookie that signs them in.
export async function signUpWithCookie(email: string) {
    const response = await signUp(email);
    if (!response.ok) {
        throw new Error(`Sign-up failed with ${response.status}: ${await response.text()}`);
    }
    const { user } = await response.json();
    return {
        userId: user.id as string,
        cookie: cookieFrom(response),
    };
}
