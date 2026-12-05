import { beforeEach, describe, expect, it } from "vitest";
import { resetDatabase } from "../../../test/support/database";
import { listChats, recordChatMessage } from "../src/chats";
import { getDb } from "../src/db";

// The builder's list of conversations, as agent/hooks/chats.ts records them, against a real database.

let factoryId: string;

async function createFactory(name: string) {
    const factory = await getDb().factory.create({ data: { name } });
    return factory.id;
}

function message(sessionId: string, text: string, at: string) {
    return {
        sessionId,
        factoryId,
        channel: "web",
        text,
        at: new Date(at),
    };
}

beforeEach(async () => {
    await resetDatabase();
    factoryId = await createFactory("Support Desk");
});

describe("recordChatMessage", () => {
    it("titles a chat with its first message, and later ones only move it to the top", async () => {
        await recordChatMessage(message("session-a", "  Where is my order?  ", "2026-12-01T10:00:00Z"));
        await recordChatMessage(message("session-b", "Cancel my plan", "2026-12-01T11:00:00Z"));
        await recordChatMessage(message("session-a", "It's order 1234", "2026-12-01T12:00:00Z"));

        const chats = await listChats(factoryId);

        expect(chats).toEqual([
            {
                sessionId: "session-a",
                channel: "web",
                title: "Where is my order?",
                lastMessageAt: new Date("2026-12-01T12:00:00Z"),
            },
            {
                sessionId: "session-b",
                channel: "web",
                title: "Cancel my plan",
                lastMessageAt: new Date("2026-12-01T11:00:00Z"),
            },
        ]);
    });

    it("keeps the channel the chat started on", async () => {
        await recordChatMessage({
            ...message("session-a", "/ask hello", "2026-12-01T10:00:00Z"),
            channel: "discord",
        });

        const [chat] = await listChats(factoryId);

        expect(chat.channel).toBe("discord");
    });
});

describe("listChats", () => {
    it("lists only the factory's own chats", async () => {
        const otherFactoryId = await createFactory("Sales");
        await recordChatMessage(message("session-a", "Ours", "2026-12-01T10:00:00Z"));
        await recordChatMessage({
            ...message("session-b", "Theirs", "2026-12-01T11:00:00Z"),
            factoryId: otherFactoryId,
        });

        const chats = await listChats(factoryId);

        const titles = chats.map((chat) => chat.title);
        expect(titles).toEqual(["Ours"]);
    });

    it("drops a factory's chats when it's deleted", async () => {
        await recordChatMessage(message("session-a", "Hello", "2026-12-01T10:00:00Z"));

        await getDb().factory.delete({ where: { id: factoryId } });

        expect(await getDb().chat.count()).toBe(0);
    });
});
