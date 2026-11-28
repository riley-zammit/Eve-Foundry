import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { getDb } from "./db";

// Only for the Playwright tests, which run `next start` on localhost.
const e2e = process.env.FOUNDRY_E2E === "1";
const isProduction = process.env.NODE_ENV === "production" && !e2e;

// Sign-in only answers requests for these hosts, so a forged Host header can't point its links
// elsewhere. Locally that's any localhost port; on Vercel, the deployment's own URLs.
function allowedHosts() {
    if (!isProduction) {
        return ["localhost:*", "127.0.0.1:*"];
    }
    const vercelHosts = [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL];
    return vercelHosts.filter((host): host is string => Boolean(host));
}

// Factories made before accounts have no owner. The first person to sign up gets them.
async function claimOwnerlessFactories(userId: string) {
    const db = getDb();
    const userCount = await db.user.count();
    if (userCount !== 1) {
        return;
    }
    await db.factory.updateMany({
        where: { ownerId: null },
        data: { ownerId: userId },
    });
}

// Builder accounts: email and password, with sessions in Postgres. The builder signs in through
// /api/auth, and the agent's eve channel reads the same cookie. BETTER_AUTH_SECRET signs it;
// production refuses to start without one, and development uses Better Auth's default.
export const auth = betterAuth({
    appName: "Foundry",
    baseURL: {
        allowedHosts: allowedHosts(),
        protocol: isProduction ? "https" : "auto",
    },
    database: prismaAdapter(getDb(), { provider: "postgresql" }),
    emailAndPassword: { enabled: true },
    session: { modelName: "userSession" },
    databaseHooks: {
        user: {
            create: {
                after: (user) => claimOwnerlessFactories(user.id),
            },
        },
    },
    // Lets server actions and pages set the cookie. Better Auth wants it last.
    plugins: [nextCookies()],
});

export type SignedInUser = {
    id: string;
    name: string;
    email: string;
};

// The person a request's session cookie belongs to, or null.
export async function signedInUser(headers: Headers): Promise<SignedInUser | null> {
    const session = await auth.api.getSession({ headers });
    if (!session) {
        return null;
    }
    const { id, name, email } = session.user;
    return {
        id,
        name,
        email,
    };
}
