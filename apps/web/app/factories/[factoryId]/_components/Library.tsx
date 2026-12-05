"use client";

import { CHANNEL_KINDS, isPluginId, PLUGINS, SUBAGENT_SLOTS, type FactoryData, type FolderCollection, type LibraryFolder } from "@foundry/factory";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { ATTACHED_GROUPS, DRAG_MIME, ITEM_COLORS, searchToolkit, sectionDragType, toolkitEntries, withGate, type LibraryItem, type Selection, type ToolkitEntry } from "./builder";
import type { CatalogKind } from "./catalog-kind";
import { useStoredState } from "./useStoredState";

// Sections start closed, except the ones people edit most. A person's choice is kept per browser.
const DEFAULT_OPEN: Record<string, boolean> = {
    skills: true,
    plugins: false,
    tools: true,
    connections: true,
};

type Row = {
    id: string;
    node: ReactNode;
};

// Left sidebar: buttons that add cards to the canvas, then the agent toolkit: skills, plugins, tools,
// and connections that get dragged onto agents. Each toolkit section folds away, items can be
// filed into folders, and one search narrows every section at once.
export function Library({
    factory,
    selection,
    onSelect,
    onAddSkill,
    onOpenCatalog,
    onAddTool,
    onAddSubagent,
    onAddChannel,
    onAddSchedule,
    onEditFolders,
}: {
    factory: FactoryData;
    selection: Selection;
    onSelect: (selection: Selection) => void;
    onAddSkill: () => void;
    onOpenCatalog: (kind: CatalogKind) => void;
    onAddTool: () => void;
    onAddSubagent: () => void;
    onAddChannel: () => void;
    onAddSchedule: () => void;
    onEditFolders: (folders: LibraryFolder[]) => void;
}) {
    const [isCollapsed, setIsCollapsed] = useStoredState("foundry:library-collapsed", false);
    const [openSections, setOpenSections] = useStoredState<Record<string, boolean>>("foundry:library-sections", {});
    const [renamingId, setRenamingId] = useState<string | null>(null);
    const [query, setQuery] = useState("");
    const searchRef = useRef<HTMLInputElement>(null);
    const subagentCount = factory.agents.length - 1;
    const hasFreeSlot = subagentCount < SUBAGENT_SLOTS.length;
    const hasFreeChannel = factory.channels.length < CHANNEL_KINDS.length;

    // `/` jumps to the search, unless someone is typing somewhere else.
    useEffect(() => {
        function onKeyDown(event: KeyboardEvent) {
            const target = event.target as HTMLElement;
            const isTyping = target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
            if (event.key !== "/" || isTyping || !searchRef.current) {
                return;
            }
            event.preventDefault();
            searchRef.current.focus();
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);

    if (isCollapsed) {
        return (
            <aside className="flex w-10 shrink-0 flex-col items-center gap-3 border-r border-zinc-800 bg-zinc-950 py-2">
                <button
                    type="button"
                    onClick={() => setIsCollapsed(false)}
                    aria-label="Show library"
                    title="Show library"
                    className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                >
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                        <path d="M4 3l5 5-5 5M9 3l5 5-5 5" />
                    </svg>
                </button>
                <span className="text-[10px] tracking-widest text-zinc-600 uppercase [writing-mode:vertical-rl]">Library</span>
            </aside>
        );
    }

    const entries = toolkitEntries(factory);
    const isSearching = query.trim() !== "";
    const matches = searchToolkit(entries, query);
    const addActions = {
        skills: onAddSkill,
        plugins: () => onOpenCatalog("plugins"),
        tools: onAddTool,
        connections: () => onOpenCatalog("connections"),
    };

    function isOpen(key: string) {
        return openSections[key] ?? DEFAULT_OPEN[key] ?? true;
    }

    function setOpen(key: string, open: boolean) {
        setOpenSections({
            ...openSections,
            [key]: open,
        });
    }

    function addFolder(collection: FolderCollection) {
        const folder = {
            id: crypto.randomUUID(),
            collection,
            name: "New folder",
            itemIds: [],
        };
        onEditFolders([...factory.folders, folder]);
        setOpen(collection, true);
        setRenamingId(folder.id);
    }

    function renameFolder(folderId: string, name: string) {
        setRenamingId(null);
        const folder = factory.folders.find((item) => item.id === folderId);
        if (!folder || !name || name === folder.name) {
            return;
        }
        const renamed = factory.folders.map((item) => (item.id === folderId ? { ...item, name } : item));
        onEditFolders(renamed);
    }

    // The folder's items go back to the top of the section.
    function deleteFolder(folderId: string) {
        const remaining = factory.folders.filter((folder) => folder.id !== folderId);
        onEditFolders(remaining);
    }

    // A null folder takes the item out of whichever folder holds it.
    function moveItem(collection: FolderCollection, itemId: string, folderId: string | null) {
        const holder = factory.folders.find((folder) => folder.collection === collection && folder.itemIds.includes(itemId));
        if ((holder?.id ?? null) === folderId) {
            return;
        }
        const moved = factory.folders.map((folder) => {
            if (folder.collection !== collection) {
                return folder;
            }
            const otherIds = folder.itemIds.filter((id) => id !== itemId);
            return {
                ...folder,
                itemIds: folder.id === folderId ? [...otherIds, itemId] : otherIds,
            };
        });
        onEditFolders(moved);
    }

    // Folders first, then loose items. Dropping anywhere outside a folder takes an item out.
    // A search hides folders with nothing that matches and opens the rest.
    function foldered(collection: FolderCollection, rows: Row[]) {
        const sectionFolders = factory.folders.filter((folder) => folder.collection === collection);
        const folderedIds = sectionFolders.flatMap((folder) => folder.itemIds);
        const looseRows = rows.filter((row) => !folderedIds.includes(row.id));
        return (
            <SectionDropZone collection={collection} hasFolders={sectionFolders.length > 0} onDropItem={(itemId) => moveItem(collection, itemId, null)}>
                {sectionFolders.map((folder) => {
                    const folderRows = rows.filter((row) => folder.itemIds.includes(row.id));
                    if (isSearching && folderRows.length === 0) {
                        return null;
                    }
                    return (
                        <FolderRow
                            key={folder.id}
                            folder={folder}
                            count={folderRows.length}
                            isForcedOpen={isSearching}
                            isRenaming={renamingId === folder.id}
                            onStartRename={() => setRenamingId(folder.id)}
                            onRename={(name) => renameFolder(folder.id, name)}
                            onDelete={() => deleteFolder(folder.id)}
                            onDropItem={(itemId) => moveItem(collection, itemId, folder.id)}
                        >
                            {folderRows.map((row) => <div key={row.id}>{row.node}</div>)}
                        </FolderRow>
                    );
                })}
                {looseRows.map((row) => <div key={row.id}>{row.node}</div>)}
            </SectionDropZone>
        );
    }

    function rowOf(entry: ToolkitEntry) {
        if (entry.collection === "plugins") {
            return {
                id: entry.id,
                node: <PluginRow entry={entry} factory={factory} selection={selection} onSelect={onSelect} />,
            };
        }
        return {
            id: entry.id,
            node: (
                <LibraryRow
                    entry={entry}
                    isSelected={selection?.collection === entry.collection && selection.id === entry.id}
                    onSelect={() => onSelect({
                        collection: entry.collection,
                        id: entry.id,
                    })}
                />
            ),
        };
    }

    return (
        <aside className="flex w-64 shrink-0 flex-col gap-3 overflow-y-auto border-r border-zinc-800 bg-zinc-950 p-3">
            <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-semibold tracking-wide text-zinc-300 uppercase">Library</h2>
                <button
                    type="button"
                    onClick={() => setIsCollapsed(true)}
                    aria-label="Hide library"
                    title="Hide library"
                    className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-100"
                >
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                        <path d="M12 3L7 8l5 5M7 3L2 8l5 5" />
                    </svg>
                </button>
            </div>
            <div className="flex flex-col gap-1">
                <AddButton onClick={onAddSubagent} disabled={!hasFreeSlot}>
                    Subagent <span className="text-zinc-500">{subagentCount}/{SUBAGENT_SLOTS.length}</span>
                </AddButton>
                <AddButton onClick={onAddChannel} disabled={!hasFreeChannel}>Channel</AddButton>
                <AddButton onClick={onAddSchedule}>Schedule</AddButton>
            </div>
            <div className="mt-2 flex flex-col gap-2 border-t border-zinc-800 px-1 pt-4">
                <div className="flex flex-col gap-0.5">
                    <h2 className="text-xs font-semibold tracking-wide text-zinc-300 uppercase">Agent toolkit</h2>
                    <p className="text-xs text-zinc-500">What agents can know and do. Drag onto an agent, or use the + on its card.</p>
                </div>
                <div className="relative">
                    <input
                        ref={searchRef}
                        type="search"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === "Escape") {
                                setQuery("");
                                event.currentTarget.blur();
                            }
                        }}
                        placeholder="Search"
                        aria-label="Search the toolkit"
                        className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-zinc-600"
                    />
                    {!query && (
                        <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border border-zinc-700 px-1 font-sans text-[10px] text-zinc-500">/</kbd>
                    )}
                </div>
            </div>
            {ATTACHED_GROUPS.map(({ collection, label }) => {
                const sectionMatches = matches.filter((entry) => entry.collection === collection);
                if (isSearching && sectionMatches.length === 0) {
                    return null;
                }
                const rows = sectionMatches.map(rowOf);
                return (
                    <Section
                        key={collection}
                        title={label}
                        count={rows.length}
                        isOpen={isSearching || isOpen(collection)}
                        onToggle={() => setOpen(collection, !isOpen(collection))}
                        onAdd={() => {
                            setOpen(collection, true);
                            addActions[collection]();
                        }}
                        onAddFolder={() => addFolder(collection)}
                    >
                        {rows.length === 0 && <Empty>No {label.toLowerCase()} yet.</Empty>}
                        {foldered(collection, rows)}
                    </Section>
                );
            })}
            {isSearching && matches.length === 0 && <Empty>Nothing in the toolkit matches.</Empty>}
        </aside>
    );
}

