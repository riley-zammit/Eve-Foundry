import { startChannelLink } from "@foundry/factory/channels";
import { getDb } from "@foundry/factory/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDatabase } from "../../../support/database";
import { routeMessage, type InboundMessage } from "../../../../agent/lib/channels/routing";

// Which factory a message on Foundry's shared bots runs, and how a place gets linked, against a
// real database.

const GUILD = "1100000000000000001";
const OTHER_GUILD = "1100000000000000002";

const SENDER = {
    authenticator: "discord",
    principalId: "discord:2200000000000000001",
    principalType: "user",
    attributes: { userId: "2200000000000000001" },
};

let replies: string[];

async function createChannel(name: string, kind: string, enabled = true) {
    const factory = await getDb().factory.create({
        data: {
            name,
            ownerId: "owner",
            channels: {
                create: {
                    kind,
                    enabled,
                },
            },
        },
        include: { channels: true },
    });
    const [channel] = factory.channels;
    return {
        factoryId: factory.id,
        channelId: channel.id,
    };
}

function discordMessage(text: string, placeId = GUILD): InboundMessage {
    return {
        kind: "discord",
        placeId,
        text,
        auth: SENDER,
        reply: async (reply) => {
            replies.push(reply);
        },
    };
}

async function placeOf(channelId: string) {
    const channel = await getDb().channel.findUniqueOrThrow({ where: { id: channelId } });
    return channel.placeId;
}

beforeEach(async () => {
    await resetDatabase();
    await getDb().user.create({
        data: {
            id: "owner",
            name: "Ada",
            email: "ada@example.com",
        },
    });
    replies = [];
});

afterEach(() => {
    vi.useRealTimers();
});

describe("routeMessage", () => {
    it("links the place a code is sent from and runs its factory", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "discord");
        const { code } = await startChannelLink(factoryId, channelId);

        const routed = await routeMessage(discordMessage(code));

        expect(routed?.auth.attributes.factoryId).toBe(factoryId);
        expect(routed?.auth.principalId).toBe(SENDER.principalId);
        expect(routed?.context).toHaveLength(1);
        expect(replies).toEqual([]);
        const channel = await getDb().channel.findUniqueOrThrow({ where: { id: channelId } });
        expect(channel.placeId).toBe(GUILD);
        expect(channel.linkCode).toBeNull();
    });

    it("finds the code in the /start command Telegram's link sends", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "telegram");
        const { code } = await startChannelLink(factoryId, channelId);

        const routed = await routeMessage({
            ...discordMessage(`/start ${code}`, "5500000001"),
            kind: "telegram",
        });

        expect(routed?.auth.attributes.factoryId).toBe(factoryId);
        expect(await placeOf(channelId)).toBe("5500000001");
    });

    it("runs a linked place's factory for every message after", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "discord");
        const { code } = await startChannelLink(factoryId, channelId);
        await routeMessage(discordMessage(code));

        const routed = await routeMessage(discordMessage("Who's on call?"));

        expect(routed).toEqual({
            auth: {
                ...SENDER,
                attributes: {
                    ...SENDER.attributes,
                    factoryId,
                },
            },
            context: [],
        });
    });

    it("tells an unlinked place how to link it", async () => {
        await createChannel("Support Desk", "discord");

        const routed = await routeMessage(discordMessage("Who's on call?"));

        expect(routed).toBeNull();
        expect(replies).toHaveLength(1);
        expect(replies[0]).toContain("isn't linked");
    });

    it("refuses a code that expired, and links nothing", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "discord");
        const { code } = await startChannelLink(factoryId, channelId);
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(Date.now() + 61 * 60 * 1000);

        const routed = await routeMessage(discordMessage(code));

        expect(routed).toBeNull();
        expect(replies[0]).toContain("doesn't work");
        expect(await placeOf(channelId)).toBeNull();
    });

    it("refuses a code for another platform's channel", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "telegram");
        const { code } = await startChannelLink(factoryId, channelId);

        const routed = await routeMessage(discordMessage(code));

        expect(routed).toBeNull();
        expect(await placeOf(channelId)).toBeNull();
    });

    it("refuses a code that was replaced by a newer one", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "discord");
        const { code: oldCode } = await startChannelLink(factoryId, channelId);
        await startChannelLink(factoryId, channelId);

        const routed = await routeMessage(discordMessage(oldCode));

        expect(routed).toBeNull();
        expect(await placeOf(channelId)).toBeNull();
    });

    it("keeps a place linked to the factory that linked it first", async () => {
        const first = await createChannel("Support Desk", "discord");
        const second = await createChannel("Sales", "discord");
        const { code: firstCode } = await startChannelLink(first.factoryId, first.channelId);
        const { code: secondCode } = await startChannelLink(second.factoryId, second.channelId);
        await routeMessage(discordMessage(firstCode));

        const routed = await routeMessage(discordMessage(secondCode));

        expect(routed).toBeNull();
        expect(replies[0]).toContain("already linked");
        expect(await placeOf(first.channelId)).toBe(GUILD);
        expect(await placeOf(second.channelId)).toBeNull();
    });

    it("moves a channel to the last place its code was sent from", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "discord");
        const { code: firstCode } = await startChannelLink(factoryId, channelId);
        await routeMessage(discordMessage(firstCode));
        const { code: secondCode } = await startChannelLink(factoryId, channelId);
        await routeMessage(discordMessage(secondCode, OTHER_GUILD));

        const oldPlace = await routeMessage(discordMessage("Who's on call?"));

        expect(oldPlace).toBeNull();
        expect(await placeOf(channelId)).toBe(OTHER_GUILD);
    });

    it("ignores a place whose channel is off", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "discord", false);
        const { code } = await startChannelLink(factoryId, channelId);

        const linking = await routeMessage(discordMessage(code));
        const later = await routeMessage(discordMessage("Who's on call?"));

        expect(linking).toBeNull();
        expect(later).toBeNull();
        expect(replies).toEqual([]);
        expect(await placeOf(channelId)).toBe(GUILD);
    });

    it("drops a message without a sender", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "discord");
        const { code } = await startChannelLink(factoryId, channelId);

        const routed = await routeMessage({
            ...discordMessage(code),
            auth: null,
        });

        expect(routed).toBeNull();
        expect(await placeOf(channelId)).toBeNull();
    });
});
