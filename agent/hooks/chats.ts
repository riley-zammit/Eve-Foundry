import { isChannel } from "eve/channels";
import { defineHook } from "eve/hooks";
import discord from "../channels/discord";
import telegram from "../channels/telegram";
import { factoryIdOf } from "../lib/factory";

// Lists every conversation with a factory in the builder's chats. Each message a turn takes in
// records its session. Only the orchestrator's sessions reach this hook; subagents keep their own.
export default defineHook({
    events: {
        async "delivery.consumed"(event, ctx) {
            const factoryId = factoryIdOf(ctx);
            if (!factoryId) {
                return;
            }
            const texts = event.data.parts.flatMap((part) => (part.kind === "text" ? [part.text] : []));
            // The list is a convenience, so a failed write never fails the turn.
            try {
                const { recordChatMessage } = await import("@foundry/factory/chats");
                await recordChatMessage({
                    sessionId: ctx.session.id,
                    factoryId,
                    channel: channelKind(ctx.channel),
                    text: texts.join(" "),
                    at: ctx.now,
                });
            } catch (error) {
                console.error("Couldn't record the chat", error);
            }
        },
    },
});

// The builder's chat, eve's TUI, and anything else on the eve channel count as web chat.
function channelKind(channel: { kind?: string }) {
    if (isChannel(channel, discord)) {
        return "discord";
    }
    if (isChannel(channel, telegram)) {
        return "telegram";
    }
    return "web";
}
