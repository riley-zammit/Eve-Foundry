import { linkPlace } from "@foundry/factory/channels";
import { expect, test, type Page } from "@playwright/test";
import { db, resetDatabase, signInAs } from "../../../test/support/e2e";
import { seedFactory } from "../../../test/support/seed";
import { DISCORD_INSTALL_URL, TELEGRAM_BOT_USERNAME } from "./bots";

// Linking a bot channel from its inspector: the steps for each place it can answer, then how
// people there message the factory once the bot gets the code. The bot's side is played by
// linkPlace, which is what agent/lib/channels/routing.ts calls when a code arrives.

let factoryId: string;

test.beforeEach(async ({ context }) => {
    await resetDatabase();
    const { userId } = await signInAs(context, "ada@example.com");
    const factory = await seedFactory({
        name: "Support Desk",
        ownerId: userId,
    });
    factoryId = factory.id;
});

async function openChannel(page: Page, kind: "discord" | "telegram", label: string) {
    await db().channel.create({
        data: {
            factoryId,
            kind,
        },
    });
    await page.goto(`/factories/${factoryId}`);
    await page.getByText(label, { exact: true }).click();
}

async function getCode(page: Page) {
    await page.getByRole("button", { name: "Get a link code" }).click();
    const code = page.getByText(/^foundry-[a-z0-9]{10}$/).first();
    await expect(code).toBeVisible();
    return code.innerText();
}

test("a Discord server links with /ask, then says how people there use it", async ({ page }) => {
    await openChannel(page, "discord", "Discord");
    const where = page.getByLabel("Where should it answer?");
    await expect(where).toHaveValue("group");
    await expect(page.getByText(/^Everyone in the server can message this factory/)).toBeVisible();

    const code = await getCode(page);
    const addBot = page.getByRole("link", { name: "Add Foundry's bot to your server" });
    await expect(addBot).toHaveAttribute("href", DISCORD_INSTALL_URL);
    await expect(page.getByText(/^Waiting for the bot to get the code/)).toBeVisible();

    await where.selectOption("private");
    await expect(page.getByText(/^Open a DM with the bot/)).toBeVisible();

    const result = await linkPlace("discord", "1100000000000000001", code);
    expect(result).toBe("linked");
    await expect(page.getByText(/^Answers in a Discord server/)).toContainText("Anyone there can type /ask");
});

test("a Telegram chat or group links through the bot's start links", async ({ page }) => {
    await openChannel(page, "telegram", "Telegram");
    const where = page.getByLabel("Where should it answer?");
    await expect(where).toHaveValue("private");

    const code = await getCode(page);
    const openChat = page.getByRole("link", { name: `Open a chat with @${TELEGRAM_BOT_USERNAME}` });
    await expect(openChat).toHaveAttribute("href", `https://t.me/${TELEGRAM_BOT_USERNAME}?start=${code}`);

    await where.selectOption("group");
    const addToGroup = page.getByRole("link", { name: `Add @${TELEGRAM_BOT_USERNAME} to a group` });
    await expect(addToGroup).toHaveAttribute("href", `https://t.me/${TELEGRAM_BOT_USERNAME}?startgroup=${code}`);
    await expect(page.getByText(`/start@${TELEGRAM_BOT_USERNAME} ${code}`, { exact: true })).toBeVisible();

    const result = await linkPlace("telegram", "-1001234567890", code);
    expect(result).toBe("linked");
    await expect(page.getByText(/^Answers in a Telegram group/)).toContainText(`/ask@${TELEGRAM_BOT_USERNAME}`);
});
