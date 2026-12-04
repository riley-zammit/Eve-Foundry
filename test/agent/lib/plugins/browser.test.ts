import { PLUGINS } from "@foundry/factory";
import { get_url as getUrl, read } from "@eve/agent-browser/tools";
import { describe, expect, it } from "vitest";
import { browserToolEntries, inBrowserSandbox } from "../../../../agent/lib/plugins/browser";
import { withLongResults } from "../../../../agent/lib/long-results";

// Both sandboxes are Vercel's, so these tests stand in for them. The browser sandbox answers the
// agent-browser CLI the way the real one does: a version probe, then one JSON line per tool call.
function fakeBrowserSandbox(data: unknown) {
    const commands: string[] = [];
    const sandbox = {
        async run({ command }: { command: string }) {
            commands.push(command);
            if (command.includes("--version")) {
                return {
                    exitCode: 0,
                    stdout: "agent-browser 0.44.0\n",
                    stderr: "",
                };
            }
            const result = {
                structuredContent: {
                    response: { data },
                },
            };
            return {
                exitCode: 0,
                stdout: `${JSON.stringify(result)}\n`,
                stderr: "",
            };
        },
        async readBinaryFile() {
            return null;
        },
    };
    return {
        sandbox,
        commands,
    };
}

// The session's own sandbox, which has no network access. Long results are saved here.
function fakeToolContext() {
    const files = new Map<string, string>();
    const sandbox = {
        async run() {
            return {
                exitCode: 0,
                stdout: "",
                stderr: "",
            };
        },
        async writeTextFile({ path, content }: { path: string; content: string }) {
            files.set(path, content);
        },
    };
    const ctx = {
        session: { id: "session_1" },
        callId: "call_1",
        toolName: "browser_read",
        abortSignal: new AbortController().signal,
        getSandbox: async () => sandbox,
    };
    return {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- stands in for eve's ToolContext
        ctx: ctx as any,
        files,
    };
}

describe("browserToolEntries", () => {
    it("finds every tool the browser plugin lists in eve's agent-browser", async () => {
        const { tools } = PLUGINS.browser;

        const entries = await browserToolEntries(tools);

        const names = entries.map(([name]) => name);
        expect(names).toEqual(tools.map((tool) => tool.name));
        expect(names).not.toContain("browser_eval");
    });
});

describe("inBrowserSandbox", () => {
    it("runs eve's browser tools in the session's browser sandbox", async () => {
        const browser = fakeBrowserSandbox({ url: "https://example.com/" });
        const openedFor: string[] = [];
        const tool = inBrowserSandbox(getUrl, async (sessionId) => {
            openedFor.push(sessionId);
            return browser.sandbox;
        });
        const { ctx } = fakeToolContext();

        const output = await tool.execute?.({}, ctx);

        expect(output).toEqual({ url: "https://example.com/" });
        expect(openedFor).toEqual(["session_1"]);
        expect(browser.commands).toHaveLength(2);
        expect(browser.commands[1]).toContain("mcp call");
    });

    it("saves a long page in the session's own sandbox, not the browser's", async () => {
        // Past the 50KB cap. Its lines are one JSON string, so the byte cap is what cuts it.
        const page = Array.from({ length: 8000 }, (_, index) => `line ${index + 1}`).join("\n");
        const browser = fakeBrowserSandbox({ content: page });
        const tool = withLongResults(inBrowserSandbox(read, async () => browser.sandbox));
        const { ctx, files } = fakeToolContext();

        const output = await tool.execute?.({ url: "https://example.com/" }, ctx);

        expect(output).toContain("The full result is in /workspace/.results/browser_read-call_1.json.");
        expect([...files.keys()]).toEqual(["/workspace/.results/browser_read-call_1.json"]);
        const browserWrites = browser.commands.filter((command) => command.includes(".results"));
        expect(browserWrites).toEqual([]);
    });
});
