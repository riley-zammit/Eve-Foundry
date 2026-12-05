"use client";

import {
    CHANNEL_KINDS,
    cliToolSpec,
    headerKeys,
    isAllowedMcpUrl,
    isBotChannelKind,
    isPluginId,
    isResultApproval,
    isRunApproval,
    ORCHESTRATOR_SLOT,
    PLUGINS,
    pluginOfTool,
    PREBUILT_TOOLS,
    reservedToolNames,
    SERVICES,
    toConnectionSlug,
    toSlug,
    type AgentData,
    type BotChannelKind,
    type ChannelData,
    type ConnectionData,
    type FactoryData,
    type HeaderTemplates,
    type InstalledPluginData,
    type PluginServer,
    type PluginSkill,
    type ResultApproval,
    type RunApproval,
    type ScheduleData,
    type SignInMethod,
    type SignInStatus,
    type SkillData,
    type ToolData,
    type ToolGate,
} from "@foundry/factory";
import { useEffect, useState, type ReactNode } from "react";
import { channelPlace, startChannelLink, type ChannelBots, type ChannelLinkCode } from "../../channels";
import type { GatewayModel } from "../../models";
import { parseSkillMarkdown } from "../../plugin-catalog/marketplace";
import type { AgentTrace } from "./activity";
import { attachedItems, CHANNEL_LABELS, gateDetail, connectionToolId, linkedPlace, parseConnectionToolId, type AttachedItem, type Collection, type LinkPlace, type Selection } from "./builder";
import { AttachedGroups } from "./ItemChip";
import { ModelCapabilities, ModelPicker } from "./ModelPicker";
import { ReferenceTextarea } from "./ReferenceTextarea";
import { describeOption, missingReferences, referenceOptions, type MissingReferences } from "./references";
import { DEFAULT_TIME, fromCron, isRepeat, MONTH_DAYS, ordinal, pad, REPEAT_LABELS, toCron, WEEKDAYS, type ScheduleTime } from "./schedule";
import { Spinner } from "./Spinner";

// Saves an entity after `delay` ms (debounced per entity); 0 saves right away.
export type EditEntity = <C extends Collection>(collection: C, next: FactoryData[C][number], delay?: number) => void;

type InspectorProps = {
    factory: FactoryData;
    models: GatewayModel[];
    // Each connection's tool names, by connection id.
    catalogs: Record<string, string[]>;
    // Why a connection's tools couldn't be listed, by connection id.
    catalogErrors: Record<string, string>;
    onEdit: EditEntity;
    onEditGate: (toolKey: string, gate: ToolGate) => void;
    onDuplicateTool: (toolId: string) => void;
    onEditPluginSecret: (pluginId: string, name: string, value: string | null) => void;
    onEditConnectionKey: (connectionId: string, name: string, value: string | null) => void;
    onRemovePlugin: (pluginId: string) => void;
    onAddPluginServer: (server: PluginServer) => void;
    onSignOut: (connectionId: string) => void;
    // Foundry's bots on this deployment, for a channel's linking steps.
    bots: ChannelBots;
    onChannelLinked: (channelId: string, placeId: string) => void;
    onUnlinkChannel: (channelId: string) => void;
    onRemove: (collection: Collection, id: string) => void;
    onDetach: (agent: AgentData, item: AttachedItem) => void;
    // Adds what instructions or a skill name to the agents missing it.
    onAttachReferences: (missing: MissingReferences[]) => void;
    onSelect: (selection: Selection) => void;
    onRunSchedule: (schedule: ScheduleData) => void;
    // Skills and connections show read-only here and edit in a modal.
    isEditing: boolean;
    onEditingChange: (isEditing: boolean) => void;
    traceOf: (slot: number) => AgentTrace[];
};

// Fills the builder's resizable right panel.
const panelClass = "flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto border-l border-zinc-800 bg-zinc-950 p-4";

const inputClass = "w-full rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-zinc-500";

// Right sidebar: edits whatever is selected. With nothing selected, it shows the orchestrator.
export function Inspector({ selection, ...props }: InspectorProps & { selection: Selection }) {
    if (selection?.collection === "tools" || selection?.collection === "connectionTools" || selection?.collection === "pluginTools") {
        return (
            <aside className={panelClass}>
                <ToolForm key={selection.id} toolKey={selection.id} kind={selection.collection} {...props} />
            </aside>
        );
    }
    if (selection?.collection === "plugins") {
        return (
            <aside className={panelClass}>
                <PluginForm key={selection.id} pluginId={selection.id} {...props} />
            </aside>
        );
    }

    const { factory } = props;
    const collection = selection?.collection ?? "agents";
    const orchestrator = factory.agents.find((agent) => agent.slot === ORCHESTRATOR_SLOT);
    const selectedId = selection?.id ?? orchestrator?.id;

    const agent = factory.agents.find((item) => item.id === selectedId);
    const skill = factory.skills.find((item) => item.id === selectedId);
    const connection = factory.connections.find((item) => item.id === selectedId);
    const channel = factory.channels.find((item) => item.id === selectedId);
    const schedule = factory.schedules.find((item) => item.id === selectedId);

    return (
        <aside className={panelClass}>
            {collection === "agents" && agent && <AgentForm key={agent.id} agent={agent} {...props} />}
            {collection === "skills" && skill && <SkillForm key={skill.id} skill={skill} {...props} />}
            {collection === "connections" && connection && <ConnectionForm key={connection.id} connection={connection} {...props} />}
            {collection === "channels" && channel && <ChannelForm key={channel.id} channel={channel} {...props} />}
            {collection === "schedules" && schedule && <ScheduleForm key={schedule.id} schedule={schedule} {...props} />}
        </aside>
    );
}

function AgentForm({ agent, factory, models, onEdit, onRemove, onDetach, onAttachReferences, onSelect, traceOf }: InspectorProps & { agent: AgentData }) {
    const [tab, setTab] = useState<"settings" | "advanced">("settings");
    // Evaluation models return no text, so they can't run an agent.
    const agentModels = models.filter((item) => item.type !== "evaluation");
    const isOrchestrator = agent.slot === ORCHESTRATOR_SLOT;
    const attached = attachedItems(agent, factory);
    const traces = traceOf(agent.slot);
    const isRunning = traces.some((trace) => trace.isRunning);
    const options = referenceOptions(factory);
    const missing = missingReferences(agent.instructions, [agent], options);
    const edit = (patch: Partial<AgentData>) => onEdit("agents", {
        ...agent,
        ...patch,
    });

    const tabs = [
        { id: "settings" as const, label: "Settings" },
        { id: "advanced" as const, label: "Advanced" },
    ];
    const tabBar = (
        <div role="tablist" className="flex gap-1 border-b border-zinc-800">
            {tabs.map(({ id, label }) => (
                <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={tab === id}
                    onClick={() => setTab(id)}
                    className={`-mb-px flex items-center gap-1.5 border-b-2 px-2 py-1.5 text-xs ${tab === id ? "border-zinc-200 text-zinc-100" : "border-transparent text-zinc-500 hover:text-zinc-300"}`}
                >
                    {label}
                    {id === "advanced" && isRunning && <Spinner />}
                </button>
            ))}
        </div>
    );
    const heading = (
        <Heading
            title={isOrchestrator ? "Orchestrator" : `Subagent ${agent.slot}`}
            detail={isOrchestrator ? "Every message and schedule starts here. It delegates to subagents." : "A specialist the orchestrator can delegate to."}
        />
    );

    if (tab === "advanced") {
        return (
            <>
                {heading}
                {tabBar}
                <ReasoningTraces traces={traces} isOrchestrator={isOrchestrator} />
            </>
        );
    }

    return (
        <>
            {heading}
            {tabBar}
            <Field label={isOrchestrator ? "Factory name" : "Name"}>
                <input className={inputClass} value={agent.name} onChange={(event) => edit({ name: event.target.value })} />
            </Field>
            {!isOrchestrator && (
                <Field label="When to delegate">
                    <textarea className={`${inputClass} min-h-20`} value={agent.description} onChange={(event) => edit({ description: event.target.value })} />
                </Field>
            )}
            <ModelField models={agentModels} value={agent.model} onPick={(model) => edit({ model })} />
            <ReferenceTextarea
                label="Instructions"
                className={`${inputClass} min-h-48`}
                value={agent.instructions}
                options={options}
                onChange={(instructions) => edit({ instructions })}
            />
            {/* Instructions save as you type, so this asks under the field instead of on save. */}
            {missing.length > 0 && (
                <div className="flex flex-col gap-2 rounded-md border border-amber-900 bg-amber-950/40 p-2">
                    <span className="text-xs text-amber-300">These instructions name items this agent doesn&apos;t have yet.</span>
                    <MissingList missing={missing} />
                    <button
                        type="button"
                        onClick={() => onAttachReferences(missing)}
                        className="self-start rounded-md border border-amber-800 px-2 py-1 text-xs text-amber-200 hover:border-amber-600"
                    >
                        Add to {agent.name || "this agent"}
                    </button>
                </div>
            )}
            <Field label="Attached">
                <AttachedGroups
                    attached={attached}
                    onSelectItem={(item) => onSelect({
                        collection: item.collection,
                        id: item.id,
                    })}
                    onRemove={(item) => onDetach(agent, item)}
                    empty={<span className="text-xs text-zinc-600">Drag skills, plugins, tools, or connections from the library onto the card.</span>}
                />
            </Field>
            {!isOrchestrator && <DeleteButton label="Delete subagent" onClick={() => onRemove("agents", agent.id)} />}
        </>
    );
}

