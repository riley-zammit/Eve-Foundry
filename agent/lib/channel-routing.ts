import { BOT_CHANNEL_PLACES, type BotChannelKind } from "@foundry/factory";
import type { SessionAuthContext } from "eve/context";

// Every bot channel in agent/channels/ hands its messages here. A message runs the factory linked
// to the place it came from, the same way the eve channel pins the builder's factory: the first
// message's auth carries `factoryId`, and the dynamic agent files read it from there.

export type InboundMessage = {
    kind: BotChannelKind;
    // The platform's id for where it came from. See BOT_CHANNEL_PLACES.
    placeId: string;
    text: string;
    // The sender, as the platform's channel identifies them. Null drops the message.
    auth: SessionAuthContext | null;
    // Posts a note back where the message came from, without running the agent.
    reply: (text: string) => Promise<unknown>;
};

const JUST_LINKED = "This message linked this place to you with a code from the Foundry builder, so people here can message you now. Reply with one short sentence saying you're connected and what you can help with.";

// A new message: a link code links its place, then the place's factory answers when its channel is
// on. A place with no factory gets a note on how to link it.
export async function routeMessage({ kind, placeId, text, auth, reply }: InboundMessage) {
    if (!auth) {
        return null;
    }
    const { channelInPlace, linkCodeIn, linkPlace } = await import("@foundry/factory/channels");
    const place = BOT_CHANNEL_PLACES[kind];
    const code = linkCodeIn(text);
    if (code) {
        const result = await linkPlace(kind, placeId, code);
        if (result === "invalid") {
            await reply("That link code doesn't work. A code works once, for an hour. Get a new one from the channel in Foundry.");
            return null;
        }
        if (result === "taken") {
            await reply(`This ${place} is already linked to another factory. Unlink it there first.`);
            return null;
        }
    }
    const channel = await channelInPlace(kind, placeId);
    if (!channel) {
        await reply(`This ${place} isn't linked to a Foundry factory yet. Open the factory in Foundry, select its channel, and send the link code it shows here.`);
        return null;
    }
    if (!channel.enabled) {
        return null;
    }
    return {
        auth: withFactory(auth, channel.factoryId),
        context: code ? [JUST_LINKED] : [],
    };
}

// A message that can't link or get a note, like an edit: it runs the place's factory or nothing.
export async function routeQuietly(kind: BotChannelKind, placeId: string, auth: SessionAuthContext | null) {
    if (!auth) {
        return null;
    }
    const { channelInPlace } = await import("@foundry/factory/channels");
    const channel = await channelInPlace(kind, placeId);
    if (!channel?.enabled) {
        return null;
    }
    return { auth: withFactory(auth, channel.factoryId) };
}

function withFactory(auth: SessionAuthContext, factoryId: string) {
    return {
        ...auth,
        attributes: {
            ...auth.attributes,
            factoryId,
        },
    };
}
