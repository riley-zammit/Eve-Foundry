"use client";

import { createAuthClient } from "better-auth/client";
import Link from "next/link";
import { useState, type FormEvent } from "react";

const authClient = createAuthClient();

const MIN_PASSWORD_LENGTH = 8;
const INPUT_CLASS = "rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-zinc-500";

const COPY = {
    "sign-in": {
        title: "Sign in to Foundry",
        submit: "Sign in",
        pending: "Signing in…",
        switchPrompt: "No account yet?",
        switchLabel: "Sign up",
        switchHref: "/sign-up",
    },
    "sign-up": {
        title: "Create your Foundry account",
        submit: "Sign up",
        pending: "Creating your account…",
        switchPrompt: "Already have an account?",
        switchLabel: "Sign in",
        switchHref: "/sign-in",
    },
};

type Mode = keyof typeof COPY;

// Sign in and sign up share one form; signing up also asks for a name. Both call /api/auth from
// the browser, then load the page the person was headed to.
export function AccountForm({ mode }: { mode: Mode }) {
    const [error, setError] = useState<string | null>(null);
    const [isPending, setIsPending] = useState(false);
    const copy = COPY[mode];
    const isSignUp = mode === "sign-up";

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setIsPending(true);
        setError(null);
        const failure = await sendForm(mode, form);
        if (failure) {
            setError(failure);
            setIsPending(false);
            return;
        }
        // A full load, so every page reads the new session.
        window.location.assign(nextPath());
    }

    return (
        <main className="mx-auto flex w-full max-w-sm flex-col gap-6 px-6 py-24">
            <h1 className="text-2xl font-semibold">{copy.title}</h1>
            <form onSubmit={submit} className="flex flex-col gap-4">
                {isSignUp && (
                    <label className="flex flex-col gap-1.5 text-sm">
                        Name
                        <input name="name" required autoComplete="name" className={INPUT_CLASS} />
                    </label>
                )}
                <label className="flex flex-col gap-1.5 text-sm">
                    Email
                    <input name="email" type="email" required autoComplete="email" className={INPUT_CLASS} />
                </label>
                <label className="flex flex-col gap-1.5 text-sm">
                    Password
                    <input
                        name="password"
                        type="password"
                        required
                        minLength={isSignUp ? MIN_PASSWORD_LENGTH : undefined}
                        autoComplete={isSignUp ? "new-password" : "current-password"}
                        className={INPUT_CLASS}
                    />
                    {isSignUp && <span className="text-xs text-zinc-500">At least {MIN_PASSWORD_LENGTH} characters.</span>}
                </label>
                {error && (
                    <p role="alert" className="text-sm text-red-400">
                        {error}
                    </p>
                )}
                <button
                    disabled={isPending}
                    className="rounded-md bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-900 hover:bg-white disabled:opacity-60"
                >
                    {isPending ? copy.pending : copy.submit}
                </button>
            </form>
            <p className="text-sm text-zinc-500">
                {copy.switchPrompt}{" "}
                <Link href={copy.switchHref} className="text-zinc-300 hover:text-white">
                    {copy.switchLabel}
                </Link>
            </p>
        </main>
    );
}

// The message to show, or null once signed in.
async function sendForm(mode: Mode, form: FormData) {
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    try {
        if (mode === "sign-up") {
            const name = String(form.get("name") ?? "").trim();
            const { error } = await authClient.signUp.email({
                name,
                email,
                password,
            });
            return error ? (error.message ?? "Couldn't create your account. Try again.") : null;
        }
        const { error } = await authClient.signIn.email({
            email,
            password,
        });
        return error ? (error.message ?? "Couldn't sign you in. Try again.") : null;
    } catch {
        return "Couldn't reach Foundry. Check your connection and try again.";
    }
}

// Where the person was headed before the proxy sent them here. Only paths on this site.
function nextPath() {
    const next = new URLSearchParams(window.location.search).get("next") ?? "/";
    const isLocalPath = next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\");
    return isLocalPath ? next : "/";
}