// The chosen model, opening a picker. Callers pass only the models that fit.
function ModelField({ models, value, onPick }: { models: GatewayModel[]; value: string; onPick: (modelId: string) => void }) {
    const [isPicking, setIsPicking] = useState(false);
    const model = models.find((item) => item.id === value);

    return (
        <>
            <Field label="Model">
                <button
                    type="button"
                    onClick={() => setIsPicking(true)}
                    className="flex w-full items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-left hover:border-zinc-600"
                >
                    <span className="flex min-w-0 flex-col">
                        <span className="truncate text-sm text-zinc-100">{model?.name ?? value}</span>
                        <span className="truncate font-mono text-[11px] text-zinc-500">{value}</span>
                    </span>
                    <span className="ml-auto shrink-0">
                        <ModelCapabilities tags={model?.tags ?? []} />
                    </span>
                </button>
            </Field>
            {isPicking && (
                <ModelPicker
                    models={models}
                    value={value}
                    onPick={(modelId) => {
                        onPick(modelId);
                        setIsPicking(false);
                    }}
                    onClose={() => setIsPicking(false)}
                />
            )}
        </>
    );
}

const RUN_OPTIONS: { value: RunApproval; label: string }[] = [
    { value: "never", label: "Off" },
    { value: "once", label: "Once per chat" },
    { value: "always", label: "Every call" },
    { value: "auto", label: "A model decides" },
];

const RESULT_OPTIONS: { value: ResultApproval; label: string }[] = [
    { value: "never", label: "Off" },
    { value: "always", label: "Every result" },
];

