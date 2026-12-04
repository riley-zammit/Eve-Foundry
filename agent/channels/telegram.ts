import { connectTelegramCredentials } from "@vercel/connect/eve";
import { defaultTelegramAuth, telegramChannel, type TelegramMessage } from "eve/channels/telegram";
import { routeMessage } from "../lib/channels/routing";

// Foundry's Telegram bot. Each chat answers as the factory linked to it. The builder's link opens a
// private chat with `/start <code>`, which links that chat.
const botUsername = process.env.TELEGRAM_BOT_USERNAME;

export default telegramChannel({
    botUsername,
    credentials: connectTelegramCredentials("telegram/foundry-telegram"),
    async onMessage(ctx, message) {
        if (!isForBot(message)) {
            return null;
        }
        const routed = await routeMessage({
            kind: "telegram",
            placeId: message.chat.id,
            text: message.text || message.caption,
            auth: defaultTelegramAuth(message),
            reply: (text) => ctx.telegram.post(text),
        });
        if (routed) {
            await ctx.telegram.startTyping();
        }
        return routed;
    },
});

// Like Telegram's default: every message in a private chat, and in a group only commands, mentions,
// and replies to the bot. Never other bots.
function isForBot(message: TelegramMessage) {
    const text = message.text || message.caption;
    const isEmpty = text.trim().length === 0 && message.attachments.length === 0;
    if (message.from?.isBot !== false || message.chat.type === "channel" || isEmpty) {
        return false;
    }
    if (message.chat.type === "private") {
        return true;
    }
    const isReplyToBot = message.replyToMessage?.from?.isBot === true;
    const command = /^\/\w+(?:@(\w+))?/.exec(text);
    const commandTarget = command?.[1]?.toLowerCase();
    const isCommandForBot = command !== null && (commandTarget === undefined || commandTarget === botUsername?.toLowerCase());
    const isMention = botUsername !== undefined && text.toLowerCase().includes(`@${botUsername.toLowerCase()}`);
    return isReplyToBot || isCommandForBot || isMention;
}