function Section({
    title,
    count,
    isOpen,
    onToggle,
    onAdd,
    onAddFolder,
    children,
}: {
    title: string;
    count?: number;
    isOpen: boolean;
    onToggle: () => void;
    onAdd?: () => void;
    onAddFolder?: () => void;
    children: ReactNode;
}) {
    return (
        <section className="flex flex-col gap-1">
            <div className="flex items-center justify-between rounded-md px-1 hover:bg-zinc-900">
                <button type="button" onClick={onToggle} aria-expanded={isOpen} className="flex flex-1 items-center gap-1.5 py-1 text-left">
                    <span className="w-3 text-[10px] text-zinc-500">{isOpen ? "▾" : "▸"}</span>
                    <h2 className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">{title}</h2>
                    {count !== undefined && <span className="text-[11px] text-zinc-600">{count}</span>}
                </button>
                {onAddFolder && (
                    <button
                        type="button"
                        onClick={onAddFolder}
                        aria-label={`New ${title} folder`}
                        title="New folder"
                        className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-100"
                    >
                        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5">
                            <path d="M1.5 4.5v8h13V5.5H8L6.5 3.5h-5z" />
                            <path d="M8 7.5v3M6.5 9h3" />
                        </svg>
                    </button>
                )}
                {onAdd && (
                    <button type="button" onClick={onAdd} aria-label={`New ${title}`} title={`New ${title.toLowerCase().replace(/s$/, "")}`} className="rounded px-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
                        +
                    </button>
                )}
            </div>
            {isOpen && children}
        </section>
    );
}

