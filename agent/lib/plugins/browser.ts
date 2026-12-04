import { createHash } from "node:crypto";
import { BROWSER_TOOL_PREFIX, type PluginTool } from "@foundry/factory";
import type { Sandbox } from "@vercel/sandbox";
import type { SandboxSession } from "eve/sandbox";
import { defineTool, toolOutput, toolOutputPart, type ToolContext, type ToolDefinition } from "eve/tools";
import { withLongResults } from "../long-results";

// The browser plugin's tools are eve's agent-browser tools, renamed `browser_<tool>`. They don't run
// in the session's sandbox, which reaches only package mirrors (agent/sandbox.ts). Each session gets a
// second Vercel Sandbox, with internet access, that only holds the browser. Nothing crosses from
// the session's sandbox into it, so websites only see what the model types into these tools.

// The browser shuts down after this long without a call. Once it stops, the next call starts a
// fresh one, and open pages are gone.
const BROWSER_IDLE_MS = 15 * 60 * 1000;
// Skips the keep-up request when the browser was just started or kept up.
const KEEP_UP_SLACK_MS = 60 * 1000;
const TEMPLATE_BUILD_TIMEOUT_MS = 15 * 60 * 1000;

// What eve's browser tools use of a sandbox.
type BrowserSandbox = Pick<SandboxSession, "run" | "readBinaryFile">;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each tool has its own input and output
type AnyTool = ToolDefinition<any, any>;

// Imported only when an agent has the plugin, so other turns don't load the package.
export async function browserToolEntries(tools: PluginTool[]) {
    if (tools.length === 0) {
        return [];
    }
    const definitions: Record<string, AnyTool> = await import("@eve/agent-browser/tools");
    return tools.map(({ name }) => {
        const eveName = name.slice(BROWSER_TOOL_PREFIX.length);
        const definition = definitions[eveName];
        if (!definition) {
            throw new Error(`eve's agent-browser has no tool named ${eveName}.`);
        }
        const inBrowser = inBrowserSandbox(definition);
        // A screenshot is small, and the model needs to see it as an image.
        if (eveName === "screenshot") {
            return [name, withVisibleScreenshot(inBrowser)] as const;
        }
        // Long results are saved in the session's own sandbox, where run_code can read them.
        return [name, withLongResults(inBrowser)] as const;
    });
}

// eve's browser tools reach their sandbox through ctx.getSandbox(), and read nothing else from the
// context but the abort signal. This hands them the browser sandbox instead of the session's own.
export function inBrowserSandbox(tool: AnyTool, open = openBrowserSandbox) {
    const execute = tool.execute;
    if (!execute) {
        return tool;
    }
    return defineTool({
        ...tool,
        async execute(input: unknown, ctx: ToolContext) {
            const sandbox = await open(ctx.session.id, ctx.abortSignal);
            const browserCtx = {
                abortSignal: ctx.abortSignal,
                getSandbox: async () => sandbox,
            };
            return execute(input, browserCtx as unknown as ToolContext);
        },
    });
}

// The session's browser sandbox, started from the template the first time and again after it
// stops. Each session gets its own, so helpers browse in parallel without sharing a page.
async function openBrowserSandbox(sessionId: string, signal: AbortSignal) {
    const { Sandbox } = await import("@vercel/sandbox");
    const snapshotId = await templateSnapshotId();
    const sessionHash = createHash("sha256").update(sessionId).digest("hex");
    const sandbox = await Sandbox.getOrCreate({
        name: `foundry-browser-${sessionHash.slice(0, 32)}`,
        resume: true,
        source: {
            type: "snapshot",
            snapshotId,
        },
        networkPolicy: "allow-all",
        timeout: BROWSER_IDLE_MS,
        signal,
    });
    await keepUp(sandbox);
    return browserSession(sandbox);
}

// Pushes the shutdown back to BROWSER_IDLE_MS from now. Plans cap how long a sandbox may run, so a
// failed push only means a fresh browser sooner.
async function keepUp(sandbox: Sandbox) {
    const expiresAt = sandbox.expiresAt?.getTime() ?? Infinity;
    const remaining = expiresAt - Date.now();
    if (remaining >= BROWSER_IDLE_MS - KEEP_UP_SLACK_MS) {
        return;
    }
    try {
        await sandbox.extendTimeout(BROWSER_IDLE_MS - remaining);
    } catch (error) {
        console.warn("Couldn't keep the browser sandbox up.", error);
    }
}

