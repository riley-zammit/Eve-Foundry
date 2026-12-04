import { getDb } from "@foundry/factory/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signUpWithCookie } from "../../../../test/support/accounts";
import { actAs } from "../../../../test/support/actions";
import { resetDatabase } from "../../../../test/support/database";
import { channelBots, channelPlace, startChannelLink, unlinkChannel } from "../../app/factories/channels";

vi.mock("next/headers", async () => (await import("../../../../test/support/actions")).nextHeaders);
vi.mock("next/navigation", async () => (await import("../../../../test/support/actions")).nextNavigation);

// Linking a factory's bot channel from the builder, through the real actions and a real database.
// test/agent/lib/channels/routing.test.ts covers the bot's side.

let factoryId: string;

async function createChannel(kind: string, placeId: string | null = null) {
    return getDb().channel.create({
        data: {
            factoryId,
            kind,
            placeId,
        },
    });
}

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
    actAs(ada.cookie);
});

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("startChannelLink", () => {
    it("saves a new code for the channel", async () => {
        const channel = await createChannel("discord");

        const linkCode = await startChannelLink(factoryId, channel.id);

        expect(linkCode.code).toMatch(/^foundry-[a-z0-9]{10}$/);
        expect(linkCode.expiresAt).toBeGreaterThan(Date.now());
        const saved = await getDb().channel.findUniqueOrThrow({ where: { id: channel.id } });
        expect(saved.linkCode).toBe(linkCode.code);
    });

    it("refuses the web chat, which has no bot", async () => {
        const channel = await createChannel("web");

        const start = startChannelLink(factoryId, channel.id);

        await expect(start).rejects.toThrow();
        const saved = await getDb().channel.findUniqueOrThrow({ where: { id: channel.id } });
        expect(saved.linkCode).toBeNull();
    });
});

describe("channelBots", () => {
    it("tells the builder where people add each bot", async () => {
        vi.stubEnv("DISCORD_INSTALL_URL", "https://discord.com/oauth2/authorize?client_id=1");
        vi.stubEnv("TELEGRAM_BOT_USERNAME", "foundry_bot");

        const bots = await channelBots();

        expect(bots).toEqual({
            discordInstallUrl: "https://discord.com/oauth2/authorize?client_id=1",
            telegramUsername: "foundry_bot",
        });
    });

    it("has no bots until the deployment sets them up", async () => {
        vi.stubEnv("DISCORD_INSTALL_URL", "");
        vi.stubEnv("TELEGRAM_BOT_USERNAME", "");

        const bots = await channelBots();

        expect(bots).toEqual({
            discordInstallUrl: null,
            telegramUsername: null,
        });
    });
});

describe("channelPlace", () => {
    it("reports where the channel answers", async () => {
        const linked = await createChannel("discord", "1100000000000000001");
        const unlinked = await createChannel("telegram");

        const linkedPlace = await channelPlace(factoryId, linked.id);
        const unlinkedPlace = await channelPlace(factoryId, unlinked.id);

        expect(linkedPlace).toBe("1100000000000000001");
        expect(unlinkedPlace).toBeNull();
    });
});

describe("unlinkChannel", () => {
    it("clears the place and any code", async () => {
        const channel = await createChannel("discord", "1100000000000000001");
        await startChannelLink(factoryId, channel.id);

        await unlinkChannel(factoryId, channel.id);

        const saved = await getDb().channel.findUniqueOrThrow({ where: { id: channel.id } });
        expect(saved.placeId).toBeNull();
        expect(saved.linkCode).toBeNull();
        expect(saved.linkCodeExpiresAt).toBeNull();
    });
});
