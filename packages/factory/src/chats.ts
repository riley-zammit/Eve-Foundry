import { getDb } from "./db";
import type { ChatSummary } from "./index";

// Each conversation with a factory's orchestrator, from any channel. eve keeps the messages but
// can't list sessions, so agent/hooks/chats.ts records each message here as a turn takes it in.

// Titles are one line in the builder's list, so a long first message only needs its start.
const TITLE_LENGTH = 200;
// The builder lists the most recent ones.
const LIST_LIMIT = 100;

export type ChatMessage = {
    sessionId: string;
    factoryId: string;
    channel: string;
    text: string;
    at: Date;
};

// The first message titles the chat. Later ones only move it to the top.
export async function recordChatMessage({ sessionId, factoryId, channel, text, at }: ChatMessage) {
    const title = text.trim().slice(0, TITLE_LENGTH);
    await getDb().chat.upsert({
        where: { sessionId },
        create: {
            sessionId,
            factoryId,
            channel,
            title,
            createdAt: at,
            lastMessageAt: at,
        },
        update: { lastMessageAt: at },
    });
}

// Most recent first.
export async function listChats(factoryId: string): Promise<ChatSummary[]> {
    return getDb().chat.findMany({
        where: { factoryId },
        select: {
            sessionId: true,
            channel: true,
            title: true,
            lastMessageAt: true,
        },
        orderBy: { lastMessageAt: "desc" },
        take: LIST_LIMIT,
    });
}
