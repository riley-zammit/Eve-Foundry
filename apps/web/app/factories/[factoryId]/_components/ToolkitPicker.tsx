"use client";

import type { AgentData, FactoryData } from "@foundry/factory";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ATTACHED_GROUPS, attachedItems, ITEM_COLORS, searchToolkit, toolkitEntries, type AttachedItem, type LibraryItem, type ToolkitEntry } from "./builder";

// Opened from the + on an agent card: the whole toolkit in one searchable list, with what the
// agent already has ticked. Picking an item adds or removes it and leaves the list open, so
// several can be added in one go.
export function ToolkitPicker({
    agent,
    factory,
    onAttach,
    onDetach,
    onClose,
}: {
    agent: AgentData;
    factory: FactoryData;
    onAttach: (agent: AgentData, item: LibraryItem) => void;
    onDetach: (agent: AgentData, item: AttachedItem) => void;
    onClose: () => void;
}) {
    const [query, setQuery] = useState("");
    const [activeIndex, setActiveIndex] = useState(0);
    const listRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        function onKeyDown(event: globalThis.KeyboardEvent) {
            if (event.key === "Escape") {
                onClose();
            }
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [onClose]);

    const matches = searchToolkit(toolkitEntries(factory), query);
    const attached = attachedItems(agent, factory);

    function isAttached(entry: ToolkitEntry) {
        return attached.some((item) => item.collection === entry.collection && item.id === entry.id);
    }

    function toggle(entry: ToolkitEntry) {
        if (isAttached(entry)) {
            onDetach(agent, entry);
            return;
        }
        onAttach(agent, entry);
    }

    function moveActive(index: number) {
        const next = Math.min(Math.max(index, 0), matches.length - 1);
        setActiveIndex(next);
        listRef.current?.querySelector(`[data-index="${next}"]`)?.scrollIntoView({ block: "nearest" });
    }

    function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
        if (event.key === "ArrowDown") {
            event.preventDefault();
            moveActive(activeIndex + 1);
        }
        if (event.key === "ArrowUp") {
            event.preventDefault();
            moveActive(activeIndex - 1);
        }
        const activeEntry = matches[activeIndex];
        if (event.key === "Enter" && activeEntry) {
            event.preventDefault();
            toggle(activeEntry);
        }
    }

    const title = `Add to ${agent.name || "this agent"}`;

    return (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-6 pt-[15vh]" onClick={onClose}>
            <div
                role="dialog"
                aria-label={title}
                className="flex max-h-[70vh] w-full max-w-md flex-col gap-2 rounded-lg border border-zinc-800 bg-zinc-950 p-3"
                onClick={(event) => event.stopPropagation()}
            >
                <div className="flex items-center justify-between gap-4 px-1">
                    <h2 className="truncate text-sm font-semibold text-zinc-100">{title}</h2>
                    <button type="button" onClick={onClose} aria-label="Close" className="rounded-md px-2 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
                        ×
                    </button>
                </div>
                <input
                    autoFocus
                    value={query}
                    onChange={(event) => {
                        setQuery(event.target.value);
                        setActiveIndex(0);
                    }}
                    onKeyDown={onSearchKeyDown}
                    placeholder="Search skills, plugins, tools, and connections"
                    aria-label="Search the toolkit"
                    className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-zinc-600"
                />
                <div ref={listRef} className="flex min-h-0 flex-col gap-2 overflow-y-auto">
                    {matches.length === 0 && <p className="px-1 py-2 text-xs text-zinc-500">Nothing in the toolkit matches.</p>}
                    {ATTACHED_GROUPS.map(({ collection, label }) => {
                        const groupEntries = matches.filter((entry) => entry.collection === collection);
                        if (groupEntries.length === 0) {
                            return null;
                        }
                        return (
                            <section key={collection} className="flex flex-col gap-0.5">
                                <h3 className="px-1 text-[10px] font-semibold tracking-widest uppercase" style={{ color: ITEM_COLORS[collection] }}>
                                    {label}
                                </h3>
                                {groupEntries.map((entry) => {
                                    const index = matches.indexOf(entry);
                                    const isOn = isAttached(entry);
                                    return (
                                        <button
                                            key={entry.id}
                                            type="button"
                                            data-index={index}
                                            aria-pressed={isOn}
                                            onClick={() => toggle(entry)}
                                            onMouseMove={() => setActiveIndex(index)}
                                            className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-left ${index === activeIndex ? "bg-zinc-800" : ""}`}
                                        >
                                            <span className="flex min-w-0 flex-1 flex-col">
                                                <span className="truncate text-sm text-zinc-100">{entry.name}</span>
                                                {entry.detail && <span className="truncate text-xs text-zinc-500">{entry.detail}</span>}
                                            </span>
                                            <span aria-hidden className={`shrink-0 text-sm ${isOn ? "text-emerald-400" : "text-transparent"}`}>✓</span>
                                        </button>
                                    );
                                })}
                            </section>
                        );
                    })}
                </div>
                <p className="px-1 text-[11px] text-zinc-600">↑↓ to move · Enter to add or remove · Esc to close</p>
            </div>
        </div>
    );
}
