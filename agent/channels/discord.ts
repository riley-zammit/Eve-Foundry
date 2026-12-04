import { connectDiscordCredentials } from "@vercel/connect/eve";
import { defaultDiscordAuth, discordChannel, type DiscordCommandOption } from "eve/channels/discord";
import { routeMessage } from "../lib/channels/routing";

// Foundry's Discord bot, answering its `/ask` command in any server it's added to. Each server, or
// DM with the bot, answers as the factory linked to it.
export default discordChannel({
    credentials: connectDiscordCredentials("discord/foundry"),
    onCommand: (ctx, interaction) => routeMessage({
        kind: "discord",
        placeId: interaction.guildId ?? `dm:${interaction.channelId}`,
        text: optionText(interaction.options),
        auth: defaultDiscordAuth(interaction),
        reply: (text) => ctx.discord.sendChannelMessage(text),
    }),
    // A custom onCommand drops every button press until this is set. A press resumes a session
    // that already has its factory.
    onAnswers: (ctx) => ({ auth: ctx.defaultAuth }),
});

// Every value the command was given, so a link code in any option counts.
function optionText(options: readonly DiscordCommandOption[]): string {
    const parts = options.map((option) => (option.value === undefined ? optionText(option.options) : String(option.value)));
    return parts.join(" ");
}
