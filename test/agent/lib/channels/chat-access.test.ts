import { getDb } from "@foundry/factory/db";
import { HttpError } from "eve/channels/auth";
import { beforeEach, describe, expect, it } from "vitest";
import { browserHeaders, ORIGIN, signUpWithCookie } from "../../../support/accounts";
import { resetDatabase } from "../../../support/database";
import { builderSession, chatFactory } from "../../../../agent/lib/channels/chat-access";

// Who may chat with which factory, with real sign-ups and a real database.

const LOCAL_DEV = {
    authenticator: "local-dev",
    principalId: "local-dev",
    principalType: "local-dev",
    attributes: {},
};

async function createFactory(name: string, ownerId: string) {
    return getDb().factory.create({
        data: {
            name,
            ownerId,
        },
    });
}

function chatRequest(cookie?: string) {
    return new Request(`${ORIGIN}/eve/v1/session`, {
        method: "POST",
        headers: browserHeaders(cookie),
    });
}

// The caller the channel sees for this cookie.
async function callerFor(cookie: string) {
    const caller = await builderSession(chatRequest(cookie));
    if (!caller) {
        throw new Error("Expected a signed-in caller.");
    }
    return caller;
}

async function rejection(promise: Promise<unknown>) {
    const error = await promise.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(HttpError);
    return error as HttpError;
}

beforeEach(async () => {
    await resetDatabase();
});

describe("builderSession", () => {
    it("names the signed-in person", async () => {
        const { userId, cookie } = await signUpWithCookie("ada@example.com");

        const caller = await builderSession(chatRequest(cookie));

        expect(caller).toEqual({
            authenticator: "foundry",
            principalId: userId,
            principalType: "user",
            attributes: {
                email: "ada@example.com",
                name: "Ada Lovelace",
            },
        });
    });

    it("passes on a request without a session", async () => {
        const caller = await builderSession(chatRequest());

        expect(caller).toBeNull();
    });
});

describe("chatFactory", () => {
    it("lets a person chat with their own factory", async () => {
        const { userId, cookie } = await signUpWithCookie("ada@example.com");
        const factory = await createFactory("Support Desk", userId);

        const chat = await chatFactory(await callerFor(cookie), factory.id);

        expect(chat).toEqual({
            id: factory.id,
            name: "Support Desk",
        });
    });

    it("answers someone else's factory like a missing one", async () => {
        const { userId: graceId } = await signUpWithCookie("grace@example.com");
        const { cookie: adaCookie } = await signUpWithCookie("ada@example.com");
        const graces = await createFactory("Grace's", graceId);
        const ada = await callerFor(adaCookie);

        const othersError = await rejection(chatFactory(ada, graces.id));
        const missingError = await rejection(chatFactory(ada, "no-such-factory"));

        expect(othersError.status).toBe(404);
        expect(missingError.status).toBe(404);
        const othersBody = await othersError.response.json();
        const missingBody = await missingError.response.json();
        expect(othersBody).toEqual(missingBody);
    });

    it("needs a person to name a factory", async () => {
        const { cookie } = await signUpWithCookie("ada@example.com");

        const error = await rejection(chatFactory(await callerFor(cookie), null));

        expect(error.status).toBe(400);
    });

    it("doesn't take another sign-in's user id as the owner", async () => {
        const { userId } = await signUpWithCookie("ada@example.com");
        const factory = await createFactory("Ada's", userId);
        const impostor = {
            authenticator: "oidc",
            principalId: userId,
            principalType: "user",
            attributes: {},
        };

        const error = await rejection(chatFactory(impostor, factory.id));

        expect(error.status).toBe(404);
    });

    it("lets an operator reach any factory, or none", async () => {
        const { userId } = await signUpWithCookie("ada@example.com");
        const factory = await createFactory("Ada's", userId);

        const chat = await chatFactory(LOCAL_DEV, factory.id);
        const bare = await chatFactory(LOCAL_DEV, null);

        expect(chat?.id).toBe(factory.id);
        expect(bare).toBeNull();
    });
});
