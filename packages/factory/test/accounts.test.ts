import { beforeEach, describe, expect, it } from "vitest";
import { authRequest, browserHeaders, cookieFrom, PASSWORD, signUp, signUpWithCookie } from "../../../test/support/accounts";
import { resetDatabase } from "../../../test/support/database";
import { signedInUser } from "../src/accounts";
import { getDb, getFactory, listFactories, ownsFactory } from "../src/db";
import { DEFAULT_MODEL, ORCHESTRATOR_SLOT } from "../src/index";

// Sign-up, sign-in, and factory ownership, through Better Auth's HTTP handler and a real database.

async function createFactory(name: string, ownerId: string | null) {
    return getDb().factory.create({
        data: {
            name,
            ownerId,
            agents: {
                create: {
                    slot: ORCHESTRATOR_SLOT,
                    name,
                    model: DEFAULT_MODEL,
                },
            },
        },
    });
}

beforeEach(async () => {
    await resetDatabase();
});

describe("sign up", () => {
    it("creates the person with a hashed password and signs them in", async () => {
        const response = await signUp("ada@example.com");

        expect(response.status).toBe(200);
        const user = await getDb().user.findUniqueOrThrow({
            where: { email: "ada@example.com" },
            include: {
                accounts: true,
                sessions: true,
            },
        });
        expect(user.name).toBe("Ada Lovelace");
        expect(user.accounts).toHaveLength(1);
        const [account] = user.accounts;
        expect(account?.providerId).toBe("credential");
        expect(account?.password).toBeTruthy();
        expect(account?.password).not.toContain(PASSWORD);
        expect(user.sessions).toHaveLength(1);
        const signedIn = await signedInUser(browserHeaders(cookieFrom(response)));
        expect(signedIn).toEqual({
            id: user.id,
            name: "Ada Lovelace",
            email: "ada@example.com",
        });
    });

    it("refuses an email that already has an account", async () => {
        await signUp("ada@example.com");

        const response = await signUp("ADA@example.com");

        expect(response.ok).toBe(false);
        const userCount = await getDb().user.count();
        expect(userCount).toBe(1);
    });

    it("refuses a short password", async () => {
        const response = await signUp("ada@example.com", "short");

        expect(response.status).toBe(400);
        const userCount = await getDb().user.count();
        expect(userCount).toBe(0);
    });

    it("gives the first person the factories made before accounts", async () => {
        const older = await createFactory("Support Desk", null);

        const { userId } = await signUpWithCookie("ada@example.com");

        const claimed = await getDb().factory.findUniqueOrThrow({ where: { id: older.id } });
        expect(claimed.ownerId).toBe(userId);
    });

    it("leaves factories made later to their owners", async () => {
        const { userId: adaId } = await signUpWithCookie("ada@example.com");
        const ownerless = await createFactory("Leftover", null);

        await signUpWithCookie("grace@example.com");

        const leftover = await getDb().factory.findUniqueOrThrow({ where: { id: ownerless.id } });
        expect(leftover.ownerId).toBeNull();
        const adaFactories = await listFactories(adaId);
        expect(adaFactories).toEqual([]);
    });
});

describe("sign in and out", () => {
    it("signs in with the right password only", async () => {
        await signUp("ada@example.com");

        const wrong = await authRequest("/sign-in/email", {
            email: "ada@example.com",
            password: "not the password",
        });
        const right = await authRequest("/sign-in/email", {
            email: "ada@example.com",
            password: PASSWORD,
        });

        expect(wrong.status).toBe(401);
        expect(right.status).toBe(200);
        const signedIn = await signedInUser(browserHeaders(cookieFrom(right)));
        expect(signedIn?.email).toBe("ada@example.com");
    });

    it("ends the session on sign out", async () => {
        const { cookie } = await signUpWithCookie("ada@example.com");

        const response = await authRequest("/sign-out", {}, cookie);

        expect(response.status).toBe(200);
        const sessionCount = await getDb().userSession.count();
        expect(sessionCount).toBe(0);
        const signedIn = await signedInUser(browserHeaders(cookie));
        expect(signedIn).toBeNull();
    });

    it("ignores a forged cookie", async () => {
        await signUpWithCookie("ada@example.com");
        const session = await getDb().userSession.findFirstOrThrow();

        // The token without Better Auth's signature.
        const forged = browserHeaders(`better-auth.session_token=${session.token}`);
        const signedIn = await signedInUser(forged);

        expect(signedIn).toBeNull();
    });
});

describe("factory ownership", () => {
    it("lists, opens, and owns only the person's own factories", async () => {
        const { userId: adaId } = await signUpWithCookie("ada@example.com");
        const { userId: graceId } = await signUpWithCookie("grace@example.com");
        const adas = await createFactory("Ada's", adaId);
        const graces = await createFactory("Grace's", graceId);

        const adaFactories = await listFactories(adaId);
        const adaOpensOwn = await getFactory(adas.id, adaId);
        const adaOpensGraces = await getFactory(graces.id, adaId);
        const adaOwnsGraces = await ownsFactory(adaId, graces.id);
        const graceOwnsGraces = await ownsFactory(graceId, graces.id);

        const adaFactoryIds = adaFactories.map((factory) => factory.id);
        expect(adaFactoryIds).toEqual([adas.id]);
        expect(adaOpensOwn?.id).toBe(adas.id);
        expect(adaOpensGraces).toBeNull();
        expect(adaOwnsGraces).toBe(false);
        expect(graceOwnsGraces).toBe(true);
    });

    it("deletes a person's factories with them", async () => {
        const { userId } = await signUpWithCookie("ada@example.com");
        await createFactory("Ada's", userId);

        await getDb().user.delete({ where: { id: userId } });

        const factoryCount = await getDb().factory.count();
        expect(factoryCount).toBe(0);
    });
});
