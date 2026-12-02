"use client";

import { Suspense, use, useEffect, useState } from "react";
import type { Catalog, CatalogEntry } from "../../catalog";
import type { CatalogAuth, CatalogConnector } from "../../connector-catalog";
import type { CatalogPlugin } from "../../plugin-catalog";
import { entriesOfKind, otherKind, searchEntries, type CatalogKind } from "./catalog-kind";

const KIND_COPY: Record<CatalogKind, { title: string; description: string; placeholder: string; noun: string; plural: string }> = {
    connections: {
        title: "Add a connection",
        description: "Connect a service so agents can use its tools. Some come with a plugin too, which copies its skills.",
        placeholder: "Search services",
        noun: "connection",
        plural: "connections",
    },
    plugins: {
        title: "Add a plugin",
        description: "Copy a plugin's skills. Scripts, commands, and hooks in a plugin stay behind. Some come with a connection too.",
        placeholder: "Search plugins",
        noun: "plugin",
        plural: "plugins",
    },
};

const AUTH_LABELS: Record<CatalogAuth, { label: string; className: string; note: string }> = {
    oauth: {
        label: "Sign-in",
        className: "border-amber-800 text-amber-300",
        note: "Sign in from the inspector after connecting.",
    },
    "api-key": {
        label: "API key",
        className: "border-amber-800 text-amber-300",
        note: "Set its API key from the inspector after connecting.",
    },
    none: {
        label: "Public",
        className: "border-emerald-900 text-emerald-300",
        note: "Works without signing in.",
    },
};

type DialogProps = {
    // Which list opens. A search with no match here offers the other list.
    kind: CatalogKind;
    // The factory's connections, as service ids and MCP URLs.
    addedConnections: string[];
    // Catalog ids of the plugins already in the factory.
    addedPlugins: string[];
    onConnect: (connector: CatalogConnector) => void;
    // Resolves to an error to show on the plugin's card, or null once it's added.
    onAddPlugin: (plugin: CatalogPlugin) => Promise<string | null>;
    onAddCustom: () => void;
    onClose: () => void;
};

// Browse services to connect, or add any MCP server by its URL. Or browse plugins to add. A plugin
// copies its skills; the scripts and commands next to them stay behind. A service with a plugin is
// in both lists, and its card can add either. The page starts loading the catalog, so it's usually
// ready before the dialog opens.
export function ToolkitCatalog({ catalog, ...props }: DialogProps & { catalog: Promise<Catalog> }) {
    return (
        <Suspense fallback={<CatalogDialog entries={null} error={null} {...props} />}>
            <CatalogDialogWithEntries catalog={catalog} {...props} />
        </Suspense>
    );
}

function CatalogDialogWithEntries({ catalog, ...props }: DialogProps & { catalog: Promise<Catalog> }) {
    const { entries, error } = use(catalog);
    return <CatalogDialog entries={entries} error={error} {...props} />;
}

