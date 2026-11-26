import { LONG_RESULTS_DIRECTORY } from "@foundry/factory";
import { defineTool, toolOutput, type ToolContext, type ToolDefinition } from "eve/tools";

// Pi's rule for tool results: the model sees at most 2000 lines or 50KB. A longer result is cut,
// and the full result is saved in the sandbox, where the agent's code can read it.

export const MAX_RESULT_LINES = 2000;
export const MAX_RESULT_BYTES = 50 * 1024;

type SaveContext = Pick<ToolContext, "getSandbox" | "callId" | "toolName">;

export type CutText = {
    text: string;
    isCut: boolean;
    shownLines: number;
    totalLines: number;
    totalBytes: number;
};

// Keeps the start of data, and the end of command output, where errors land.
export function cutText(text: string, keep: "start" | "end"): CutText {
    const lines = text.split("\n");
    const totalBytes = Buffer.byteLength(text);
    if (lines.length <= MAX_RESULT_LINES && totalBytes <= MAX_RESULT_BYTES) {
        return {
            text,
            isCut: false,
            shownLines: lines.length,
            totalLines: lines.length,
            totalBytes,
        };
    }
    const ordered = keep === "start" ? lines : lines.slice().reverse();
    const kept: string[] = [];
    let keptBytes = 0;
    for (const line of ordered) {
        const lineBytes = Buffer.byteLength(line) + 1;
        if (kept.length === MAX_RESULT_LINES || keptBytes + lineBytes > MAX_RESULT_BYTES) {
            break;
        }
        kept.push(line);
        keptBytes += lineBytes;
    }
    // One line over the byte limit, like compact JSON: show part of it.
    if (kept.length === 0) {
        const bytes = Buffer.from(ordered[0]);
        const part = keep === "start" ? bytes.subarray(0, MAX_RESULT_BYTES) : bytes.subarray(-MAX_RESULT_BYTES);
        kept.push(part.toString());
    }
    const shown = keep === "start" ? kept : kept.slice().reverse();
    return {
        text: shown.join("\n"),
        isCut: true,
        shownLines: kept.length,
        totalLines: lines.length,
        totalBytes,
    };
}

export function cutNote(cut: CutText, keep: "start" | "end", savedPath: string | null) {
    const part = keep === "start" ? "first" : "last";
    const shown = `Showing the ${part} ${cut.shownLines} of ${cut.totalLines} lines (${formatBytes(cut.totalBytes)} in all).`;
    if (savedPath) {
        return `[${shown} The full result is in ${savedPath}. Use run_code to search or summarize it.]`;
    }
    return `[${shown} The full result couldn't be saved. Ask for less, such as a narrower search or fewer results, to see the rest.]`;
}

// Saves the full text for code to read. A failed save only costs the file, so the call still
// returns what fits.
export async function saveFullResult(ctx: SaveContext, text: string, extension: "json" | "txt", suffix = "") {
    const baseName = `${ctx.toolName}-${ctx.callId}${suffix}`;
    const fileName = baseName.replace(/[^\w.-]+/g, "_");
    const path = `${LONG_RESULTS_DIRECTORY}/${fileName}.${extension}`;
    try {
        const sandbox = await ctx.getSandbox();
        await sandbox.run({ command: `mkdir -p ${LONG_RESULTS_DIRECTORY}` });
        await sandbox.writeTextFile({
            path,
            content: text,
        });
        return path;
    } catch (error) {
        console.warn(`Couldn't save the full result of ${ctx.toolName}.`, error);
        return null;
    }
}

// A result as the model gets it: unchanged when it fits, otherwise its start as text, with the
// full result saved for the agent's code to read.
export async function fitResult(output: unknown, ctx: SaveContext) {
    const isText = typeof output === "string";
    const text = isText ? output : (JSON.stringify(output, null, 2) ?? "");
    const cut = cutText(text, "start");
    if (!cut.isCut) {
        return output;
    }
    const savedPath = await saveFullResult(ctx, text, isText ? "txt" : "json");
    const note = cutNote(cut, "start", savedPath);
    return `${cut.text}\n\n${note}`;
}

// Command output keeps its end. It's always saved: the command already ran in the sandbox.
export async function fitCommandOutput(ctx: SaveContext, text: string, stream: "stdout" | "stderr") {
    const cut = cutText(text, "end");
    if (!cut.isCut) {
        return text;
    }
    const savedPath = await saveFullResult(ctx, text, "txt", `-${stream}`);
    const note = cutNote(cut, "end", savedPath);
    return `${note}\n${cut.text}`;
}

// For tools with no output schema or toModelOutput of their own, such as service tools.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- takes any such tool
export function withLongResults<T extends ToolDefinition<any, any>>(tool: T) {
    const execute = tool.execute;
    if (!execute) {
        return tool;
    }
    return defineTool({
        ...tool,
        async execute(input: unknown, ctx: ToolContext) {
            const output = await execute(input, ctx);
            return fitResult(output, ctx);
        },
        toModelOutput(output: unknown) {
            return typeof output === "string" ? toolOutput.text(output) : toolOutput.json(output);
        },
    } as T);
}

function formatBytes(bytes: number) {
    if (bytes < 1024 * 1024) {
        return `${Math.ceil(bytes / 1024)} KB`;
    }
    const megabytes = bytes / (1024 * 1024);
    return `${megabytes.toFixed(1)} MB`;
}
