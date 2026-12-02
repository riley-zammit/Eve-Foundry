"use client";

import { referenceText } from "@foundry/factory";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { matchingOptions, queryAt, unknownReferences, type ReferenceOption } from "./references";

const MAX_SUGGESTIONS = 8;
const MENU_WIDTH = 256;

// Styles that decide where text wraps, copied to the hidden copy that finds the caret.
const MIRRORED_STYLES = [
    "box-sizing",
    "width",
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
    "font-family",
    "font-size",
    "font-weight",
    "font-style",
    "letter-spacing",
    "line-height",
    "text-transform",
    "word-spacing",
    "tab-size",
];

// A labeled textarea that suggests library items after `@`, like `@tool:generate_image`. Arrow keys
// move, Enter or Tab picks, Escape dismisses. Names the library doesn't have are flagged under it.
// Only the textarea is inside the <label>, so the menu and notes stay out of its name.
export function ReferenceTextarea({
    label,
    value,
    options,
    className,
    onChange,
}: {
    label: string;
    value: string;
    options: ReferenceOption[];
    className: string;
    onChange: (value: string) => void;
}) {
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const pickedCaret = useRef<number | null>(null);
    const [caret, setCaret] = useState<{ index: number; top: number; left: number } | null>(null);
    const [highlighted, setHighlighted] = useState(0);
    const [isDismissed, setIsDismissed] = useState(false);

    const query = caret && !isDismissed ? queryAt(value, caret.index) : null;
    const matches = query ? matchingOptions(options, query.text) : [];
    const suggestions = matches.slice(0, MAX_SUGGESTIONS);
    const active = Math.min(highlighted, suggestions.length - 1);
    // The reference being typed isn't flagged until it's done.
    const typing = query ? `@${query.text}` : null;
    const unknownInText = unknownReferences(value, options);
    const unknown = unknownInText.filter((reference) => referenceText(reference) !== typing);

    // A pick changes the value, so the caret moves after the new text renders.
    useLayoutEffect(() => {
        const textarea = textareaRef.current;
        if (pickedCaret.current === null || !textarea) {
            return;
        }
        textarea.setSelectionRange(pickedCaret.current, pickedCaret.current);
        pickedCaret.current = null;
    });

    // Only measured while an `@` is being typed.
    function trackCaret(textarea: HTMLTextAreaElement) {
        const index = textarea.selectionStart;
        if (!queryAt(textarea.value, index)) {
            setCaret(null);
            return;
        }
        // The menu is placed in the wrapper, which also holds the label above the textarea.
        const position = caretPosition(textarea, index);
        const maxLeft = Math.max(textarea.clientWidth - MENU_WIDTH, 0);
        setCaret({
            index,
            top: textarea.offsetTop + position.top,
            left: textarea.offsetLeft + Math.min(position.left, maxLeft),
        });
    }

    function pick(item: ReferenceOption) {
        if (!query || !caret) {
            return;
        }
        const before = value.slice(0, query.start);
        // Replaces the rest of a word the caret was inside, too.
        const after = value.slice(caret.index).replace(/^[\w:-]*/, "");
        const inserted = /^\s/.test(after) ? referenceText(item) : `${referenceText(item)} `;
        pickedCaret.current = before.length + inserted.length;
        setCaret(null);
        onChange(`${before}${inserted}${after}`);
    }

    function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
        if (suggestions.length === 0) {
            return;
        }
        const isPlainEnter = event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.shiftKey;
        if (event.key === "ArrowDown") {
            event.preventDefault();
            setHighlighted((active + 1) % suggestions.length);
        }
        if (event.key === "ArrowUp") {
            event.preventDefault();
            setHighlighted((active - 1 + suggestions.length) % suggestions.length);
        }
        if (isPlainEnter || event.key === "Tab") {
            event.preventDefault();
            pick(suggestions[active]);
        }
        // Stops here, so an editor around it doesn't close too.
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setIsDismissed(true);
        }
    }

    return (
        <div className="relative flex flex-col gap-1">
            <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-zinc-400">{label}</span>
                <textarea
                    ref={textareaRef}
                    className={className}
                    value={value}
                    aria-autocomplete="list"
                    aria-expanded={suggestions.length > 0}
                    onChange={(event) => {
                        setIsDismissed(false);
                        setHighlighted(0);
                        trackCaret(event.target);
                        onChange(event.target.value);
                    }}
                    onSelect={(event) => trackCaret(event.currentTarget)}
                    onScroll={(event) => trackCaret(event.currentTarget)}
                    onBlur={() => setCaret(null)}
                    onKeyDown={onKeyDown}
                />
            </label>
            {caret && suggestions.length > 0 && (
                <div
                    role="listbox"
                    aria-label="Library items"
                    style={{
                        top: caret.top,
                        left: caret.left,
                        width: MENU_WIDTH,
                    }}
                    className="absolute z-10 flex flex-col overflow-hidden rounded-md border border-zinc-700 bg-zinc-900 py-1 shadow-lg"
                >
                    {suggestions.map((item, index) => (
                        <button
                            key={`${item.kind}:${item.id}`}
                            type="button"
                            role="option"
                            aria-selected={index === active}
                            // Keeps focus, and the caret, in the textarea.
                            onMouseDown={(event) => {
                                event.preventDefault();
                                pick(item);
                            }}
                            onMouseEnter={() => setHighlighted(index)}
                            className={`flex flex-col px-2 py-1 text-left ${index === active ? "bg-zinc-800" : ""}`}
                        >
                            <span className="truncate font-mono text-xs text-zinc-100">{referenceText(item)}</span>
                            {item.label !== item.name && <span className="truncate text-[11px] text-zinc-500">{item.label}</span>}
                        </button>
                    ))}
                </div>
            )}
            <span className="text-xs text-zinc-600">Type @ to name a skill, plugin, tool, or connection from the library.</span>
            {unknown.length > 0 && (
                <span className="text-xs text-amber-400">
                    Not in the library, so agents won&apos;t have them: {unknown.map(referenceText).join(", ")}.
                </span>
            )}
        </div>
    );
}

// Where the caret's line ends inside the textarea, in pixels from its top-left. Measured on a hidden
// copy of the text up to the caret, wrapped the same way.
function caretPosition(textarea: HTMLTextAreaElement, index: number) {
    const style = window.getComputedStyle(textarea);
    const mirror = document.createElement("div");
    for (const property of MIRRORED_STYLES) {
        mirror.style.setProperty(property, style.getPropertyValue(property));
    }
    mirror.style.position = "absolute";
    mirror.style.visibility = "hidden";
    mirror.style.whiteSpace = "pre-wrap";
    mirror.style.overflowWrap = "break-word";
    mirror.textContent = textarea.value.slice(0, index);
    const marker = document.createElement("span");
    // A zero-width space, so the marker has a line to sit on.
    marker.textContent = "\u200b";
    mirror.append(marker);
    document.body.append(mirror);
    const top = marker.offsetTop + marker.offsetHeight - textarea.scrollTop;
    const left = marker.offsetLeft - textarea.scrollLeft;
    mirror.remove();
    return {
        top,
        left,
    };
}