// Library tools can review results. Connection and plugin tools can only pause before they run.
// A library tool is shared: every agent it's attached to gets the same name, settings, and approvals.
function ToolForm({
    toolKey,
    kind,
    factory,
    models,
    onEdit,
    onEditGate,
    onDuplicateTool,
    onRemove,
    onSelect,
    isEditing,
}: InspectorProps & { toolKey: string; kind: "tools" | "connectionTools" | "pluginTools" }) {
    const gate = factory.toolGates[toolKey] ?? { run: "never" as const, result: "never" as const, criterion: "" };
    const canReview = kind === "tools";
    const { connectionId } = parseConnectionToolId(toolKey);
    const isServiceTool = kind === "connectionTools" && factory.connections.some((item) => item.id === connectionId && item.service !== null);
    const heading = toolHeading(factory, toolKey, kind);
    const tool = kind === "tools" ? factory.tools.find((item) => item.id === toolKey) : undefined;
    const users = factory.agents.filter((agent) => agent.toolIds.includes(toolKey));
    if (!heading) {
        return <p className="text-sm text-zinc-400">This tool is no longer in the factory.</p>;
    }

    function edit(next: ToolGate) {
        onEditGate(toolKey, canReview ? next : { ...next, result: "never" });
    }

    return (
        <>
            <Heading
                title={heading.title}
                detail={heading.detail}
                action={tool && <EditButton label="Duplicate" onClick={() => onDuplicateTool(tool.id)} />}
            />
            {tool && users.length > 1 && (
                <p className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-400">
                    Changes apply to all {users.length} agents using it.{" "}
                    <button type="button" onClick={() => onDuplicateTool(tool.id)} className="text-zinc-200 underline hover:text-white">Duplicate</button>
                    {" "}to change it for only one.
                </p>
            )}
            {tool && (
                <ToolSettingsFields
                    tool={tool}
                    factory={factory}
                    models={models}
                    focusName={isEditing}
                    onEdit={(next) => onEdit("tools", next)}
                />
            )}
            <Field label="Before it runs">
                <select
                    className={inputClass}
                    value={gate.run}
                    onChange={(event) => {
                        if (isRunApproval(event.target.value)) {
                            edit({ ...gate, run: event.target.value });
                        }
                    }}
                >
                    {RUN_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                </select>
                <span className="text-xs text-zinc-500">Off runs the tool without asking. Once per chat asks the first time in a chat. Every call shows the inputs and waits. A model decides checks the call and asks you when it isn't sure.</span>
            </Field>
            {gate.run === "auto" && (
                <Field label="What the model checks">
                    <textarea
                        className={`${inputClass} min-h-20`}
                        value={gate.criterion}
                        placeholder="e.g. Only refunds under $100"
                        onChange={(event) => edit({ ...gate, criterion: event.target.value })}
                    />
                    <span className="text-xs text-zinc-500">Calls that clearly meet this run on their own. Anything else waits for you. Empty checks for risky actions instead.</span>
                </Field>
            )}
            <Field label="After it returns">
                <select
                    className={inputClass}
                    value={canReview ? gate.result : "never"}
                    disabled={!canReview}
                    onChange={(event) => {
                        if (canReview && isResultApproval(event.target.value)) {
                            edit({ ...gate, result: event.target.value });
                        }
                    }}
                >
                    {RESULT_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                </select>
                {kind === "tools" && (
                    <span className="text-xs text-zinc-500">The tool has already run. You accept or reject what it produced before the agent continues. Use this when the tool drafts something, especially with a model.</span>
                )}
                {kind === "connectionTools" && !isServiceTool && (
                    <span className="text-xs text-zinc-500">This server answers the call itself. Foundry can pause before it runs. It can't hold the result back.</span>
                )}
                {isServiceTool && (
                    <span className="text-xs text-zinc-500">Connection tools can pause before they run. Reviewing their results isn&apos;t available yet.</span>
                )}
                {kind === "pluginTools" && (
                    <span className="text-xs text-zinc-500">Plugin tools can pause before they run. Reviewing their results isn't available yet.</span>
                )}
            </Field>
            {tool && <UsedBy factory={factory} itemId={tool.id} onSelect={onSelect} />}
            {tool && <DeleteButton label="Delete tool" onClick={() => onRemove("tools", tool.id)} />}
        </>
    );
}

// The name the agent calls, what it reads about the tool, and, for a template that calls a model,
// which model runs. The code is fixed. Empty fields use the template's, so clearing the
// description restores it. Only a free name saves, so agents never see a blank or clashing one.
function ToolSettingsFields({
    tool,
    factory,
    models,
    focusName,
    onEdit,
}: {
    tool: ToolData;
    factory: FactoryData;
    models: GatewayModel[];
    focusName: boolean;
    onEdit: (tool: ToolData) => void;
}) {
    const spec = PREBUILT_TOOLS[tool.template];
    const modelSpec = spec.model;
    const [name, setName] = useState(tool.name);
    const [description, setDescription] = useState(tool.description || spec.description);
    const otherTools = factory.tools.filter((item) => item.id !== tool.id);
    const otherNames = otherTools.map((item) => item.name);
    const takenNames = [...reservedToolNames(), ...otherNames];
    const edit = (patch: Partial<ToolData>) => onEdit({
        ...tool,
        ...patch,
    });

    function editName(next: string) {
        setName(next);
        if (next && !takenNames.includes(next)) {
            edit({ name: next });
        }
    }

    function editDescription(text: string) {
        setDescription(text);
        const isDefault = text.trim() === spec.description;
        edit({ description: isDefault ? "" : text });
    }

    return (
        <>
            <SlugField label="Name" value={name} taken={takenNames} autoFocus={focusName} onChange={editName} />
            {modelSpec && (
                <ModelField
                    models={models.filter((item) => item.type === modelSpec.type)}
                    value={tool.model || modelSpec.default}
                    onPick={(model) => edit({ model: model === modelSpec.default ? "" : model })}
                />
            )}
            <Field label="Description">
                <textarea
                    className={`${inputClass} min-h-40 text-xs leading-relaxed`}
                    value={description}
                    placeholder={spec.description}
                    onChange={(event) => editDescription(event.target.value)}
                />
                <span className="text-xs text-zinc-500">What the agent reads to decide when and how to call it. Empty uses the default.</span>
            </Field>
            {tool.description && (
                <button
                    type="button"
                    onClick={() => editDescription(spec.description)}
                    className="-mt-2 self-start text-xs text-zinc-400 hover:text-zinc-100"
                >
                    Reset to the default description
                </button>
            )}
        </>
    );
}

function toolHeading(factory: FactoryData, toolKey: string, kind: "tools" | "connectionTools" | "pluginTools") {
    if (kind === "connectionTools") {
        const { connectionId, tool } = parseConnectionToolId(toolKey);
        const connection = factory.connections.find((item) => item.id === connectionId);
        if (!connection || !tool) {
            return null;
        }
        const source = connection.service ? `A ${SERVICES[connection.service].title} tool that runs in Foundry with this connection's sign-in.` : "A tool this server publishes.";
        return {
            title: tool,
            detail: `${connection.name}. ${source}`,
        };
    }
    if (kind === "pluginTools") {
        const owner = pluginOfTool(toolKey);
        if (!owner || !isPluginId(owner.pluginId)) {
            return null;
        }
        const plugin = PLUGINS[owner.pluginId];
        return {
            title: toolKey,
            detail: `${plugin.title} plugin. ${owner.summary}`,
        };
    }
    const tool = factory.tools.find((item) => item.id === toolKey);
    if (!tool) {
        return null;
    }
    const { summary } = PREBUILT_TOOLS[tool.template];
    return {
        title: tool.name,
        detail: tool.name === tool.template ? `${summary}.` : `${summary}. Made from ${tool.template}.`,
    };
}

// Plugins are read-only bundles. Approvals are set per tool; the skills ship as written.
// Each tool opens to show exactly what the model sees and what it can run in the sandbox.
function PluginForm({ pluginId, factory, onSelect, onEditPluginSecret, ...props }: InspectorProps & { pluginId: string }) {
    if (!isPluginId(pluginId)) {
        const installed = factory.installedPlugins.find((plugin) => plugin.id === pluginId);
        if (!installed) {
            return <p className="text-sm text-zinc-400">This plugin no longer exists.</p>;
        }
        return <InstalledPluginForm plugin={installed} factory={factory} onSelect={onSelect} {...props} />;
    }
    const plugin = PLUGINS[pluginId];
    const setNames = factory.pluginSecrets[pluginId] ?? [];

    return (
        <>
            <Heading title={plugin.title} detail={`${plugin.description}. Drag it onto an agent to add everything below.`} />
            {plugin.warning && (
                <p className="rounded-md border border-amber-900 bg-amber-950/40 px-2 py-1.5 text-xs leading-relaxed text-amber-300">{plugin.warning}</p>
            )}
            {plugin.env.length > 0 && (
                <div className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-zinc-400">Environment</span>
                    <span className="text-xs text-zinc-500">Stored encrypted for this factory. Only this plugin&apos;s tools read them, while they run, so schedules work too. Values can be replaced but never shown again.</span>
                    {plugin.env.map((envVar) => (
                        <SecretField
                            key={envVar.name}
                            name={envVar.name}
                            description={envVar.description}
                            isSet={setNames.includes(envVar.name)}
                            onSave={(value) => onEditPluginSecret(pluginId, envVar.name, value)}
                        />
                    ))}
                </div>
            )}
            {/* Not a Field: a <label> would forward clicks inside an open card to its button. */}
            <div className="flex flex-col gap-1">
                <span className="text-xs font-medium text-zinc-400">Tools</span>
                <div className="flex flex-col gap-1">
                    {plugin.clis.map((cli) => {
                        const gate = gateDetail(factory.toolGates[cli.name]);
                        const spec = cliToolSpec(cli);
                        const inputs = Object.entries(spec.inputs);
                        return (
                            <details key={cli.name} className="rounded-md border border-zinc-800 px-2 py-1.5">
                                <summary className="cursor-pointer">
                                    <span className="text-sm text-zinc-100">{cli.name}</span>
                                    <span className="block text-xs text-zinc-500">{cli.description} Runs {cli.programs.join(", ")}.</span>
                                    <span className="block text-xs text-zinc-500">{gate || "Runs without asking."}</span>
                                </summary>
                                <div className="mt-2 flex flex-col gap-3">
                                    <Internals label="Description the model sees">
                                        <p className="text-xs leading-relaxed text-zinc-400">{spec.description}</p>
                                    </Internals>
                                    <Internals label="Inputs">
                                        {inputs.map(([name, input]) => (
                                            <div key={name} className="text-xs">
                                                <span className="font-mono text-zinc-200">{name}</span>
                                                <span className="font-mono text-zinc-500"> {input.type}{input.isRequired ? "" : ", optional"}</span>
                                                <p className="text-zinc-400">{input.description}</p>
                                            </div>
                                        ))}
                                    </Internals>
                                    <Internals label="Programs it can start">
                                        <p className="font-mono text-xs text-zinc-400">{cli.programs.join(", ")}</p>
                                    </Internals>
                                    <Internals label="Sandbox packages">
                                        <p className="font-mono text-xs text-zinc-400">{cli.aptPackages.join(", ")}</p>
                                    </Internals>
                                    <button
                                        type="button"
                                        onClick={() => onSelect({
                                            collection: "pluginTools",
                                            id: cli.name,
                                        })}
                                        className="self-start rounded-md border border-zinc-800 px-2 py-1 text-xs text-zinc-200 hover:border-zinc-600"
                                    >
                                        Set approvals
                                    </button>
                                </div>
                            </details>
                        );
                    })}
                    {/* Typed tools come from a package, which owns their descriptions and inputs. */}
                    {plugin.tools.map((tool) => (
                        <button
                            key={tool.name}
                            type="button"
                            onClick={() => onSelect({
                                collection: "pluginTools",
                                id: tool.name,
                            })}
                            className="flex flex-col rounded-md border border-zinc-800 px-2 py-1.5 text-left hover:border-zinc-600"
                        >
                            <span className="text-sm text-zinc-100">{tool.name}</span>
                            <span className="text-xs text-zinc-500">{tool.summary}.</span>
                            <span className="text-xs text-zinc-500">{gateDetail(factory.toolGates[tool.name]) || "Runs without asking."}</span>
                        </button>
                    ))}
                </div>
            </div>
            <PluginSkills skills={plugin.skills} />
            <UsedBy factory={factory} itemId={pluginId} onSelect={onSelect} />
        </>
    );
}

// A plugin from the plugin catalog: a copy of its skills, and the MCP servers they're written
// for. Its skills can call those servers' tools, so each one can be added as a connection here.
function InstalledPluginForm({
    plugin,
    factory,
    onSelect,
    onRemovePlugin,
    onAddPluginServer,
}: Pick<InspectorProps, "factory" | "onSelect" | "onRemovePlugin" | "onAddPluginServer"> & { plugin: InstalledPluginData }) {
    const byline = plugin.author ? `By ${plugin.author}. ` : "";

    return (
        <>
            <Heading
                title={plugin.title}
                detail={`${byline}${plugin.description} Drag it onto an agent to add its skills.`}
                action={plugin.detailsUrl && (
                    <a href={plugin.detailsUrl} target="_blank" rel="noreferrer" className="text-xs text-zinc-500 underline hover:text-zinc-300">
                        Details
                    </a>
                )}
            />
            {/* Not a Field: a <label> would forward clicks on a row to the first Add button. */}
            {plugin.servers.length > 0 && (
                <div className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-zinc-400">Connections it&apos;s written for</span>
                    <div className="flex flex-col gap-1">
                        <span className="text-xs text-zinc-500">Its skills call these servers&apos; tools. Add the ones you use, then attach them to the same agents. A server that needs an API key takes it on its connection.</span>
                        {plugin.servers.map((server) => {
                            const isAdded = factory.connections.some((connection) => (server.service ? connection.service === server.service : connection.url === server.url));
                            const where = server.service ? SERVICES[server.service].title : server.url;
                            const needsKey = headerKeys(server.headers).length > 0;
                            return (
                                <div key={server.name} className="flex items-center gap-2 rounded-md border border-zinc-800 px-2 py-1.5">
                                    <div className="flex min-w-0 flex-1 flex-col">
                                        <span className="truncate text-sm text-zinc-100">{server.name}</span>
                                        <span className="truncate text-xs text-zinc-500">{needsKey ? `${where} · needs an API key` : where}</span>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={isAdded}
                                        onClick={() => onAddPluginServer(server)}
                                        className="shrink-0 rounded-md border border-zinc-700 px-2 py-1 text-xs text-zinc-200 hover:border-zinc-500 disabled:border-zinc-800 disabled:text-zinc-600"
                                    >
                                        {isAdded ? "Added" : "Add"}
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}
            <PluginSkills skills={plugin.skills} />
            {plugin.leftOut.length > 0 && (
                <div className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-zinc-400">Left out</span>
                    <span className="text-xs text-zinc-500">Foundry only copies skills, so skills that point at these won&apos;t find them: {plugin.leftOut.join(", ")}.</span>
                </div>
            )}
            <UsedBy factory={factory} itemId={plugin.id} onSelect={onSelect} />
            <DeleteButton label="Remove plugin" onClick={() => onRemovePlugin(plugin.id)} />
        </>
    );
}

function PluginSkills({ skills }: { skills: PluginSkill[] }) {
    if (skills.length === 0) {
        return null;
    }
    return (
        <Field label="Skills">
            <div className="flex flex-col gap-1">
                {skills.map((skill) => (
                    <details key={skill.name} className="rounded-md border border-zinc-800 px-2 py-1.5">
                        <summary className="cursor-pointer text-sm text-zinc-100">{skill.name}</summary>
                        <p className="mt-1 text-xs text-zinc-500">{skill.description}</p>
                        <pre className="mt-2 max-h-96 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-zinc-400">{skill.content}</pre>
                    </details>
                ))}
            </div>
        </Field>
    );
}

// A plugin's env var or a connection's API key. Write-only: the value never comes back from the
// server, so the field only ever replaces it.
function SecretField({ name, description, isSet, onSave }: { name: string; description: string; isSet: boolean; onSave: (value: string | null) => void }) {
    const [draft, setDraft] = useState("");
    const value = draft.trim();

    function save() {
        onSave(value);
        setDraft("");
    }

    return (
        <div className="flex flex-col gap-1.5 rounded-md border border-zinc-800 px-2 py-1.5">
            <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm text-zinc-100">{name}</span>
                <span className={`text-xs ${isSet ? "text-zinc-400" : "text-amber-400"}`}>{isSet ? "Set" : "Not set"}</span>
            </div>
            <span className="text-xs text-zinc-500">{description}</span>
            <div className="flex gap-1">
                <input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    className={inputClass}
                    placeholder={isSet ? "Paste a new value to replace it" : "Paste the value"}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" && value) {
                            save();
                        }
                    }}
                />
                <button
                    type="button"
                    onClick={save}
                    disabled={!value}
                    className="rounded-md border border-zinc-800 px-2 text-xs text-zinc-200 hover:border-zinc-600 disabled:opacity-40 disabled:hover:border-zinc-800"
                >
                    Save
                </button>
                {isSet && (
                    <button
                        type="button"
                        onClick={() => onSave(null)}
                        className="rounded-md border border-zinc-800 px-2 text-xs text-zinc-400 hover:border-red-900 hover:text-red-300"
                    >
                        Clear
                    </button>
                )}
            </div>
        </div>
    );
}

function Internals({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex flex-col gap-1">
            <span className="text-[11px] tracking-wide text-zinc-500 uppercase">{label}</span>
            {children}
        </div>
    );
}

function SkillForm({ skill, factory, onEdit, onRemove, onAttachReferences, onSelect, isEditing, onEditingChange }: InspectorProps & { skill: SkillData }) {
    const otherSkills = factory.skills.filter((item) => item.id !== skill.id);
    const takenNames = otherSkills.map((item) => item.name);

    return (
        <>
            <Heading
                title="Skill"
                detail="Instructions an agent loads only when the task calls for them."
                action={<EditButton label="Edit skill" onClick={() => onEditingChange(true)} />}
            />
            <ReadOnly label="Name">
                <span className="font-mono text-sm text-zinc-100">{skill.name}</span>
            </ReadOnly>
            <ReadOnly label="When to load">
                {skill.description ? <p className="text-sm whitespace-pre-wrap text-zinc-300">{skill.description}</p> : <NotSet />}
            </ReadOnly>
            {/* Above the content, so a long skill doesn't push it out of view. */}
            <UsedBy factory={factory} itemId={skill.id} onSelect={onSelect} />
            <ReadOnly label="Content">
                {skill.content ? (
                    <pre className="rounded-md border border-zinc-800 bg-zinc-900/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-zinc-300">{skill.content}</pre>
                ) : (
                    <NotSet />
                )}
            </ReadOnly>
            <DeleteButton label="Delete skill" onClick={() => onRemove("skills", skill.id)} />
            {isEditing && (
                <SkillEditor
                    skill={skill}
                    factory={factory}
                    takenNames={takenNames}
                    onSave={(next, missing) => {
                        onEdit("skills", next, 0);
                        onAttachReferences(missing);
                    }}
                    onClose={() => onEditingChange(false)}
                />
            )}
        </>
    );
}

// Edits a draft. Nothing saves until Save, so a half-typed name never reaches the agent. When the
// agents using the skill lack something it names, Save asks before adding it to them.
function SkillEditor({
    skill,
    factory,
    takenNames,
    onSave,
    onClose,
}: {
    skill: SkillData;
    factory: FactoryData;
    takenNames: string[];
    onSave: (skill: SkillData, missing: MissingReferences[]) => void;
    onClose: () => void;
}) {
    const [draft, setDraft] = useState(skill);
    const [missing, setMissing] = useState<MissingReferences[] | null>(null);
    const isNameValid = draft.name !== "" && !takenNames.includes(draft.name);
    const isDirty = draft.name !== skill.name || draft.description !== skill.description || draft.content !== skill.content;
    const options = referenceOptions(factory);
    const edit = (patch: Partial<SkillData>) => setDraft({
        ...draft,
        ...patch,
    });

    // A pasted SKILL.md fills in the name and when to load from its frontmatter, which the content
    // then drops, as it does for a plugin's skills.
    function editContent(text: string) {
        const parsed = parseSkillMarkdown(text);
        edit({
            name: toSlug(parsed.name) || draft.name,
            description: parsed.description || draft.description,
            content: parsed.content,
        });
    }

    function save(added: MissingReferences[]) {
        onSave(draft, added);
        onClose();
    }

    if (missing) {
        return (
            <AddReferencesDialog
                skillName={draft.name}
                missing={missing}
                onAdd={() => save(missing)}
                onSkip={() => save([])}
                onBack={() => setMissing(null)}
            />
        );
    }

    return (
        <EditorModal
            title={`Edit skill · ${skill.name}`}
            isDirty={isDirty}
            canSave={isNameValid}
            onSave={() => {
                const users = factory.agents.filter((agent) => agent.skillIds.includes(skill.id));
                const found = missingReferences(draft.content, users, options);
                if (found.length > 0) {
                    setMissing(found);
                    return;
                }
                save([]);
            }}
            onClose={onClose}
        >
            <SlugField label="Name" value={draft.name} taken={takenNames} onChange={(name) => edit({ name })} />
            <Field label="When to load">
                <textarea className={`${inputClass} min-h-16`} value={draft.description} onChange={(event) => edit({ description: event.target.value })} />
            </Field>
            <ReferenceTextarea
                label="Content (markdown)"
                className={`${inputClass} min-h-[45vh] font-mono text-xs leading-relaxed`}
                value={draft.content}
                options={options}
                onChange={editContent}
            />
        </EditorModal>
    );
}

// Asked on Save when agents using the skill lack something it names. Adding can change several
// agents at once, so it lists each one with what it gets.
function AddReferencesDialog({
    skillName,
    missing,
    onAdd,
    onSkip,
    onBack,
}: {
    skillName: string;
    missing: MissingReferences[];
    onAdd: () => void;
    onSkip: () => void;
    onBack: () => void;
}) {
    const agentCount = missing.length;
    const target = agentCount === 1 ? missing[0].agent.name || "1 agent" : `${agentCount} agents`;
    const footer = (
        <>
            <button type="button" onClick={onBack} className="mr-auto rounded-md border border-zinc-800 px-3 py-1.5 text-xs text-zinc-300 hover:border-zinc-600">
                Back to editing
            </button>
            <button type="button" onClick={onSkip} className="rounded-md border border-zinc-800 px-3 py-1.5 text-xs text-zinc-300 hover:border-zinc-600">
                Save without adding
            </button>
            <button type="button" onClick={onAdd} className="rounded-md bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-900 hover:bg-white">
                Add to {target} and save
            </button>
        </>
    );

    return (
        <Dialog title="Add what this skill names?" footer={footer} onClose={onBack}>
            <p className="text-sm text-zinc-300">
                <span className="font-mono">{skillName}</span> names items that {agentCount === 1 ? "an agent using it doesn't" : `${agentCount} agents using it don't`} have yet.
                Adding attaches each item to the agent listed with it{agentCount > 1 ? ", so this changes every agent below" : ""}.
            </p>
            <MissingList missing={missing} />
        </Dialog>
    );
}

// Each agent with the items it would get, then the warning for any risky plugin among them.
function MissingList({ missing }: { missing: MissingReferences[] }) {
    const options = missing.flatMap((entry) => entry.options);
    // A risky plugin, like the browser, says why before it's added, as when it's dragged on.
    const warnings = new Set<string>();
    for (const item of options) {
        const warning = isPluginId(item.id) ? PLUGINS[item.id].warning : undefined;
        if (warning) {
            warnings.add(warning);
        }
    }

    return (
        <div className="flex flex-col gap-1.5">
            <ul className="flex flex-col gap-1">
                {missing.map(({ agent, options: agentOptions }) => (
                    <li key={agent.id} className="text-xs text-zinc-300">
                        <span className="font-medium text-zinc-100">{agent.name || "Unnamed"}</span> gets {agentOptions.map(describeOption).join(", ")}
                    </li>
                ))}
            </ul>
            {[...warnings].map((warning) => (
                <p key={warning} className="rounded-md border border-amber-900 bg-amber-950/40 px-2 py-1.5 text-xs leading-relaxed text-amber-300">
                    {warning}
                </p>
            ))}
        </div>
    );
}

function ConnectionForm({ connection, factory, catalogs, catalogErrors, onEdit, onEditConnectionKey, onRemove, onSelect, onSignOut, isEditing, onEditingChange }: InspectorProps & { connection: ConnectionData }) {
    const otherConnections = factory.connections.filter((item) => item.id !== connection.id);
    const takenNames = otherConnections.map((item) => item.name);
    const service = connection.service ? SERVICES[connection.service] : null;
    const isUrlAllowed = isAllowedMcpUrl(connection.url);
    const keys = headerKeys(connection.headers);
    const detail = service ? `${service.title}, built into Foundry. Drag it onto an agent to give it these tools.` : "An MCP server. Drag it onto an agent to give it the server's tools.";
    // The URL field already says when the URL can't be used.
    const toolsError = isUrlAllowed ? catalogErrors[connection.id] : undefined;
    const toolNames = catalogs[connection.id] ?? [];

    return (
        <>
            <Heading
                title="Connection"
                detail={detail}
                action={<EditButton label="Edit connection" onClick={() => onEditingChange(true)} />}
            />
            <ReadOnly label="Name">
                <span className="font-mono text-sm text-zinc-100">{connection.name}</span>
            </ReadOnly>
            {service ? (
                <ReadOnly label="What signing in allows">
                    <span className="text-xs text-zinc-300">{service.access}</span>
                </ReadOnly>
            ) : (
                <ReadOnly label="URL">
                    {connection.url ? <span className="font-mono text-xs break-all text-zinc-300">{connection.url}</span> : <NotSet />}
                    {!isUrlAllowed && <span className="text-xs text-amber-400">Needs a public https URL. Agents skip it until then.</span>}
                </ReadOnly>
            )}
            {keys.length > 0 && (
                <div className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-zinc-400">API keys</span>
                    <span className="text-xs text-zinc-500">Stored encrypted, and only sent to this URL. Agents never see them, and schedules use them too. Values can be replaced but never shown again.</span>
                    {keys.map((keyName) => (
                        <SecretField
                            key={keyName}
                            name={keyName}
                            description={keyDescription(connection.headers, keyName)}
                            isSet={connection.savedKeys.includes(keyName)}
                            onSave={(value) => onEditConnectionKey(connection.id, keyName, value)}
                        />
                    ))}
                </div>
            )}
            <SignInField
                factoryId={factory.id}
                connection={connection}
                canSignIn={service !== null || isUrlAllowed}
                onSignOut={() => onSignOut(connection.id)}
            />
            {toolsError && <span className="text-xs text-amber-400">{toolsError}</span>}
            {/* Collapsed, since a server can publish dozens of tools. */}
            {toolNames.length > 0 && (
                <details className="rounded-md border border-zinc-800 px-2 py-1.5">
                    <summary className="cursor-pointer text-xs font-medium text-zinc-400">Tools ({toolNames.length})</summary>
                    <div className="mt-2 flex flex-col gap-1">
                        <span className="text-xs text-zinc-500">Pick a tool to set its approvals. They apply on every agent with this connection.</span>
                        {toolNames.map((toolName) => {
                            const toolKey = connectionToolId(connection.id, toolName);
                            return (
                                <button
                                    key={toolName}
                                    type="button"
                                    onClick={() => onSelect({
                                        collection: "connectionTools",
                                        id: toolKey,
                                    })}
                                    className="flex flex-col rounded-md border border-zinc-800 px-2 py-1.5 text-left hover:border-zinc-600"
                                >
                                    <span className="font-mono text-xs break-all text-zinc-100">{toolName}</span>
                                    <span className="text-xs text-zinc-500">{gateDetail(factory.toolGates[toolKey]) || "Runs without asking."}</span>
                                </button>
                            );
                        })}
                    </div>
                </details>
            )}
            <UsedBy factory={factory} itemId={connection.id} onSelect={onSelect} />
            <DeleteButton label="Delete connection" onClick={() => onRemove("connections", connection.id)} />
            {isEditing && (
                <ConnectionEditor
                    connection={connection}
                    takenNames={takenNames}
                    onSave={(next) => onEdit("connections", next, 0)}
                    onClose={() => onEditingChange(false)}
                />
            )}
        </>
    );
}

// "Sent in the authorization header."
function keyDescription(headers: HeaderTemplates, keyName: string) {
    const headerNames = Object.keys(headers);
    const usingKey = headerNames.filter((name) => headerKeys({ [name]: headers[name] }).includes(keyName));
    return `Sent in the ${usingKey.join(" and ")} header.`;
}

function ConnectionEditor({
    connection,
    takenNames,
    onSave,
    onClose,
}: {
    connection: ConnectionData;
    takenNames: string[];
    onSave: (connection: ConnectionData) => void;
    onClose: () => void;
}) {
    const [draft, setDraft] = useState(connection);
    const isNameValid = draft.name !== "" && !takenNames.includes(draft.name);
    const isUrlAllowed = isAllowedMcpUrl(draft.url);
    const isUrlChanged = draft.url.trim() !== connection.url;
    const isDirty = draft.name !== connection.name || draft.url !== connection.url;
    const edit = (patch: Partial<ConnectionData>) => setDraft({
        ...draft,
        ...patch,
    });

    return (
        <EditorModal
            title={`Edit connection · ${connection.name}`}
            isDirty={isDirty}
            canSave={isNameValid}
            onSave={() => {
                // Saving a new URL signs the connection out and clears its API keys on the server too.
                onSave({
                    ...draft,
                    savedKeys: isUrlChanged ? [] : connection.savedKeys,
                    signIn: isUrlChanged ? null : connection.signIn,
                });
                onClose();
            }}
            onClose={onClose}
        >
            <SlugField label="Name" value={draft.name} taken={takenNames} toName={toConnectionSlug} onChange={(name) => edit({ name })} />
            {!connection.service && (
                <Field label="URL">
                    <input className={inputClass} value={draft.url} placeholder="https://mcp.example.com/mcp" onChange={(event) => edit({ url: event.target.value })} />
                    {!isUrlAllowed && <span className="text-xs text-amber-400">Needs a public https URL. Agents skip it until then.</span>}
                    {connection.signIn && isUrlChanged && <span className="text-xs text-amber-400">Saving a new URL signs this connection out.</span>}
                    {connection.savedKeys.length > 0 && isUrlChanged && <span className="text-xs text-amber-400">Saving a new URL clears this connection&apos;s API keys.</span>}
                </Field>
            )}
        </EditorModal>
    );
}

const SIGN_IN_METHOD_LABELS: Record<SignInMethod, string> = {
    "vercel-connect": "through Vercel Connect, which keeps the tokens",
    "client-metadata": "with Foundry's OAuth client. The tokens are stored encrypted",
    "dynamic-registration": "with a client Foundry registered on the server. The tokens are stored encrypted",
    google: "with Google, through Foundry's Google app. The tokens are stored encrypted",
};

// Sign-in runs in a popup: /oauth/start sends it to the server's consent page, and the callback
// reports back to the builder. Tokens stay on the server.
function SignInField({
    factoryId,
    connection,
    canSignIn,
    onSignOut,
}: {
    factoryId: string;
    connection: ConnectionData;
    canSignIn: boolean;
    onSignOut: () => void;
}) {
    const { signIn } = connection;

    function openSignIn() {
        const url = new URL("/oauth/start", window.location.origin);
        url.searchParams.set("factory", factoryId);
        url.searchParams.set("connection", connection.id);
        window.open(url, "foundry-sign-in", "popup,width=520,height=720");
    }

    return (
        <ReadOnly label="Sign-in">
            <SignInSummary signIn={signIn} isRequired={connection.service !== null} />
            <div className="flex gap-1">
                <button
                    type="button"
                    onClick={openSignIn}
                    disabled={!canSignIn}
                    className="rounded-md border border-zinc-700 px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-500 disabled:opacity-40 disabled:hover:border-zinc-700"
                >
                    {signIn ? "Sign in again" : "Sign in"}
                </button>
                {signIn && (
                    <button
                        type="button"
                        onClick={onSignOut}
                        className="rounded-md border border-zinc-800 px-2.5 py-1 text-xs text-zinc-400 hover:border-red-900 hover:text-red-300"
                    >
                        Sign out
                    </button>
                )}
            </div>
            <span className="text-xs text-zinc-500">Agents use the sign-in for this connection&apos;s calls, but never see its tokens. Schedules use it too.</span>
            {signIn?.method === "google" && (
                <span className="text-xs text-zinc-500">
                    Signing out deletes the tokens here. Foundry stays listed in your Google account until you remove it under{" "}
                    <a href="https://myaccount.google.com/connections" target="_blank" rel="noreferrer" className="underline hover:text-zinc-300">third-party connections</a>.
                </span>
            )}
        </ReadOnly>
    );
}

// A service has no tools without a sign-in. An MCP server may be public.
function SignInSummary({ signIn, isRequired }: { signIn: SignInStatus | null; isRequired: boolean }) {
    if (!signIn) {
        const text = isRequired ? "Not signed in. Its tools fail until someone signs in." : "Not signed in. Public servers don't need it.";
        return <span className="text-xs text-zinc-500">{text}</span>;
    }
    if (signIn.needsReconnect) {
        return <span className="text-xs text-amber-400">The server ended this sign-in. Calls fail until someone signs in again.</span>;
    }
    const date = new Date(signIn.signedInAt).toLocaleDateString();
    return <span className="text-xs text-zinc-300">Signed in on {date} {SIGN_IN_METHOD_LABELS[signIn.method]}.</span>;
}

// Saves with the button or Cmd/Ctrl+Enter. Escape, Cancel, or the backdrop close it, asking first
// when there are unsaved changes.
function EditorModal({
    title,
    isDirty,
    canSave,
    onSave,
    onClose,
    children,
}: {
    title: string;
    isDirty: boolean;
    canSave: boolean;
    onSave: () => void;
    onClose: () => void;
    children: ReactNode;
}) {
    function close() {
        if (isDirty && !window.confirm("Discard your changes?")) {
            return;
        }
        onClose();
    }

    function save() {
        if (canSave) {
            onSave();
        }
    }

    // Re-registered each render so the keys always see the latest draft.
    useEffect(() => {
        function onKeyDown(event: KeyboardEvent) {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                save();
            }
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    });

    const footer = (
        <>
            <span className="mr-auto text-xs text-zinc-600">⌘↵ to save · Esc to cancel</span>
            <button type="button" onClick={close} className="rounded-md border border-zinc-800 px-3 py-1.5 text-xs text-zinc-300 hover:border-zinc-600">
                Cancel
            </button>
            <button
                type="button"
                onClick={save}
                disabled={!canSave}
                className="rounded-md bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-900 hover:bg-white disabled:opacity-40"
            >
                Save
            </button>
        </>
    );

    return (
        <Dialog title={title} footer={footer} onClose={close}>
            {children}
        </Dialog>
    );
}

// A modal with a title, a scrolling body, and a row of buttons. Escape and the backdrop call onClose.
function Dialog({ title, footer, onClose, children }: { title: string; footer: ReactNode; onClose: () => void; children: ReactNode }) {
    // Re-registered each render so Escape always calls the latest onClose.
    useEffect(() => {
        function onKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape") {
                onClose();
            }
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    });

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onClose}>
            <div
                role="dialog"
                aria-label={title}
                onClick={(event) => event.stopPropagation()}
                className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-lg border border-zinc-800 bg-zinc-950"
            >
                <div className="border-b border-zinc-800 px-4 py-3">
                    <h2 className="truncate text-sm font-semibold text-zinc-100">{title}</h2>
                </div>
                <div className="flex flex-col gap-4 overflow-y-auto p-4">{children}</div>
                <div className="flex items-center justify-end gap-2 border-t border-zinc-800 px-4 py-3">{footer}</div>
            </div>
        </div>
    );
}

// What the model thought on its latest run, with what it said and called in between.
// OpenAI models send a summary of their reasoning; others send it as written.
function ReasoningTraces({ traces, isOrchestrator }: { traces: AgentTrace[]; isOrchestrator: boolean }) {
    if (traces.length === 0) {
        const hint = isOrchestrator ? "Send it a message from Chat." : "It shows up once the orchestrator delegates to it.";
        return <p className="text-xs text-zinc-500">No runs yet. {hint}</p>;
    }

    return (
        <div className="flex flex-col gap-4">
            {traces.map((trace) => {
                const hasReasoning = trace.parts.some((part) => part.type === "reasoning");
                return (
                    <section key={trace.id} className="flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                            {trace.isRunning && <Spinner />}
                            <span className="truncate text-xs font-medium text-zinc-300">{trace.label}</span>
                            <span className="ml-auto shrink-0 text-[11px] text-zinc-600">{trace.isRunning ? "Running" : "Finished"}</span>
                        </div>
                        {trace.parts.length === 0 && <p className="text-xs text-zinc-500">{trace.isRunning ? "Waiting for the model…" : "Nothing was recorded for this run."}</p>}
                        {trace.parts.length > 0 && !hasReasoning && !trace.isRunning && (
                            <p className="text-xs text-zinc-500">The model didn&apos;t share any reasoning for this run.</p>
                        )}
                        {trace.parts.map((part, index) => {
                            if (part.type === "reasoning") {
                                return (
                                    <div key={part.id ?? index} className="rounded-md border border-violet-900/60 bg-violet-950/20 p-2">
                                        <span className="text-[10px] tracking-wide text-violet-300/80 uppercase">Thinking</span>
                                        <p className="text-xs leading-relaxed whitespace-pre-wrap text-zinc-300">
                                            {part.text}
                                            {part.state === "streaming" && <span className="ml-0.5 animate-pulse text-violet-300">▍</span>}
                                        </p>
                                    </div>
                                );
                            }
                            if (part.type === "tool") {
                                return (
                                    <div key={part.callId} className="truncate px-1 font-mono text-[11px] text-zinc-500">
                                        → {part.kind} · {part.name} · {part.state}
                                    </div>
                                );
                            }
                            if (part.type === "text") {
                                return (
                                    <p key={part.id ?? index} className="px-1 text-xs whitespace-pre-wrap text-zinc-400">
                                        {part.text}
                                    </p>
                                );
                            }
                            return null;
                        })}
                    </section>
                );
            })}
        </div>
    );
}

function ChannelForm({ channel, factory, bots, onEdit, onChannelLinked, onUnlinkChannel, onRemove }: InspectorProps & { channel: ChannelData }) {
    const otherChannels = factory.channels.filter((item) => item.id !== channel.id);
    const takenKinds = otherChannels.map((item) => item.kind);
    const availableKinds = CHANNEL_KINDS.filter((kind) => !takenKinds.includes(kind));
    const edit = (patch: Partial<ChannelData>) => onEdit("channels", {
        ...channel,
        ...patch,
    });

    return (
        <>
            <Heading title="Channel" detail="Where people message the factory. Messages go to the orchestrator." />
            <Field label="Platform">
                {/* Saving a new platform unlinks the channel. */}
                <select className={inputClass} value={channel.kind} onChange={(event) => edit({ kind: event.target.value, placeId: null })}>
                    {availableKinds.map((kind) => (
                        <option key={kind} value={kind}>{CHANNEL_LABELS[kind]}</option>
                    ))}
                </select>
            </Field>
            <Toggle label="Enabled" checked={channel.enabled} onChange={(enabled) => edit({ enabled })} />
            {isBotChannelKind(channel.kind)
                ? <ChannelLink key={channel.kind} kind={channel.kind} channel={channel} factoryId={factory.id} bots={bots} onLinked={onChannelLinked} onUnlink={onUnlinkChannel} />
                : <p className="text-xs text-zinc-500">The builder&apos;s chat. The Chat button on the orchestrator always works.</p>}
            <DeleteButton label="Delete channel" onClick={() => onRemove("channels", channel.id)} />
        </>
    );
}

const LINK_CHECK_MS = 3000;

const stepsClass = "flex list-decimal flex-col gap-2 pl-4 text-xs text-zinc-300";
const codeClass = "rounded bg-zinc-900 px-1 text-zinc-100";

// What linking each place means, shown under the place picker.
const LINK_PLACES = {
    discord: {
        group: {
            label: "A Discord server",
            detail: "Everyone in the server can message this factory with /ask. You add Foundry's bot to the server, then send it a one-time code from there.",
        },
        private: {
            label: "A DM with the bot",
            detail: "Only you can message this factory, in your DM with Foundry's bot. You send the bot a one-time code there.",
        },
    },
    telegram: {
        group: {
            label: "A Telegram group",
            detail: "Everyone in the group can message this factory. You add Foundry's bot to the group, and Telegram sends it a one-time code for you.",
        },
        private: {
            label: "A private chat with the bot",
            detail: "Only you can message this factory, in your chat with Foundry's bot. Telegram sends the bot a one-time code for you.",
        },
    },
};

// A bot channel answers in the one place someone sent its code from. Walks the owner through
// adding the bot and sending the code, then says how people there reach the factory.
function ChannelLink({
    kind,
    channel,
    factoryId,
    bots,
    onLinked,
    onUnlink,
}: {
    kind: BotChannelKind;
    channel: ChannelData;
    factoryId: string;
    bots: ChannelBots;
    onLinked: (channelId: string, placeId: string) => void;
    onUnlink: (channelId: string) => void;
}) {
    const [linkCode, setLinkCode] = useState<ChannelLinkCode | null>(null);
    const [error, setError] = useState("");
    // Discord channels mostly go in a server, Telegram ones in a private chat.
    const [place, setPlace] = useState<LinkPlace>(kind === "discord" ? "group" : "private");
    const isWaiting = linkCode !== null && channel.placeId === null;

    // Checks until the bot gets the code, or the code expires.
    useEffect(() => {
        if (!linkCode || !isWaiting) {
            return;
        }
        const interval = setInterval(async () => {
            if (Date.now() > linkCode.expiresAt) {
                setLinkCode(null);
                setError("The code expired. Get a new one.");
                return;
            }
            const placeId = await channelPlace(factoryId, channel.id);
            if (placeId) {
                setLinkCode(null);
                onLinked(channel.id, placeId);
            }
        }, LINK_CHECK_MS);
        return () => clearInterval(interval);
        // onLinked only sets the builder's state, so a new copy of it each render changes nothing.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [linkCode, isWaiting, factoryId, channel.id]);

    async function getCode() {
        setError("");
        try {
            setLinkCode(await startChannelLink(factoryId, channel.id));
        } catch {
            setError("Couldn't get a code. Try again in a moment.");
        }
    }

    if (channel.placeId) {
        return <LinkedChannel kind={kind} placeId={channel.placeId} telegramUsername={bots.telegramUsername} onUnlink={() => onUnlink(channel.id)} />;
    }
    const places = LINK_PLACES[kind];
    return (
        <>
            <Field label="Where should it answer?">
                <select className={inputClass} value={place} onChange={(event) => setPlace(event.target.value === "group" ? "group" : "private")}>
                    <option value="group">{places.group.label}</option>
                    <option value="private">{places.private.label}</option>
                </select>
            </Field>
            <p className="text-xs text-zinc-500">{places[place].detail}</p>
            {linkCode ? (
                <ReadOnly label="Send the code">
                    <LinkSteps kind={kind} place={place} code={linkCode.code} bots={bots} />
                    <span className="flex items-center gap-2 text-xs text-zinc-500">
                        <Spinner />
                        Waiting for the bot to get the code. It works once, until {timeOf(linkCode.expiresAt)}.
                    </span>
                </ReadOnly>
            ) : (
                <div className="flex flex-col gap-1">
                    <div>
                        <button
                            type="button"
                            onClick={() => void getCode()}
                            className="rounded-md border border-zinc-700 px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-500"
                        >
                            Get a link code
                        </button>
                    </div>
                    {error && <span className="text-xs text-amber-400">{error}</span>}
                </div>
            )}
        </>
    );
}

// Like "3:42 PM", in the owner's own time zone.
function timeOf(timestamp: number) {
    return new Date(timestamp).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
    });
}

// How to send the code from the place picked above.
function LinkSteps({ kind, place, code, bots }: { kind: BotChannelKind; place: LinkPlace; code: string; bots: ChannelBots }) {
    const { discordInstallUrl, telegramUsername } = bots;
    const telegramBot = telegramUsername ? `@${telegramUsername}` : "Foundry's bot";
    // Telegram sends the bot `/start <code>` from these: in a private chat, or in the group someone picks.
    const telegramChatUrl = telegramUsername ? `https://t.me/${telegramUsername}?start=${code}` : null;
    const telegramGroupUrl = telegramUsername ? `https://t.me/${telegramUsername}?startgroup=${code}` : null;
    // A command in a group only reaches the bot when it names it.
    const telegramCommand = `/start@${telegramUsername ?? "<bot username>"} ${code}`;
    const pasteCode = (
        <li className="flex flex-col gap-1">
            Paste this code into the command&apos;s <b>message</b> box and press Enter:
            <CopyableCode text={code} />
        </li>
    );

    const steps = {
        discord: {
            group: (
                <ol className={stepsClass}>
                    <li>
                        <MaybeLink href={discordInstallUrl}>Add Foundry&apos;s bot to your server</MaybeLink>, pick the server, and choose <b>Authorize</b>. You need the Manage Server permission there.
                    </li>
                    <li>In any channel the bot can see, type <code className={codeClass}>/ask</code> and pick the bot&apos;s command.</li>
                    {pasteCode}
                </ol>
            ),
            private: (
                <ol className={stepsClass}>
                    <li>
                        Open a DM with the bot: in a server you share with it, click its name in the member list and choose <b>Message</b>. No shared server? <MaybeLink href={discordInstallUrl}>Add the bot to one of yours</MaybeLink> first.
                    </li>
                    <li>In the DM, type <code className={codeClass}>/ask</code> and pick the bot&apos;s command.</li>
                    {pasteCode}
                </ol>
            ),
        },
        telegram: {
            group: (
                <div className="flex flex-col gap-2 text-xs text-zinc-300">
                    <p>
                        <MaybeLink href={telegramGroupUrl}>Add {telegramBot} to a group</MaybeLink> and pick the group. Telegram sends the bot the code there for you. You need permission to add members to the group.
                    </p>
                    <div className="flex flex-col gap-1">
                        Bot already in the group? Send this there instead:
                        <CopyableCode text={telegramCommand} />
                    </div>
                </div>
            ),
            private: (
                <div className="flex flex-col gap-2 text-xs text-zinc-300">
                    <p>
                        <MaybeLink href={telegramChatUrl}>Open a chat with {telegramBot}</MaybeLink> and press <b>Start</b>. Telegram sends the bot the code for you.
                    </p>
                    <div className="flex flex-col gap-1">
                        Already chatting with the bot? Send it this code instead:
                        <CopyableCode text={code} />
                    </div>
                </div>
            ),
        },
    };
    return steps[kind][place];
}

// Where a linked channel answers, and how people there message the factory.
function LinkedChannel({
    kind,
    placeId,
    telegramUsername,
    onUnlink,
}: {
    kind: BotChannelKind;
    placeId: string;
    telegramUsername: string | null;
    onUnlink: () => void;
}) {
    const place = linkedPlace(kind, placeId);
    const telegramAsk = `/ask@${telegramUsername ?? "<bot username>"}`;

    const usage = {
        discord: {
            group: (
                <>
                    Answers in a Discord server (<code className="text-zinc-500">{placeId}</code>). Anyone there can type <code className={codeClass}>/ask</code> in a channel the bot can see, put their request in its <b>message</b> box, and press Enter. The bot replies in that channel.
                </>
            ),
            private: (
                <>
                    Answers in your DM with the bot. Type <code className={codeClass}>/ask</code> there, put your request in its <b>message</b> box, and press Enter.
                </>
            ),
        },
        telegram: {
            group: (
                <>
                    Answers in a Telegram group (<code className="text-zinc-500">{placeId}</code>). People there reply to one of the bot&apos;s messages, or start a message with <code className={codeClass}>{telegramAsk}</code>. If @mentions of the bot go unanswered, make it a group admin.
                </>
            ),
            private: <>Answers in your private chat with the bot. Send it any message there.</>,
        },
    };
    return (
        <ReadOnly label="Linked">
            <span className="text-xs text-zinc-300">{usage[kind][place]}</span>
            <span className="text-xs text-zinc-500">Turn off Enabled to pause it without unlinking.</span>
            <div>
                <button
                    type="button"
                    onClick={onUnlink}
                    className="rounded-md border border-zinc-800 px-2.5 py-1 text-xs text-zinc-400 hover:border-red-900 hover:text-red-300"
                >
                    Unlink
                </button>
            </div>
        </ReadOnly>
    );
}

// A link when the deployment set one up, or else just its text.
function MaybeLink({ href, children }: { href: string | null; children: ReactNode }) {
    if (!href) {
        return <>{children}</>;
    }
    return (
        <a href={href} target="_blank" rel="noreferrer" className="underline hover:text-zinc-100">
            {children}
        </a>
    );
}

const COPIED_MS = 1500;

// Text to paste somewhere else, with a button that copies it.
function CopyableCode({ text }: { text: string }) {
    const [isCopied, setIsCopied] = useState(false);

    async function copy() {
        await navigator.clipboard.writeText(text);
        setIsCopied(true);
        setTimeout(() => setIsCopied(false), COPIED_MS);
    }

    return (
        <span className="flex items-center gap-2">
            <code className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-100 select-all">{text}</code>
            <button
                type="button"
                onClick={() => void copy()}
                className="rounded-md border border-zinc-800 px-2 py-0.5 text-xs text-zinc-400 hover:border-zinc-600 hover:text-zinc-200"
            >
                {isCopied ? "Copied" : "Copy"}
            </button>
        </span>
    );
}

function ScheduleForm({ schedule, onEdit, onRemove, onRunSchedule }: InspectorProps & { schedule: ScheduleData }) {
    const edit = (patch: Partial<ScheduleData>) => onEdit("schedules", {
        ...schedule,
        ...patch,
    });
    // null for a cron written outside the builder's repeats.
    const time = fromCron(schedule.cron);

    function editTime(patch: Partial<ScheduleTime>) {
        const next = {
            ...(time ?? DEFAULT_TIME),
            ...patch,
        };
        edit({ cron: toCron(next) });
    }

    return (
        <>
            <Heading title="Schedule" detail="Sends a task to the orchestrator on a timer." />
            <Field label="Name">
                <input className={inputClass} value={schedule.name} onChange={(event) => edit({ name: event.target.value })} />
            </Field>
            <Field label="Repeats">
                <select
                    className={inputClass}
                    value={time?.repeat ?? "custom"}
                    onChange={(event) => {
                        if (isRepeat(event.target.value)) {
                            editTime({ repeat: event.target.value });
                        }
                    }}
                >
                    {!time && <option value="custom" disabled>Custom</option>}
                    {Object.entries(REPEAT_LABELS).map(([repeat, label]) => (
                        <option key={repeat} value={repeat}>{label}</option>
                    ))}
                </select>
            </Field>
            {!time && <p className="text-xs text-zinc-500">This schedule was set as the cron <code>{schedule.cron}</code>. Pick how often it repeats to replace it.</p>}
            {time && (
                <div className="grid grid-cols-2 gap-3">
                    {time.repeat === "weekly" && (
                        <Field label="On">
                            <select className={inputClass} value={time.weekday} onChange={(event) => editTime({ weekday: Number(event.target.value) })}>
                                {WEEKDAYS.map((day, index) => (
                                    <option key={day} value={index}>{day}</option>
                                ))}
                            </select>
                        </Field>
                    )}
                    {time.repeat === "monthly" && (
                        <Field label="On the">
                            <select className={inputClass} value={time.monthDay} onChange={(event) => editTime({ monthDay: Number(event.target.value) })}>
                                {MONTH_DAYS.map((day) => (
                                    <option key={day} value={day}>{ordinal(day)}</option>
                                ))}
                            </select>
                        </Field>
                    )}
                    {time.repeat === "hourly" ? (
                        <Field label="Minutes past the hour">
                            <input
                                type="number"
                                min={0}
                                max={59}
                                className={inputClass}
                                value={time.minute}
                                onChange={(event) => {
                                    const minute = Number(event.target.value);
                                    if (event.target.value && minute >= 0 && minute <= 59) {
                                        editTime({ minute: Math.floor(minute) });
                                    }
                                }}
                            />
                        </Field>
                    ) : (
                        <Field label="At">
                            <input
                                type="time"
                                className={`${inputClass} [color-scheme:dark]`}
                                value={`${pad(time.hour)}:${pad(time.minute)}`}
                                onChange={(event) => {
                                    if (!event.target.value) {
                                        return;
                                    }
                                    const [hour, minute] = event.target.value.split(":").map(Number);
                                    editTime({
                                        hour,
                                        minute,
                                    });
                                }}
                            />
                        </Field>
                    )}
                </div>
            )}
            <Field label="Task">
                <textarea className={`${inputClass} min-h-28`} value={schedule.task} onChange={(event) => edit({ task: event.target.value })} />
            </Field>
            <Toggle label="Enabled" checked={schedule.enabled} onChange={(enabled) => edit({ enabled })} />
            <button
                type="button"
                disabled={!schedule.task.trim()}
                onClick={() => onRunSchedule(schedule)}
                className="self-start rounded-md bg-orange-400 px-3 py-1.5 text-xs font-medium text-orange-950 hover:bg-orange-300 disabled:opacity-40"
            >
                Run now
            </button>
            <p className="text-xs text-zinc-500">Run sends this task to the orchestrator so you can watch the factory. The schedule itself does not fire yet.</p>
            <DeleteButton label="Delete schedule" onClick={() => onRemove("schedules", schedule.id)} />
        </>
    );
}

function Heading({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
    return (
        <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-zinc-100">{title}</h2>
                <p className="text-xs text-zinc-500">{detail}</p>
            </div>
            {action}
        </div>
    );
}

function EditButton({ label, onClick }: { label: string; onClick: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="shrink-0 rounded-md border border-zinc-700 px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-500"
        >
            {label}
        </button>
    );
}

function ReadOnly({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-zinc-400">{label}</span>
            {children}
        </div>
    );
}

function NotSet() {
    return <span className="text-xs text-zinc-600">Not set.</span>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-zinc-400">{label}</span>
            {children}
        </label>
    );
}

// Library names are eve identifiers. The editor won't save an empty or duplicate one.
// Typing is turned into a valid eve name as you go. Connections pass toConnectionSlug.
function SlugField({
    label,
    value,
    taken,
    autoFocus,
    toName = toSlug,
    onChange,
}: {
    label: string;
    value: string;
    taken: string[];
    autoFocus?: boolean;
    toName?: (raw: string) => string;
    onChange: (name: string) => void;
}) {
    const isTaken = taken.includes(value);

    return (
        <Field label={label}>
            <input
                autoFocus={autoFocus}
                onFocus={autoFocus ? (event) => event.target.select() : undefined}
                className={`${inputClass} font-mono`}
                value={value}
                onChange={(event) => onChange(toName(event.target.value))}
            />
            {!value && <span className="text-xs text-amber-400">Start with a letter.</span>}
            {isTaken && <span className="text-xs text-amber-400">That name is already used.</span>}
        </Field>
    );
}

function UsedBy({ factory, itemId, onSelect }: { factory: FactoryData; itemId: string; onSelect: (selection: Selection) => void }) {
    const users = factory.agents.filter((agent) => agent.toolIds.includes(itemId) || agent.skillIds.includes(itemId) || agent.plugins.includes(itemId) || agent.connectionIds.includes(itemId));

    return (
        <Field label="Used by">
            <div className="flex flex-wrap gap-1">
                {users.length === 0 && <span className="text-xs text-zinc-600">Not attached to any agent.</span>}
                {users.map((agent) => (
                    <button
                        key={agent.id}
                        type="button"
                        onClick={() => onSelect({
                            collection: "agents",
                            id: agent.id,
                        })}
                        className="rounded-full border border-zinc-700 px-2 py-0.5 text-xs text-zinc-300 hover:border-zinc-500"
                    >
                        {agent.name || "Unnamed"}
                    </button>
                ))}
            </div>
        </Field>
    );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
    return (
        <label className="flex items-center gap-2 text-sm text-zinc-300">
            <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
            {label}
        </label>
    );
}

function DeleteButton({ label, onClick }: { label: string; onClick: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="mt-auto self-start rounded-md border border-red-900 px-3 py-1.5 text-xs text-red-400 hover:bg-red-950"
        >
            {label}
        </button>
    );
}
