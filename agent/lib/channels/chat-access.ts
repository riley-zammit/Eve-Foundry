import { HttpError, type AuthFn } from "eve/channels/auth";
import type { SessionAuthContext } from "eve/context";

const BUILDER_AUTHENTICATOR = "foundry";

// A person signed in to the builder. The builder's chat is same-origin, so their session cookie
// comes along with every request.
export const builderSession: AuthFn<Request> = async (request) => {
    const { signedInUser } = await import("@foundry/factory/accounts");
    const user = await signedInUser(request.headers);
    if (!user) {
        return null;
    }
    return {
        authenticator: BUILDER_AUTHENTICATOR,
        principalId: user.id,
        principalType: "user",
        attributes: {
            email: user.email,
            name: user.name,
        },
    };
};

// The factory a message may chat with. People reach only factories they own, and must name one.
// Operators (`eve dev`, this Vercel project's own tokens) reach any, or none for the bare agent.
export async function chatFactory(caller: SessionAuthContext, factoryId: string | null) {
    const isPerson = caller.principalType === "user";
    if (!factoryId) {
        if (isPerson) {
            throw new HttpError(400, {
                code: "factory_required",
                message: "Open a factory to chat with it.",
            });
        }
        return null;
    }
    const { getFactorySummary } = await import("@foundry/factory/db");
    const factory = await getFactorySummary(factoryId);
    const isOwner = caller.authenticator === BUILDER_AUTHENTICATOR && factory?.ownerId === caller.principalId;
    if (!factory || (isPerson && !isOwner)) {
        // The same answer either way, so factory ids can't be probed.
        throw new HttpError(404, {
            code: "factory_not_found",
            message: "This factory doesn't exist.",
        });
    }
    return {
        id: factoryId,
        name: factory.name,
    };
}
