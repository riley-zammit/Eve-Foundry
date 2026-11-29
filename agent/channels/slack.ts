import { connectSlackCredentials } from "@vercel/connect/eve";
import { defaultSlackAuth, slackChannel, type SlackInboundMessageContext, type SlackMessage } from "eve/channels/slack";
import { routeMessage, routeQuietly } from "../lib/channel-routing";

// Foundry's Slack app, installed in any number of workspaces. Each workspace answers as the factory
// linked to it. Answers to approvals keep Slack's default: they resume a session that already has
// its factory.
export default slackChannel({
    credentials: connectSlackCredentials("slack/foundry"),
    onAppMention: route,
    onDirectMessage: route,
});

function route(ctx: SlackInboundMessageContext, message: SlackMessage) {
    const placeId = message.installationTeamId ?? message.teamId;
    if (!placeId) {
        return null;
    }
    const auth = defaultSlackAuth(message, ctx);
    // An edit reaches a thread that already has a session, so it neither links nor gets a note.
    if (ctx.edit) {
        return routeQuietly("slack", placeId, auth);
    }
    return routeMessage({
        kind: "slack",
        placeId,
        text: message.text,
        auth,
        reply: (text) => ctx.thread.post(text),
    });
}