// `entries` is null while the catalog loads.
function CatalogDialog({
    entries,
    error,
    kind: openedKind,
    addedConnections,
    addedPlugins,
    onConnect,
    onAddPlugin,
    onAddCustom,
    onClose,
}: DialogProps & { entries: CatalogEntry[] | null; error: string | null }) {
    const [kind, setKind] = useState(openedKind);
    const [query, setQuery] = useState("");
    const [category, setCategory] = useState("all");
    const [addingId, setAddingId] = useState<string | null>(null);
    const [addErrors, setAddErrors] = useState<Record<string, string>>({});

    useEffect(() => {
        function onKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape") {
                onClose();
            }
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [onClose]);

    // Reading a plugin takes a few seconds, so one is added at a time.
    async function addPlugin(entry: CatalogEntry, plugin: CatalogPlugin) {
        setAddingId(entry.id);
        const addError = await onAddPlugin(plugin);
        setAddingId(null);
        setAddErrors((current) => ({
            ...current,
            [entry.id]: addError ?? "",
        }));
    }

    function showOtherKind() {
        setKind(otherKind(kind));
        setCategory("all");
    }

    const copy = KIND_COPY[kind];
    const otherCopy = KIND_COPY[otherKind(kind)];
    const allEntries = entries ?? [];
    const ofKind = entriesOfKind(allEntries, kind);
    const categorySet = new Set(ofKind.map((entry) => entry.category));
    const categories = [...categorySet].toSorted();
    const inCategory = ofKind.filter((entry) => category === "all" || entry.category === category);
    const visible = searchEntries(inCategory, query);
    // When a search finds nothing here, the other list may have it: a plugin's service, say.
    const otherMatches = query.trim() ? searchEntries(entriesOfKind(allEntries, otherKind(kind)), query) : [];
    const otherCount = otherMatches.length;
    const otherNote = `${otherCount} ${otherCount === 1 ? otherCopy.noun : otherCopy.plural} match${otherCount === 1 ? "es" : ""}.`;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onClose}>
            <div
                role="dialog"
                aria-label={copy.title}
                className="flex h-[80vh] w-full max-w-4xl flex-col gap-3 rounded-lg border border-zinc-800 bg-zinc-950 p-4"
                onClick={(event) => event.stopPropagation()}
            >
                <div className="flex items-start justify-between gap-4">
                    <div>
                        <h2 className="text-sm font-semibold text-zinc-100">{copy.title}</h2>
                        <p className="text-xs text-zinc-500">{copy.description}</p>
                    </div>
                    <div className="flex shrink-0 gap-2">
                        {kind === "connections" && (
                            <button type="button" onClick={onAddCustom} className="rounded-md border border-zinc-700 px-3 py-1 text-xs text-zinc-300 hover:border-zinc-500">
                                Custom URL
                            </button>
                        )}
                        <button type="button" onClick={onClose} aria-label="Close" className="rounded-md px-2 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
                            ×
                        </button>
                    </div>
                </div>
                <div className="flex gap-2">
                    <input
                        autoFocus
                        className="flex-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-zinc-600"
                        value={query}
                        placeholder={copy.placeholder}
                        onChange={(event) => setQuery(event.target.value)}
                    />
                    <select
                        className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100"
                        value={category}
                        onChange={(event) => setCategory(event.target.value)}
                    >
                        <option value="all">All categories</option>
                        {categories.map((name) => (
                            <option key={name} value={name}>{name}</option>
                        ))}
                    </select>
                </div>
                {entries === null && <p className="text-xs text-zinc-500">Loading the catalog…</p>}
                {error && <p className="text-xs text-amber-400">{error}</p>}
                {entries !== null && visible.length === 0 && (
                    <p className="text-xs text-zinc-500">
                        No {copy.plural} match.
                        {otherCount > 0 && (
                            <>
                                {" "}{otherNote}{" "}
                                <button type="button" onClick={showOtherKind} className="text-zinc-300 underline hover:text-zinc-100">
                                    Show {otherCopy.plural}
                                </button>
                            </>
                        )}
                    </p>
                )}
                <div className="grid min-h-0 grid-cols-1 content-start gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                    {visible.map((entry) => {
                        const { connector, plugin } = entry;
                        const auth = connector ? AUTH_LABELS[connector.auth] : null;
                        const isConnected = connector !== null && addedConnections.includes(connector.service ?? connector.url);
                        const isPluginAdded = plugin !== null && addedPlugins.includes(plugin.id);
                        const isAdding = addingId === entry.id;
                        const addError = addErrors[entry.id];
                        // A card with both leads with the choice this list is for.
                        const isPluginFirst = kind === "plugins" || connector === null;
                        const pluginButtonClassName = isPluginFirst
                            ? "rounded-md bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-900 hover:bg-white disabled:bg-zinc-800 disabled:text-zinc-500"
                            : "rounded-md border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 hover:border-zinc-500 disabled:text-zinc-600";
                        const connectButtonClassName = isPluginFirst
                            ? "rounded-md border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 hover:border-zinc-500 disabled:text-zinc-600"
                            : "rounded-md bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-900 hover:bg-white disabled:bg-zinc-800 disabled:text-zinc-500";
                        return (
                            <div key={entry.id} className="flex flex-col gap-2 rounded-md border border-zinc-800 p-3">
                                <div className="flex items-center gap-2">
                                    {entry.icon ? (
                                        // Some SVG icons follow the color scheme; `scheme-dark` matches this dark dialog.
                                        // eslint-disable-next-line @next/next/no-img-element -- remote catalog icons
                                        <img src={entry.icon} alt="" loading="lazy" className="h-6 w-6 shrink-0 rounded scheme-dark" />
                                    ) : (
                                        <span className="h-6 w-6 shrink-0 rounded bg-zinc-800" />
                                    )}
                                    <span className="truncate text-sm font-medium text-zinc-100">{entry.title}</span>
                                    {auth && (
                                        <span title={auth.note} className={`ml-auto shrink-0 rounded-full border px-1.5 text-[10px] ${auth.className}`}>{auth.label}</span>
                                    )}
                                    {!auth && plugin?.author && (
                                        <span className="ml-auto max-w-[45%] shrink-0 truncate rounded-full border border-zinc-700 px-1.5 text-[10px] text-zinc-400">{plugin.author}</span>
                                    )}
                                </div>
                                <p className="line-clamp-2 text-xs text-zinc-400">{entry.summary}</p>
                                {addError && <p className="text-xs text-amber-400">{addError}</p>}
                                <div className="mt-auto flex items-center gap-1.5">
                                    {entry.detailsUrl && (
                                        <a href={entry.detailsUrl} target="_blank" rel="noreferrer" className="text-[11px] text-zinc-500 underline hover:text-zinc-300">
                                            Details
                                        </a>
                                    )}
                                    <div className="ml-auto flex gap-1.5">
                                        {plugin && (
                                            <button
                                                type="button"
                                                disabled={addingId !== null}
                                                onClick={() => void addPlugin(entry, plugin)}
                                                title={isPluginAdded ? "Add again to pick up its latest skills." : "Copies the plugin's skills."}
                                                className={pluginButtonClassName}
                                            >
                                                {isAdding ? "Adding…" : isPluginAdded ? "Update plugin" : "Add plugin"}
                                            </button>
                                        )}
                                        {connector && auth && (
                                            <button
                                                type="button"
                                                disabled={isConnected}
                                                onClick={() => onConnect(connector)}
                                                title={auth.note}
                                                className={connectButtonClassName}
                                            >
                                                {isConnected ? "Connected" : "Connect"}
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
