"use server";

import { isAllowedMcpUrl } from "@foundry/factory";
import { requireFactoryOwner } from "../account";

export type McpToolList = {
    tools: string[];
    error?: string;
};

// Asks an MCP server for its tool names. A connection sends its API keys and sign-in token, but
// only to the URL it's saved with, so an unsaved URL edit lists anonymously.
export async function listMcpTools(input: { factoryId: string; connectionId: string; url: string }): Promise<McpToolList> {
    await requireFactoryOwner(input.factoryId);
    if (!isAllowedMcpUrl(input.url)) {
        return { tools: [], error: "Needs a public https URL." };
    }
    const { listMcpServerTools, McpUnauthorizedError } = await import("@foundry/factory/mcp");
    const { loadConnectionHeaders } = await import("@foundry/factory/secrets");
    const { headers, keys, missing } = await loadConnectionHeaders(input);
    if (missing.length > 0) {
        return { tools: [], error: `Set ${missing.join(" and ")} to list this server's tools.` };
    }
    try {
        const token = await signedInToken(input);
        const requestHeaders = token ? { ...headers, authorization: `Bearer ${token}` } : headers;
        const serverTools = await listMcpServerTools(input.url, requestHeaders);
        const tools = serverTools.map((tool) => tool.name);
        return { tools };
    } catch (error) {
        if (error instanceof McpUnauthorizedError) {
            const message = keys.length > 0 ? "The server turned down its API key. Check it, or sign in." : "Sign in to list this server's tools.";
            return { tools: [], error: message };
        }
        const message = error instanceof Error ? error.message : "Couldn't list tools.";
        return { tools: [], error: message };
    }
}

async function signedInToken(input: { factoryId: string; connectionId: string; url: string }) {
    const { connectionToken, isNotSignedIn } = await import("@foundry/factory/auth");
    try {
        const { token } = await connectionToken(input);
        return token;
    } catch (error) {
        if (isNotSignedIn(error)) {
            return undefined;
        }
        throw error;
    }
}

// Deletes the connection's sign-in. Signing in happens in a popup through /oauth/start.
export async function signOutOfConnection(factoryId: string, connectionId: string) {
    await requireFactoryOwner(factoryId);
    const { signOut } = await import("@foundry/factory/auth");
    await signOut(factoryId, connectionId);
}
