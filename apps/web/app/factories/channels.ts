"use server";

import type { BotChannelKind } from "@foundry/factory";
import * as links from "@foundry/factory/channels";
import { requireFactoryOwner } from "../account";

export type ChannelLinkCode = {
    code: string;
    expiresAt: number;
    // Where people add Foundry's bot. Null until this deployment sets one for the platform.
    installUrl: string | null;
};

// A code that links a bot channel to the place it's sent from. Replaces the channel's last code.
export async function startChannelLink(factoryId: string, channelId: string): Promise<ChannelLinkCode> {
    await requireFactoryOwner(factoryId);
    const { kind, code, expiresAt } = await links.startChannelLink(factoryId, channelId);
    return {
        code,
        expiresAt,
        installUrl: installUrl(kind, code),
    };
}

// The builder asks this while it waits for someone to send the code.
export async function channelPlace(factoryId: string, channelId: string) {
    await requireFactoryOwner(factoryId);
    return links.channelPlace(factoryId, channelId);
}

export async function unlinkChannel(factoryId: string, channelId: string) {
    await requireFactoryOwner(factoryId);
    await links.unlinkChannel(factoryId, channelId);
}

// Telegram's link opens a private chat that sends the bot `/start <code>`.
function installUrl(kind: BotChannelKind, code: string) {
    if (kind === "telegram") {
        const bot = process.env.TELEGRAM_BOT_USERNAME;
        return bot ? `https://t.me/${bot}?start=${code}` : null;
    }
    const urls = {
        slack: process.env.SLACK_INSTALL_URL,
        discord: process.env.DISCORD_INSTALL_URL,
        teams: process.env.TEAMS_INSTALL_URL,
    };
    return urls[kind] || null;
}
