import { describe, expect, it } from "vitest";
import { PYTHON } from "../../../agent/sandbox";
import { runCodeTool } from "../../../agent/lib/run-code";

type WrittenFile = {
    path: string;
    content: string;
};

// The session's sandbox is Vercel's, so this one records what the tool writes and runs, and
// answers every command with an empty success.
function fakeToolContext() {
    const commands: string[] = [];
    const files: WrittenFile[] = [];
    const sandbox = {
        async run({ command }: { command: string }) {
            commands.push(command);
            return {
                exitCode: 0,
                stdout: "",
                stderr: "",
            };
        },
        async writeTextFile(file: WrittenFile) {
            files.push(file);
        },
        async readBinaryFile() {
            return null;
        },
    };
    const ctx = {
        session: { id: "session_1" },
        callId: "call_1",
        toolName: "run_code",
        abortSignal: new AbortController().signal,
        getSandbox: async () => sandbox,
    };
    return {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- stands in for eve's ToolContext
        ctx: ctx as any,
        commands,
        files,
    };
}

describe("runCodeTool", () => {
    it.each([
        {
            language: "python" as const,
            code: "print('hello')",
            scriptPath: "/workspace/.code/call_1.py",
            command: `${PYTHON} /workspace/.code/call_1.py`,
        },
        {
            language: "javascript" as const,
            code: "console.log('hello')",
            scriptPath: "/workspace/.code/call_1.mjs",
            command: "node /workspace/.code/call_1.mjs",
        },
    ])("saves $language code as a script and runs it", async ({ language, code, scriptPath, command }) => {
        const { ctx, commands, files } = fakeToolContext();

        await runCodeTool.execute?.({ language, code }, ctx);

        expect(files).toEqual([
            {
                path: scriptPath,
                content: code,
            },
        ]);
        expect(commands.at(-1)).toBe(command);
    });
});
