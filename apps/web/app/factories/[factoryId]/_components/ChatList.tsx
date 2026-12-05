"use client";

import type { ChatSummary } from "@foundry/factory";
import { useEffect, useState, type ReactNode } from "react";
import { listChats } from "../../chats";
import { CHANNEL_LABELS } from "./builder";

// Brand marks from Simple Icons. Web chat is anything on the eve channel, like the builder's chat.
const CHANNEL_ICONS: Record<string, ReactNode> = {
    web: (
        <svg viewBox="0 0 16 16" fill="none" stroke="#38bdf8" strokeWidth="1.5" strokeLinejoin="round" className="h-4 w-4">
            <path d="M2.5 3h11v7.5h-6l-3 2.5v-2.5h-2z" />
        </svg>
    ),
    discord: (
        <svg viewBox="0 0 24 24" fill="#5865F2" className="h-4 w-4">
            <path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
        </svg>
    ),
    telegram: (
        <svg viewBox="0 0 24 24" fill="#26A5E4" className="h-4 w-4">
            <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
        </svg>
    ),
};

// Takes the library's place while the chat is open: every conversation with the factory, from any
// channel, most recent first. It loads again each time the builder's own turn ends, so a new chat
// shows up once it's answered.
export function ChatList({
    factoryId,
    currentSessionId,
    isWorking,
}: {
    factoryId: string;
    currentSessionId: string | null;
    isWorking: boolean;
}) {
    const [chats, setChats] = useState<ChatSummary[] | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);

    useEffect(() => {
        if (isWorking) {
            return;
        }
        let cancelled = false;
        listChats(factoryId).then(
            (loaded) => {
                if (cancelled) {
                    return;
                }
                setChats(loaded);
                setLoadFailed(false);
            },
            () => {
                if (!cancelled) {
                    setLoadFailed(true);
                }
            },
        );
        return () => {
            cancelled = true;
        };
    }, [factoryId, isWorking]);

    return (
        <aside className="flex w-64 shrink-0 flex-col gap-3 overflow-y-auto border-r border-zinc-800 bg-zinc-950 p-3">
            <h2 className="px-1 text-xs font-semibold tracking-wide text-zinc-300 uppercase">Chats</h2>
            {loadFailed && <p className="px-1 text-xs text-red-400">Couldn&apos;t load chats.</p>}
            {chats?.length === 0 && <p className="px-1 text-xs text-zinc-500">No chats yet. Messages from every channel show up here.</p>}
            <ul className="flex flex-col gap-0.5">
                {chats?.map((chat) => {
                    const label = CHANNEL_LABELS[chat.channel] ?? chat.channel;
                    const isCurrent = chat.sessionId === currentSessionId;
                    return (
                        <li
                            key={chat.sessionId}
                            aria-current={isCurrent ? "true" : undefined}
                            className={`flex items-center gap-2 rounded-md px-2 py-1.5 ${isCurrent ? "bg-zinc-800" : ""}`}
                        >
                            <span role="img" aria-label={label} title={label} className="shrink-0">
                                {CHANNEL_ICONS[chat.channel] ?? CHANNEL_ICONS.web}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-sm text-zinc-100">{chat.title || "Untitled chat"}</span>
                            <span className="shrink-0 text-[11px] text-zinc-500">{formatWhen(chat.lastMessageAt)}</span>
                        </li>
                    );
                })}
            </ul>
        </aside>
    );
}

// The time for today's chats, the date for older ones.
function formatWhen(date: Date) {
    const isToday = date.toDateString() === new Date().toDateString();
    if (isToday) {
        return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    }
    return date.toLocaleDateString([], { month: "short", day: "numeric" });
}
