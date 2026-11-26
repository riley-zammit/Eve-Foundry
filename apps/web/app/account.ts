import { signedInUser } from "@foundry/factory/accounts";
import { ownsFactory } from "@foundry/factory/db";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

// Read once per request, however many components ask.
const currentUser = cache(async () => signedInUser(await headers()));

// The signed-in person. Anyone else goes to sign in.
export async function requireUser() {
    const user = await currentUser();
    if (!user) {
        redirect("/sign-in");
    }
    return user;
}

// Every server action that takes a factory id checks it first: the id comes from the browser, so
// it could be anyone's.
export async function requireFactoryOwner(factoryId: string) {
    const user = await requireUser();
    const isOwner = await ownsFactory(user.id, factoryId);
    if (!isOwner) {
        throw new Error("This factory doesn't exist.");
    }
    return user;
}
