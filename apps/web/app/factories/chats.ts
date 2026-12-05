"use server";

import * as chats from "@foundry/factory/chats";
import { requireFactoryOwner } from "../account";

// Every conversation with the factory, from any channel, most recent first.
export async function listChats(factoryId: string) {
    await requireFactoryOwner(factoryId);
    return chats.listChats(factoryId);
}
