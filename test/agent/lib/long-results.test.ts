import { describe, expect, it } from "vitest";
import { cutText, fitCommandOutput, fitResult, MAX_RESULT_BYTES, MAX_RESULT_LINES } from "../../../agent/lib/long-results";

// The sandbox is Vercel's, so these tests stand in for it with files in memory.
function fakeToolContext({ canWrite = true } = {}) {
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
            if (!canWrite) {
                throw new Error("The sandbox is unavailable.");
            }
            files.set(path, content);
        },
    };
    const ctx = {
        callId: "call_1",
        toolName: "hubspot__search_contacts",
        getSandbox: async () => sandbox,
    };
    return {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- stands in for eve's ToolContext
        ctx: ctx as any,
        files,
    };
}

function numberedLines(count: number) {
    const lines = Array.from({ length: count }, (_, index) => `line ${index + 1}`);
    return lines.join("\n");
}

describe("cutText", () => {
    it("leaves text within the limits alone", () => {
        const cut = cutText("one\ntwo", "start");

        expect(cut).toEqual({
            text: "one\ntwo",
            isCut: false,
            shownLines: 2,
            totalLines: 2,
            totalBytes: 7,
        });
    });

    it("keeps the first 2000 lines of data", () => {
        const cut = cutText(numberedLines(2500), "start");

        const shown = cut.text.split("\n");
        expect(cut.isCut).toBe(true);
        expect(shown).toHaveLength(MAX_RESULT_LINES);
        expect(shown[0]).toBe("line 1");
        expect(shown.at(-1)).toBe("line 2000");
        expect(cut.totalLines).toBe(2500);
    });

    it("keeps the last lines of command output", () => {
        const cut = cutText(numberedLines(2500), "end");

        const shown = cut.text.split("\n");
        expect(shown[0]).toBe("line 501");
        expect(shown.at(-1)).toBe("line 2500");
    });

    it("stops at 50KB before 2000 lines", () => {
        const longLine = "x".repeat(1000);
        const text = Array.from({ length: 100 }, () => longLine).join("\n");

        const cut = cutText(text, "start");

        expect(cut.isCut).toBe(true);
        expect(Buffer.byteLength(cut.text)).toBeLessThanOrEqual(MAX_RESULT_BYTES);
        expect(cut.shownLines).toBe(51);
    });

    it("shows part of a single line that's too long, like compact JSON", () => {
        const text = "y".repeat(MAX_RESULT_BYTES * 2);

        const cut = cutText(text, "start");

        expect(cut.isCut).toBe(true);
        expect(cut.text).toHaveLength(MAX_RESULT_BYTES);
    });
});

describe("fitResult", () => {
    it("returns a result that fits unchanged", async () => {
        const { ctx, files } = fakeToolContext();
        const output = {
            contacts: [{ name: "Ada" }],
        };

        const fitted = await fitResult(output, ctx);

        expect(fitted).toBe(output);
        expect(files.size).toBe(0);
    });

    it("cuts a long result and saves the whole of it for code to read", async () => {
        const { ctx, files } = fakeToolContext();
        const contacts = Array.from({ length: 1500 }, (_, index) => ({
            id: index,
            name: `Contact ${index}`,
        }));

        const fitted = await fitResult({ contacts }, ctx);

        const path = "/workspace/.results/hubspot__search_contacts-call_1.json";
        expect(fitted).toContain(`The full result is in ${path}. Use run_code`);
        const saved = JSON.parse(files.get(path) ?? "null");
        expect(saved.contacts).toHaveLength(1500);
    });

    it("still returns what fits when the full result can't be saved", async () => {
        const { ctx, files } = fakeToolContext({ canWrite: false });

        const fitted = await fitResult(numberedLines(3000), ctx);

        expect(fitted).toContain("line 2000\n\n[Showing the first 2000 of 3000 lines");
        expect(fitted).toContain("Ask for less");
        expect(files.size).toBe(0);
    });
});

describe("fitCommandOutput", () => {
    it("keeps the end of long output and saves all of it", async () => {
        const { ctx, files } = fakeToolContext();

        const fitted = await fitCommandOutput(ctx, numberedLines(2500), "stdout");

        expect(fitted.startsWith("[Showing the last 2000 of 2500 lines")).toBe(true);
        expect(fitted.endsWith("line 2500")).toBe(true);
        const saved = files.get("/workspace/.results/hubspot__search_contacts-call_1-stdout.txt");
        expect(saved?.split("\n")).toHaveLength(2500);
    });
});
