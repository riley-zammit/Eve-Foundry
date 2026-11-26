import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

// Sends signed-out visitors to sign in before a builder page renders, then back. It only checks
// that a session cookie exists; pages and actions check the session itself.
export function proxy(request: NextRequest) {
    if (getSessionCookie(request)) {
        return NextResponse.next();
    }
    const signIn = new URL("/sign-in", request.url);
    signIn.searchParams.set("next", request.nextUrl.pathname);
    return NextResponse.redirect(signIn);
}

export const config = {
    matcher: ["/", "/factories/:path*"],
};
