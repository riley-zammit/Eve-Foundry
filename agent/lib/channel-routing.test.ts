import { startChannelLink } from "@foundry/factory/channels";
import { getDb } from "@foundry/factory/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDatabase } from "../../test/database";
import { routeMessage, routeQuietly, type InboundMessage } from "./channel-routing";

// Which factory a message on Foundry's shared bots runs, and how a place gets linked, against a
// real database.

const SLACK_TEAM = "T0123";
const OTHER_SLACK_TEAM = "T0456";

const SENDER = {
    authenticator: "slack",
    principalId: "slack:T0123:U0001",
    principalType: "user",
    attributes: { user_id: "U0001" },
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

function slackMessage(text: string, placeId = SLACK_TEAM): InboundMessage {
    return {
        kind: "slack",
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
        const { factoryId, channelId } = await createChannel("Support Desk", "slack");
        const { code } = await startChannelLink(factoryId, channelId);

        const routed = await routeMessage(slackMessage(`<@UBOT> ${code}`));

        expect(routed?.auth.attributes.factoryId).toBe(factoryId);
        expect(routed?.auth.principalId).toBe(SENDER.principalId);
        expect(routed?.context).toHaveLength(1);
        expect(replies).toEqual([]);
        const channel = await getDb().channel.findUniqueOrThrow({ where: { id: channelId } });
        expect(channel.placeId).toBe(SLACK_TEAM);
        expect(channel.linkCode).toBeNull();
    });

    it("runs a linked place's factory for every message after", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "slack");
        const { code } = await startChannelLink(factoryId, channelId);
        await routeMessage(slackMessage(code));

        const routed = await routeMessage(slackMessage("Who's on call?"));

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
        await createChannel("Support Desk", "slack");

        const routed = await routeMessage(slackMessage("Who's on call?"));

        expect(routed).toBeNull();
        expect(replies).toHaveLength(1);
        expect(replies[0]).toContain("isn't linked");
    });

    it("refuses a code that expired, and links nothing", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "slack");
        const { code } = await startChannelLink(factoryId, channelId);
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(Date.now() + 61 * 60 * 1000);

        const routed = await routeMessage(slackMessage(code));

        expect(routed).toBeNull();
        expect(replies[0]).toContain("doesn't work");
        expect(await placeOf(channelId)).toBeNull();
    });

    it("refuses a code for another platform's channel", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "discord");
        const { code } = await startChannelLink(factoryId, channelId);

        const routed = await routeMessage(slackMessage(code));

        expect(routed).toBeNull();
        expect(await placeOf(channelId)).toBeNull();
    });

    it("refuses a code that was replaced by a newer one", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "slack");
        const { code: oldCode } = await startChannelLink(factoryId, channelId);
        await startChannelLink(factoryId, channelId);

        const routed = await routeMessage(slackMessage(oldCode));

        expect(routed).toBeNull();
        expect(await placeOf(channelId)).toBeNull();
    });

    it("keeps a place linked to the factory that linked it first", async () => {
        const first = await createChannel("Support Desk", "slack");
        const second = await createChannel("Sales", "slack");
        const { code: firstCode } = await startChannelLink(first.factoryId, first.channelId);
        const { code: secondCode } = await startChannelLink(second.factoryId, second.channelId);
        await routeMessage(slackMessage(firstCode));

        const routed = await routeMessage(slackMessage(secondCode));

        expect(routed).toBeNull();
        expect(replies[0]).toContain("already linked");
        expect(await placeOf(first.channelId)).toBe(SLACK_TEAM);
        expect(await placeOf(second.channelId)).toBeNull();
    });

    it("moves a channel to the last place its code was sent from", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "slack");
        const { code: firstCode } = await startChannelLink(factoryId, channelId);
        await routeMessage(slackMessage(firstCode));
        const { code: secondCode } = await startChannelLink(factoryId, channelId);
        await routeMessage(slackMessage(secondCode, OTHER_SLACK_TEAM));

        const oldPlace = await routeMessage(slackMessage("Who's on call?"));

        expect(oldPlace).toBeNull();
        expect(await placeOf(channelId)).toBe(OTHER_SLACK_TEAM);
    });

    it("ignores a place whose channel is off", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "slack", false);
        const { code } = await startChannelLink(factoryId, channelId);

        const linking = await routeMessage(slackMessage(code));
        const later = await routeMessage(slackMessage("Who's on call?"));

        expect(linking).toBeNull();
        expect(later).toBeNull();
        expect(replies).toEqual([]);
        expect(await placeOf(channelId)).toBe(SLACK_TEAM);
    });

    it("drops a message without a sender", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "slack");
        const { code } = await startChannelLink(factoryId, channelId);

        const routed = await routeMessage({
            ...slackMessage(code),
            auth: null,
        });

        expect(routed).toBeNull();
        expect(await placeOf(channelId)).toBeNull();
    });
});

describe("routeQuietly", () => {
    it("runs a linked place's factory", async () => {
        const { factoryId, channelId } = await createChannel("Support Desk", "slack");
        const { code } = await startChannelLink(factoryId, channelId);
        await routeMessage(slackMessage(code));

        const routed = await routeQuietly("slack", SLACK_TEAM, SENDER);

        expect(routed?.auth.attributes.factoryId).toBe(factoryId);
    });

    it("drops a message from an unlinked place", async () => {
        await createChannel("Support Desk", "slack");

        const routed = await routeQuietly("slack", SLACK_TEAM, SENDER);

        expect(routed).toBeNull();
    });
});
