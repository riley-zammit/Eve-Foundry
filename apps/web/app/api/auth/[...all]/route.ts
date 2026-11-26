import { auth } from "@foundry/factory/accounts";
import { toNextJsHandler } from "better-auth/next-js";

// Better Auth's endpoints: sign up, sign in, sign out. The account forms call them from the
// browser, so its rate limits and origin checks apply.
export const { GET, POST } = toNextJsHandler(auth);
