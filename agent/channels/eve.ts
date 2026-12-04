import { eveChannel, defaultEveAuth } from "eve/channels/eve";
import { localDev, vercelOidc } from "eve/channels/auth";
import { FACTORY_HEADER } from "@foundry/factory";
import { builderSession, chatFactory } from "../lib/channels/chat-access";

export default eveChannel({
    auth: [
        // People signed in to the builder.
        builderSession,
        // Lets the eve TUI and your Vercel deployments reach the deployed agent.
        vercelOidc(),
        // Open on localhost for `eve dev` and the REPL; ignored in production.
        localDev(),
    ],
    // Pins the requested factory into session auth once the caller may chat with it. The first
    // message's auth becomes the session's initiator, which the dynamic agent files read the
    // factory from.
    async onMessage(ctx) {
        const auth = defaultEveAuth(ctx);
        if (!auth) {
            return { auth };
        }
        const factoryId = ctx.eve.request.headers.get(FACTORY_HEADER);
        const factory = await chatFactory(auth, factoryId);
        if (!factory) {
            return { auth };
        }
        return {
            auth: {
                ...auth,
                attributes: {
                    ...auth.attributes,
                    factoryId: factory.id,
                },
            },
            title: factory.name,
        };
    },
});