// Drag-and-drop between folders. Each library row sets a type naming its section, so a folder
// only lights up for items that can live in it. The section's own zone ignores drags over a folder.
function useItemDrop(collection: FolderCollection, onDropItem: (itemId: string) => void, isSectionZone: boolean) {
    const [isOver, setIsOver] = useState(false);

    function claims(event: DragEvent) {
        if (!event.dataTransfer.types.includes(sectionDragType(collection))) {
            return false;
        }
        const target = event.target as Element;
        return !isSectionZone || !target.closest("[data-folder]");
    }

    function onDragOver(event: DragEvent) {
        if (!claims(event)) {
            setIsOver(false);
            return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setIsOver(true);
    }

    function onDragLeave(event: DragEvent) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setIsOver(false);
        }
    }

    function onDrop(event: DragEvent) {
        setIsOver(false);
        if (!claims(event)) {
            return;
        }
        event.preventDefault();
        const item = JSON.parse(event.dataTransfer.getData(DRAG_MIME)) as LibraryItem;
        onDropItem(item.id);
    }

    return {
        isOver,
        handlers: {
            onDragOver,
            onDragLeave,
            onDrop,
        },
    };
}

function SectionDropZone({
    collection,
    hasFolders,
    onDropItem,
    children,
}: {
    collection: FolderCollection;
    hasFolders: boolean;
    onDropItem: (itemId: string) => void;
    children: ReactNode;
}) {
    const drop = useItemDrop(collection, onDropItem, true);

    return (
        <div {...drop.handlers} className={`flex flex-col gap-0.5 rounded-md ${hasFolders ? "pb-3" : ""} ${drop.isOver ? "ring-1 ring-zinc-600" : ""}`}>
            {children}
        </div>
    );
}