function browserSession(sandbox: Sandbox): BrowserSandbox {
    return {
        async run({ command, signal }) {
            const finished = await sandbox.runCommand({
                cmd: "bash",
                args: ["-lc", command],
                signal,
            });
            return {
                exitCode: finished.exitCode,
                stdout: await finished.stdout(),
                stderr: await finished.stderr(),
            };
        },
        async readBinaryFile({ path, signal }) {
            return sandbox.readFileToBuffer({ path }, { signal });
        },
    };
}

// --- The template ---
// Browser sandboxes start from a snapshot with agent-browser and Chromium installed. As in eve's own
// templates, a stopped sandbox named for the template records the snapshot as its source. The name
// carries the agent-browser version, so an upgrade builds a new one. The first browser call after
// that waits a minute or two for the build.

let templateSnapshot: Promise<string> | null = null;

// Looked up once per server instance. A failed lookup or build is tried again on the next call.
function templateSnapshotId() {
    templateSnapshot ??= findOrBuildTemplate().catch((error) => {
        templateSnapshot = null;
        throw error;
    });
    return templateSnapshot;
}

async function findOrBuildTemplate() {
    const { Sandbox } = await import("@vercel/sandbox");
    const { DEFAULT_AGENT_BROWSER_INSTALL_SPEC } = await import("@eve/agent-browser/sandbox");
    const templateName = `foundry-${DEFAULT_AGENT_BROWSER_INSTALL_SPEC.replace(/\W+/g, "-")}`;
    const pointer = await findSandbox(templateName);
    const recordedId = pointer?.sourceSnapshotId;
    if (recordedId && (await isSnapshotReady(recordedId))) {
        return recordedId;
    }
    const snapshotId = await buildTemplate();
    await pointer?.delete();
    try {
        const recorded = await Sandbox.create({
            name: templateName,
            source: {
                type: "snapshot",
                snapshotId,
            },
        });
        await recorded.stop();
    } catch (error) {
        // Another call built and recorded one at the same time. Either snapshot works.
        if (!hasStatus(error, 409)) {
            throw error;
        }
    }
    return snapshotId;
}

async function buildTemplate() {
    const { Sandbox } = await import("@vercel/sandbox");
    const { installAgentBrowser } = await import("@eve/agent-browser/sandbox");
    const builder = await Sandbox.create({ timeout: TEMPLATE_BUILD_TIMEOUT_MS });
    try {
        await installAgentBrowser(browserSession(builder));
        // Never expires: the template is rebuilt only when agent-browser changes.
        const snapshot = await builder.snapshot({ expiration: 0 });
        return snapshot.snapshotId;
    } finally {
        await builder.delete().catch((error) => console.warn(`Couldn't delete ${builder.name}.`, error));
    }
}

// Null when there's no sandbox with that name.
async function findSandbox(name: string) {
    const { Sandbox } = await import("@vercel/sandbox");
    try {
        return await Sandbox.get({ name });
    } catch (error) {
        if (hasStatus(error, 404)) {
            return null;
        }
        throw error;
    }
}

// False for a snapshot that's gone or never finished.
async function isSnapshotReady(snapshotId: string) {
    const { Snapshot } = await import("@vercel/sandbox");
    try {
        const snapshot = await Snapshot.get({ snapshotId });
        return snapshot.status === "created";
    } catch (error) {
        if (hasStatus(error, 404) || hasStatus(error, 410)) {
            return false;
        }
        throw error;
    }
}

// The Sandbox SDK's API errors carry the HTTP response.
function hasStatus(error: unknown, status: number) {
    return error instanceof Error && "response" in error && error.response instanceof Response && error.response.status === status;
}

// eve attaches each screenshot as a data URL for the chat to show and tells the model the person
// saw it. Foundry's chat shows no images yet, so the model gets the image instead.
function withVisibleScreenshot(screenshot: AnyTool) {
    return defineTool({
        ...screenshot,
        toModelOutput(output: { imageDataUrl?: string }) {
            const { imageDataUrl, ...details } = output;
            const dataUrl = imageDataUrl ? /^data:([^;,]+);base64,(.+)$/.exec(imageDataUrl) : null;
            if (!dataUrl) {
                return toolOutput.json(details);
            }
            const [, mediaType, base64] = dataUrl;
            return toolOutput.content([
                toolOutputPart.text(JSON.stringify(details)),
                toolOutputPart.file(base64, { mediaType }),
            ]);
        },
    });
}
