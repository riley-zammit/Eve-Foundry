import { randomInt } from "node:crypto";
import { getDb } from "./db";
import { BOT_CHANNEL_KINDS, type BotChannelKind } from "./index";

// Foundry runs one bot per platform, shared by every factory. A factory's bot channel answers in
// one place there: a Slack workspace, a Discord server or DM, a Teams organization, or a Telegram
// chat. The owner links a place by sending the bot a code from the builder, from that place.

// No 0, o, 1, i, or l, so a retyped code still works.
const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const CODE_LENGTH = 10;
const CODE_PATTERN = /foundry-[a-z0-9]{10}/i;
const CODE_LIFETIME_MS = 60 * 60 * 1000;

// A new code replaces the channel's last one.
export async function startChannelLink(factoryId: string, channelId: string) {
    const characters = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]);
    const code = `foundry-${characters.join("")}`;
    const expiresAt = new Date(Date.now() + CODE_LIFETIME_MS);
    const channel = await getDb().channel.update({
        where: {
            id: channelId,
            factoryId,
            kind: { in: [...BOT_CHANNEL_KINDS] },
        },
        data: {
            linkCode: code,
            linkCodeExpiresAt: expiresAt,
        },
        select: { kind: true },
    });
    return {
        kind: channel.kind as BotChannelKind,
        code,
        expiresAt: expiresAt.getTime(),
    };
}

// The code in a message, if it has one. Platforms put mentions and formatting around it.
export function linkCodeIn(text: string) {
    const match = CODE_PATTERN.exec(text);
    return match ? match[0].toLowerCase() : null;
}

// The channel that answers in a place. Null when no factory linked it.
export async function channelInPlace(kind: BotChannelKind, placeId: string) {
    return getDb().channel.findFirst({
        where: {
            kind,
            placeId,
        },
        select: {
            id: true,
            factoryId: true,
            enabled: true,
        },
    });
}

export type LinkResult = "linked" | "invalid" | "taken";

// Links the place to the channel whose code this is, moving it from wherever it answered before.
// A place another factory linked stays theirs until they unlink it.
export async function linkPlace(kind: BotChannelKind, placeId: string, code: string): Promise<LinkResult> {
    const db = getDb();
    const channel = await db.channel.findFirst({
        where: {
            kind,
            linkCode: code,
            linkCodeExpiresAt: { gt: new Date() },
        },
        select: { id: true },
    });
    if (!channel) {
        return "invalid";
    }
    const current = await channelInPlace(kind, placeId);
    if (current && current.id !== channel.id) {
        return "taken";
    }
    await db.channel.update({
        where: { id: channel.id },
        data: {
            placeId,
            linkCode: null,
            linkCodeExpiresAt: null,
        },
    });
    return "linked";
}

// Null until someone sends the code.
export async function channelPlace(factoryId: string, channelId: string) {
    const channel = await getDb().channel.findFirst({
        where: {
            id: channelId,
            factoryId,
        },
        select: { placeId: true },
    });
    return channel?.placeId ?? null;
}

export async function unlinkChannel(factoryId: string, channelId: string) {
    await getDb().channel.updateMany({
        where: {
            id: channelId,
            factoryId,
        },
        data: {
            placeId: null,
            linkCode: null,
            linkCodeExpiresAt: null,
        },
    });
}
