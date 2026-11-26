import { auth } from "@foundry/factory/accounts";
import { listFactories } from "@foundry/factory/db";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUser } from "./account";
import { createFactory } from "./factories/actions";

export default function Home() {
    return (
        <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-12">
            <header className="flex items-center justify-between">
                <h1 className="text-2xl font-semibold">Foundry</h1>
                <Suspense fallback={null}>
                    <AccountMenu />
                </Suspense>
            </header>
            <form action={createFactory} className="flex gap-2">
                <input
                    name="name"
                    placeholder="New factory name"
                    className="flex-1 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-zinc-500"
                />
                <button className="rounded-md bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-900 hover:bg-white">
                    Create
                </button>
            </form>
            <Suspense fallback={<p className="text-sm text-zinc-500">Loading factories…</p>}>
                <FactoryList />
            </Suspense>
        </main>
    );
}

async function AccountMenu() {
    const user = await requireUser();
    return (
        <div className="flex items-center gap-3 text-sm text-zinc-400">
            <span>{user.email}</span>
            <form action={signOut}>
                <button className="hover:text-white">Sign out</button>
            </form>
        </div>
    );
}

async function signOut() {
    "use server";
    await auth.api.signOut({ headers: await headers() });
    redirect("/sign-in");
}

async function FactoryList() {
    await connection();
    const user = await requireUser();
    const factories = await listFactories(user.id);

    if (factories.length === 0) {
        return <p className="text-sm text-zinc-500">No factories yet.</p>;
    }

    return (
        <ul className="flex flex-col divide-y divide-zinc-800 rounded-md border border-zinc-800">
            {factories.map((factory) => (
                <li key={factory.id}>
                    <Link href={`/factories/${factory.id}`} className="flex justify-between px-4 py-3 hover:bg-zinc-900">
                        <span>{factory.name}</span>
                        <span className="text-xs text-zinc-500">{factory.updatedAt.toLocaleString()}</span>
                    </Link>
                </li>
            ))}
        </ul>
    );
}
