import { PLUGINS, type Plugin, type PluginCli, type PluginId } from "@foundry/factory";
import { loadPluginEnv } from "@foundry/factory/secrets";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cliTool } from "../../../../agent/lib/plugins/cli";

// Plugin secrets live encrypted in the database, and the secrets package tests that layer itself.
// Here the loader stands in, so these tests cover only what cliTool does with the values.
vi.mock("@foundry/factory/secrets", () => ({ loadPluginEnv: vi.fn() }));

const SECRET = "tok-secret-123";
const FACTORY_ID = "factory_1";

const himalayaCli: PluginCli = {
    name: "himalaya",
    description: "Read and send email with himalaya.",
    programs: ["himalaya"],
    aptPackages: [],
};

// No catalog plugin needs env vars yet, so the tests add one for the length of each test.
const EMAIL_PLUGIN_ID = "email_test" as PluginId;
const emailPlugin: Plugin = {
    title: "Email",
    description: "Email over IMAP",
    clis: [himalayaCli],
    tools: [],
    skills: [],
    env: [
        {
            name: "API_TOKEN",
            description: "The mail server token",
        },
        {
            name: "ACCOUNT_EMAIL",
            description: "The mailbox address",
        },
    ],
};
const loadedEnv = {
    API_TOKEN: SECRET,
    ACCOUNT_EMAIL: "me@example.com",
};

type RunCall = {
    command: string;
    env?: Record<string, string>;
};

type CommandResult = {
    exitCode: number;
    stdout: string;
    stderr: string;
};

// The session's sandbox is Vercel's, so this one records each command and answers the CLI
// command with a canned result. `command -v` always succeeds.
function fakeToolContext(answer: () => Promise<CommandResult>) {
    const runs: RunCall[] = [];
    let sandboxRequests = 0;
    const sandbox = {
        async run({ command, env }: RunCall) {
            runs.push({
                command,
                env,
            });
            if (command.startsWith("command -v")) {
                return {
                    exitCode: 0,
                    stdout: "/usr/bin/himalaya\n",
                    stderr: "",
                };
            }
            return answer();
        },
        async readBinaryFile() {
            return null;
        },
        async writeTextFile() {},
    };
    const ctx = {
        session: { id: "session_1" },
        callId: "call_1",
        toolName: "himalaya",
        abortSignal: new AbortController().signal,
        getSandbox: async () => {
            sandboxRequests += 1;
            return sandbox;
        },
    };
    return {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- stands in for eve's ToolContext
        ctx: ctx as any,
        runs,
        sandboxRequests: () => sandboxRequests,
    };
}

function succeeds(stdout = "", stderr = "") {
    return async () => ({
        exitCode: 0,
        stdout,
        stderr,
    });
}

describe("cliTool", () => {
    beforeEach(() => {
        PLUGINS[EMAIL_PLUGIN_ID] = emailPlugin;
        vi.mocked(loadPluginEnv).mockResolvedValue(loadedEnv);
    });

    afterEach(() => {
        delete PLUGINS[EMAIL_PLUGIN_ID];
        vi.mocked(loadPluginEnv).mockReset();
    });

    it("refuses a program the CLI doesn't list, before touching the sandbox", async () => {
        const tool = cliTool(himalayaCli, EMAIL_PLUGIN_ID, FACTORY_ID);
        const { ctx, runs, sandboxRequests } = fakeToolContext(succeeds());

        const run = tool.execute?.({ command: ["bash", "-c", "x"] }, ctx);

        await expect(run).rejects.toThrow("himalaya can only run himalaya.");
        expect(runs).toEqual([]);
        expect(sandboxRequests()).toBe(0);
    });

    it("single-quotes every argument, so shell syntax in one stays literal", async () => {
        const tool = cliTool(himalayaCli, EMAIL_PLUGIN_ID, FACTORY_ID);
        const { ctx, runs } = fakeToolContext(succeeds());

        await tool.execute?.({ command: ["himalaya", "read", "'; rm -rf /", "$(whoami)", "a b"] }, ctx);

        expect(runs[1].command).toBe(`'himalaya' 'read' ''\\''; rm -rf /' '$(whoami)' 'a b'`);
    });

    it("passes the plugin's env to the command only, not the install check", async () => {
        const tool = cliTool(himalayaCli, EMAIL_PLUGIN_ID, FACTORY_ID);
        const { ctx, runs } = fakeToolContext(succeeds());

        await tool.execute?.({ command: ["himalaya", "envelope", "list"] }, ctx);

        expect(runs).toHaveLength(2);
        expect(runs[0]).toEqual({
            command: "command -v himalaya && mkdir -p out",
            env: undefined,
        });
        expect(runs[1].env).toEqual(loadedEnv);
        expect(loadPluginEnv).toHaveBeenCalledWith(FACTORY_ID, EMAIL_PLUGIN_ID, ["API_TOKEN", "ACCOUNT_EMAIL"]);
    });

    it("scrubs the plugin's secret values from stdout and stderr", async () => {
        const tool = cliTool(himalayaCli, EMAIL_PLUGIN_ID, FACTORY_ID);
        const stdout = `token: ${SECRET}\nagain: ${SECRET}\n`;
        const stderr = `warning: ${SECRET} expires soon\n`;
        const { ctx } = fakeToolContext(succeeds(stdout, stderr));

        const output = await tool.execute?.({ command: ["himalaya", "account", "list"] }, ctx);

        expect(JSON.stringify(output)).not.toContain(SECRET);
        expect(output).toMatchObject({
            exitCode: 0,
            stdout: "token: [redacted]\nagain: [redacted]\n",
            stderr: "warning: [redacted] expires soon\n",
        });
    });

    it("fails on a missing env var before opening the sandbox", async () => {
        vi.mocked(loadPluginEnv).mockResolvedValue({ API_TOKEN: SECRET });
        const tool = cliTool(himalayaCli, EMAIL_PLUGIN_ID, FACTORY_ID);
        const { ctx, runs, sandboxRequests } = fakeToolContext(succeeds());

        const run = tool.execute?.({ command: ["himalaya", "envelope", "list"] }, ctx);

        await expect(run).rejects.toThrow("ACCOUNT_EMAIL isn't set. Someone needs to add it under Environment in the Email plugin.");
        expect(runs).toEqual([]);
        expect(sandboxRequests()).toBe(0);
    });

    it("names the program and the timeout when the command runs too long", async () => {
        const tool = cliTool(himalayaCli, EMAIL_PLUGIN_ID, FACTORY_ID);
        const { ctx } = fakeToolContext(async () => {
            const error = new Error("The operation timed out.");
            error.name = "TimeoutError";
            throw error;
        });

        const run = tool.execute?.({ command: ["himalaya", "envelope", "list"], timeout: 5 }, ctx);

        await expect(run).rejects.toThrow("himalaya didn't finish within 5 seconds. Raise timeout, or split the work.");
    });
});
