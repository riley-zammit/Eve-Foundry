import { recordChatMessage } from "@foundry/factory/chats";
import { getDb } from "@foundry/factory/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signUpWithCookie } from "../../../../test/support/accounts";
import { actAs } from "../../../../test/support/actions";
import { resetDatabase } from "../../../../test/support/database";
import { listChats } from "../../app/factories/chats";

vi.mock("next/headers", async () => (await import("../../../../test/support/actions")).nextHeaders);
vi.mock("next/navigation", async () => (await import("../../../../test/support/actions")).nextNavigation);

// The builder's chat list, through the real action and a real database.
// packages/factory/test/chats.test.ts covers how chats are recorded, and actions.test.ts that only
// the owner can list them.

let factoryId: string;

beforeEach(async () => {
    await resetDatabase();
    const ada = await signUpWithCookie("ada@example.com");
    const factory = await getDb().factory.create({
        data: {
            name: "Support Desk",
            ownerId: ada.userId,
        },
    });
    factoryId = factory.id;
    await recordChatMessage({
        sessionId: "session-a",
        factoryId,
        channel: "telegram",
        text: "Where is my order?",
        at: new Date("2026-12-01T10:00:00Z"),
    });
    actAs(ada.cookie);
});

describe("listChats", () => {
    it("lists the factory's chats for its owner", async () => {
        const chats = await listChats(factoryId);

        expect(chats).toEqual([
            {
                sessionId: "session-a",
                channel: "telegram",
                title: "Where is my order?",
                lastMessageAt: new Date("2026-12-01T10:00:00Z"),
            },
        ]);
    });
});