function FolderRow({
    folder,
    count,
    isForcedOpen,
    isRenaming,
    onStartRename,
    onRename,
    onDelete,
    onDropItem,
    children,
}: {
    folder: LibraryFolder;
    count: number;
    isForcedOpen: boolean;
    isRenaming: boolean;
    onStartRename: () => void;
    onRename: (name: string) => void;
    onDelete: () => void;
    onDropItem: (itemId: string) => void;
    children: ReactNode;
}) {
    const [isOpen, setIsOpen] = useState(true);
    const drop = useItemDrop(folder.collection, (itemId) => {
        setIsOpen(true);
        onDropItem(itemId);
    }, false);
    const showsItems = isOpen || isForcedOpen;

    return (
        <div data-folder {...drop.handlers} className={`rounded-md ${drop.isOver ? "bg-zinc-900 ring-1 ring-emerald-500/60" : ""}`}>
            <div className="group flex items-center gap-1 rounded-md px-1 hover:bg-zinc-900">
                {isRenaming ? (
                    <RenameInput initial={folder.name} onDone={onRename} />
                ) : (
                    <button
                        type="button"
                        onClick={() => setIsOpen(!isOpen)}
                        onDoubleClick={onStartRename}
                        aria-expanded={showsItems}
                        className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left text-sm text-zinc-300"
                    >
                        <span className="w-3 shrink-0 text-[10px] text-zinc-500">{showsItems ? "▾" : "▸"}</span>
                        <svg viewBox="0 0 16 16" fill="currentColor" className="h-3.5 w-3.5 shrink-0 text-zinc-500">
                            <path d="M1.5 3.5h5L8 5.5h6.5v7.5h-13z" />
                        </svg>
                        <span className="truncate">{folder.name}</span>
                        <span className="text-[11px] text-zinc-600">{count}</span>
                    </button>
                )}
                {!isRenaming && (
                    <span className="hidden shrink-0 items-center group-hover:flex">
                        <button type="button" onClick={onStartRename} aria-label={`Rename ${folder.name}`} title="Rename" className="rounded px-1 text-xs text-zinc-500 hover:text-zinc-100">
                            ✎
                        </button>
                        <button type="button" onClick={onDelete} aria-label={`Delete ${folder.name}`} title="Delete folder (keeps its items)" className="rounded px-1 text-xs text-zinc-500 hover:text-red-300">
                            ×
                        </button>
                    </span>
                )}
            </div>
            {showsItems && (
                <div className="ml-3 flex flex-col gap-0.5 border-l border-zinc-800 py-0.5 pl-1">
                    {children}
                    {count === 0 && <Empty>Drag items here.</Empty>}
                </div>
            )}
        </div>
    );
}

// Enter or leaving the field keeps the name; Escape keeps the old one.
function RenameInput({ initial, onDone }: { initial: string; onDone: (name: string) => void }) {
    const [draft, setDraft] = useState(initial);

    return (
        <input
            autoFocus
            value={draft}
            maxLength={80}
            onFocus={(event) => event.target.select()}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => onDone(draft.trim())}
            onKeyDown={(event) => {
                if (event.key === "Enter") {
                    onDone(draft.trim());
                }
                if (event.key === "Escape") {
                    onDone(initial);
                }
            }}
            className="my-0.5 min-w-0 flex-1 rounded border border-zinc-600 bg-zinc-900 px-1.5 py-0.5 text-sm text-zinc-100 outline-none"
        />
    );
}

