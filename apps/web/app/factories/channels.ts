"use server";

import * as links from "@foundry/factory/channels";
import { requireFactoryOwner, requireUser } from "../account";

export type ChannelLinkCode = {
    code: string;
    expiresAt: number;
};

// Foundry's bots on this deployment. Each is null until the deployment sets its bot up.
export type ChannelBots = {
    // Where people add the Discord bot to a server.
    discordInstallUrl: string | null;
    // The Telegram bot's username, without `@`.
    telegramUsername: string | null;
};

// A code that links a bot channel to the place it's sent from. Replaces the channel's last code.
export async function startChannelLink(factoryId: string, channelId: string): Promise<ChannelLinkCode> {
    await requireFactoryOwner(factoryId);
    const { code, expiresAt } = await links.startChannelLink(factoryId, channelId);
    return {
        code,
        expiresAt,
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

// What a channel's linking steps point people to.
export async function channelBots(): Promise<ChannelBots> {
    await requireUser();
    return {
        discordInstallUrl: process.env.DISCORD_INSTALL_URL || null,
        telegramUsername: process.env.TELEGRAM_BOT_USERNAME || null,
    };
}
