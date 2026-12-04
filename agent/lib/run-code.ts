import { CLI_DEFAULT_TIMEOUT_SECONDS, CLI_MAX_SHOWN_IMAGES, CLI_MAX_TIMEOUT_SECONDS, CODE_PYTHON_PACKAGES, LONG_RESULTS_DIRECTORY } from "@foundry/factory";
import { defineTool } from "eve/tools";
import { z } from "zod";
import { fitCommandOutput } from "./long-results";
import { commandModelOutput, readImages } from "./plugin-tools";
import { PYTHON } from "../sandbox";

// Every agent's run_code tool. The model writes a script and it runs in the session's sandbox,
// which reaches only package mirrors (agent/sandbox.ts). Data comes in as files: attachments, and
// tool results too long to show the model.

const RUNNERS = {
    python: {
        program: PYTHON,
        extension: "py",
    },
    // .mjs, so top-level await works.
    javascript: {
        program: "node",
        extension: "mjs",
    },
};

const SCRIPTS_DIRECTORY = "/workspace/.code";

export const runCodeTool = defineTool({
    description: `Run a Python or JavaScript script in the sandbox, starting in /workspace. The sandbox reaches only package mirrors: the script can install programs with apt-get, Python packages with pip, and JavaScript packages with npm, but can't reach the rest of the internet. Python has ${CODE_PYTHON_PACKAGES.join(", ")}. JavaScript runs on Node.js as an ES module. Files people attach are under /workspace/.eve/attachments/, and tool results too long to show you are saved under ${LONG_RESULTS_DIRECTORY}/. Write outputs under /workspace/out/. Output past 2000 lines or 50KB is cut to its end, and the full output is saved to a file.`,
    inputSchema: z.object({
        language: z.enum(["python", "javascript"]),
        code: z.string().min(1).describe("The whole script. Print what you need to see, such as counts and a few sample rows."),
        show: z.array(z.string()).max(CLI_MAX_SHOWN_IMAGES).optional().describe("Images to look at after the script finishes, such as a chart it saved. PNG, JPEG, GIF, or WebP up to 3 MiB."),
        timeout: z.number().int().min(1).max(CLI_MAX_TIMEOUT_SECONDS).optional().describe(`Seconds to wait before stopping the script. Defaults to ${CLI_DEFAULT_TIMEOUT_SECONDS}.`),
    }),
    label: { start: ({ language }) => (language === "python" ? "Run Python" : "Run JavaScript") },
    async execute({ language, code, show = [], timeout = CLI_DEFAULT_TIMEOUT_SECONDS }, ctx) {
        const runner = RUNNERS[language];
        const sandbox = await ctx.getSandbox();
        const scriptName = ctx.callId.replace(/[^\w-]+/g, "_");
        const scriptPath = `${SCRIPTS_DIRECTORY}/${scriptName}.${runner.extension}`;
        await sandbox.run({ command: `mkdir -p ${SCRIPTS_DIRECTORY} /workspace/out` });
        await sandbox.writeTextFile({
            path: scriptPath,
            content: code,
        });
        let result;
        try {
            // Both parts are ours, never model input.
            result = await sandbox.run({
                command: `${runner.program} ${scriptPath}`,
                signal: AbortSignal.timeout(timeout * 1000),
            });
        } catch (error) {
            if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
                throw new Error(`The script didn't finish within ${timeout} seconds. Raise timeout, or split the work into steps that save to files.`);
            }
            throw error;
        }
        const shown = await readImages(sandbox, show);
        return {
            exitCode: result.exitCode,
            stdout: await fitCommandOutput(ctx, result.stdout, "stdout"),
            stderr: await fitCommandOutput(ctx, result.stderr, "stderr"),
            images: shown.images,
            notes: shown.notes,
        };
    },
    toModelOutput: commandModelOutput,
});
