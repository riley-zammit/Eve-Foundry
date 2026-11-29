import { connectTeamsCredentials } from "@vercel/connect/eve";
import { defaultTeamsAuth, teamsChannel } from "eve/channels/teams";
import { routeMessage } from "../lib/channel-routing";

// Foundry's Teams bot. Each organization answers as the factory linked to it. Like Teams' default,
// it answers personal chats and mentions, and never bots.
export default teamsChannel({
    credentials: connectTeamsCredentials("microsoft-teams/foundry"),
    async onMessage(ctx, message) {
        const isFromBot = message.from.role === "bot" || message.from.id === message.recipient.id;
        const isForBot = message.scope === "personal" || message.isBotMentioned;
        const placeId = message.tenantId ?? message.conversation.tenantId;
        if (isFromBot || !isForBot || !placeId) {
            return null;
        }
        const routed = await routeMessage({
            kind: "teams",
            placeId,
            text: message.text,
            auth: defaultTeamsAuth(message),
            reply: (text) => ctx.thread.post(text),
        });
        if (routed) {
            await ctx.thread.startTyping();
        }
        return routed;
    },
    // A custom onMessage rejects every card submission until this is set. A submission resumes a
    // session that already has its factory.
    onAnswers: (_ctx, activity) => ({ auth: defaultTeamsAuth(activity) }),
});
