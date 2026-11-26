"use client";

import { Suspense, use, useEffect, useState } from "react";
import type { CatalogPlugin, PluginCatalog as Catalog } from "../../plugin-catalog";

type DialogProps = {
    // Catalog ids of the plugins already in the factory.
    added: string[];
    // Resolves to an error to show on the plugin's card, or null once it's added.
    onAdd: (plugin: CatalogPlugin) => Promise<string | null>;
    onClose: () => void;
};

// Browse plugins from Anthropic's marketplaces and ClawHub, and add one to the factory. Adding
// copies its skills; the scripts and commands next to them stay behind. The page starts loading
// the catalog, so it's usually ready before the dialog opens.
export function PluginCatalog({ catalog, ...props }: DialogProps & { catalog: Promise<Catalog> }) {
    return (
        <Suspense fallback={<CatalogDialog plugins={null} error={null} {...props} />}>
            <CatalogDialogWithPlugins catalog={catalog} {...props} />
        </Suspense>
    );
}

function CatalogDialogWithPlugins({ catalog, ...props }: DialogProps & { catalog: Promise<Catalog> }) {
    const { items, error } = use(catalog);
    return <CatalogDialog plugins={items} error={error} {...props} />;
}

// `plugins` is null while the catalog loads.
function CatalogDialog({
    plugins,
    error,
    added,
    onAdd,
    onClose,
}: DialogProps & { plugins: CatalogPlugin[] | null; error: string | null }) {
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

    async function add(plugin: CatalogPlugin) {
        setAddingId(plugin.id);
        const addError = await onAdd(plugin);
        setAddingId(null);
        setAddErrors((current) => ({
            ...current,
            [plugin.id]: addError ?? "",
        }));
    }

    const allPlugins = plugins ?? [];
    const categorySet = new Set(allPlugins.map((plugin) => plugin.category));
    const categories = [...categorySet].toSorted();
    const needle = query.trim().toLowerCase();
    const inCategory = allPlugins.filter((plugin) => category === "all" || plugin.category === category);
    const visible = inCategory.filter((plugin) => {
        const haystack = `${plugin.title} ${plugin.summary} ${plugin.author}`.toLowerCase();
        return haystack.includes(needle);
    });

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onClose}>
            <div
                role="dialog"
                aria-label="Add a plugin"
                className="flex h-[80vh] w-full max-w-4xl flex-col gap-3 rounded-lg border border-zinc-800 bg-zinc-950 p-4"
                onClick={(event) => event.stopPropagation()}
            >
                <div className="flex items-start justify-between gap-4">
                    <div>
                        <h2 className="text-sm font-semibold text-zinc-100">Add a plugin</h2>
                        <p className="text-xs text-zinc-500">
                            Plugins from Anthropic&apos;s marketplaces and ClawHub. Foundry copies their skills and lists the connections they&apos;re written for. Scripts, commands, and hooks stay behind.
                        </p>
                    </div>
                    <button type="button" onClick={onClose} aria-label="Close" className="shrink-0 rounded-md px-2 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
                        ×
                    </button>
                </div>
                <div className="flex gap-2">
                    <input
                        autoFocus
                        className="flex-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-zinc-600"
                        value={query}
                        placeholder="Search plugins"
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
                {plugins === null && <p className="text-xs text-zinc-500">Loading plugins…</p>}
                {error && <p className="text-xs text-amber-400">{error}</p>}
                {plugins !== null && visible.length === 0 && <p className="text-xs text-zinc-500">No plugins match.</p>}
                <div className="grid min-h-0 grid-cols-1 content-start gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                    {visible.map((plugin) => {
                        const isAdded = added.includes(plugin.id);
                        const isAdding = addingId === plugin.id;
                        const addError = addErrors[plugin.id];
                        return (
                            <div key={plugin.id} className="flex flex-col gap-2 rounded-md border border-zinc-800 p-3">
                                <div className="flex items-center gap-2">
                                    <span className="truncate text-sm font-medium text-zinc-100">{plugin.title}</span>
                                    {plugin.author && (
                                        <span className="ml-auto max-w-[45%] shrink-0 truncate rounded-full border border-zinc-700 px-1.5 text-[10px] text-zinc-400">{plugin.author}</span>
                                    )}
                                </div>
                                <p className="line-clamp-3 text-xs text-zinc-400">{plugin.summary}</p>
                                {addError && <p className="text-xs text-amber-400">{addError}</p>}
                                <div className="mt-auto flex items-center justify-between">
                                    {plugin.detailsUrl && (
                                        <a href={plugin.detailsUrl} target="_blank" rel="noreferrer" className="text-[11px] text-zinc-500 underline hover:text-zinc-300">
                                            Details
                                        </a>
                                    )}
                                    <button
                                        type="button"
                                        disabled={addingId !== null}
                                        onClick={() => void add(plugin)}
                                        title={isAdded ? "Add again to pick up its latest skills." : undefined}
                                        className="ml-auto rounded-md bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-900 hover:bg-white disabled:bg-zinc-800 disabled:text-zinc-500"
                                    >
                                        {isAdding ? "Adding…" : isAdded ? "Update" : "Add"}
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