// One line per item. The detail shows on hover, and in the inspector once it's picked.
function LibraryRow({
    entry,
    isSelected,
    onSelect,
}: {
    entry: ToolkitEntry;
    isSelected: boolean;
    onSelect: () => void;
}) {
    function onDragStart(event: DragEvent) {
        const item = {
            collection: entry.collection,
            id: entry.id,
        };
        event.dataTransfer.setData(DRAG_MIME, JSON.stringify(item));
        event.dataTransfer.setData(sectionDragType(item.collection), item.id);
        event.dataTransfer.effectAllowed = "copyMove";
    }

    return (
        <button
            type="button"
            draggable
            onDragStart={onDragStart}
            onClick={onSelect}
            title={entry.detail}
            className={`flex w-full cursor-grab items-center gap-2 rounded-md border px-2 py-1 text-left text-sm text-zinc-100 active:cursor-grabbing ${isSelected ? "border-zinc-500 bg-zinc-800" : "border-transparent hover:bg-zinc-900"}`}
        >
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: ITEM_COLORS[entry.collection] }} />
            <span className="truncate">{entry.name}</span>
        </button>
    );
}

// Drags as one item. The chevron opens the tools and skills it brings. Catalog plugins bring
// skills only.
function PluginRow({
    entry,
    factory,
    selection,
    onSelect,
}: {
    entry: ToolkitEntry;
    factory: FactoryData;
    selection: Selection;
    onSelect: (selection: Selection) => void;
}) {
    const [isOpen, setIsOpen] = useState(false);
    const builtIn = isPluginId(entry.id) ? PLUGINS[entry.id] : null;
    const installed = factory.installedPlugins.find((plugin) => plugin.id === entry.id);
    const cliTools = (builtIn?.clis ?? []).map((cli) => ({
        name: cli.name,
        detail: cli.programs.join(", "),
    }));
    const plainTools = (builtIn?.tools ?? []).map((tool) => ({
        name: tool.name,
        detail: tool.summary,
    }));
    const pluginTools = [...cliTools, ...plainTools];
    const skills = builtIn?.skills ?? installed?.skills ?? [];

    return (
        <div className="flex flex-col">
            <div className="flex items-center gap-1">
                <div className="min-w-0 flex-1">
                    <LibraryRow
                        entry={entry}
                        isSelected={selection?.collection === "plugins" && selection.id === entry.id}
                        onSelect={() => onSelect({
                            collection: "plugins",
                            id: entry.id,
                        })}
                    />
                </div>
                <button
                    type="button"
                    onClick={() => setIsOpen(!isOpen)}
                    aria-expanded={isOpen}
                    aria-label={`Show what ${entry.name} includes`}
                    className="rounded px-1.5 text-xs text-zinc-500 hover:bg-zinc-800 hover:text-zinc-100"
                >
                    {isOpen ? "▾" : "▸"}
                </button>
            </div>
            {isOpen && (
                <div className="ml-4 flex flex-col gap-0.5 border-l border-zinc-800 py-1 pl-2">
                    {pluginTools.map((tool) => (
                        <button
                            key={tool.name}
                            type="button"
                            onClick={() => onSelect({
                                collection: "pluginTools",
                                id: tool.name,
                            })}
                            title={withGate(tool.detail, factory.toolGates[tool.name])}
                            className={`flex items-center gap-1.5 rounded px-1.5 py-0.5 text-left text-xs text-zinc-200 ${selection?.collection === "pluginTools" && selection.id === tool.name ? "bg-zinc-800" : "hover:bg-zinc-900"}`}
                        >
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: ITEM_COLORS.tools }} />
                            <span className="truncate">{tool.name}</span>
                        </button>
                    ))}
                    {skills.map((skill) => (
                        <div key={skill.name} title={skill.description} className="flex items-center gap-1.5 px-1.5 py-0.5 text-xs text-zinc-200">
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: ITEM_COLORS.skills }} />
                            <span className="truncate">{skill.name}</span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function AddButton({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            className="flex items-center gap-2 rounded-md border border-zinc-800 px-2 py-1.5 text-left text-sm text-zinc-200 hover:border-zinc-600 disabled:opacity-40 disabled:hover:border-zinc-800"
        >
            <span className="text-zinc-500">+</span>
            {children}
        </button>
    );
}

function Empty({ children }: { children: ReactNode }) {
    return <p className="px-1 text-xs text-zinc-600">{children}</p>;
}
