import { describe, expect, it } from "vitest";
import { parseReferences, REFERENCES_NOTE, referencesNoteFor, referenceText } from "../src/references";

// The `@kind:name` syntax that instructions and skills use to name library items, and the note
// that explains it to an agent.

describe("parseReferences", () => {
    it("reads each kind once, in order, and skips email addresses", () => {
        const text = "Use @tool:classify, then @skill:triage. Ask ada@tool:classify. Again: @tool:classify";
        expect(parseReferences(text)).toEqual([
            { kind: "tool", name: "classify" },
            { kind: "skill", name: "triage" },
        ]);
    });

    it("ignores kinds it doesn't know", () => {
        expect(parseReferences("@agent:helper and @e12")).toEqual([]);
    });

    it("reads back what referenceText writes", () => {
        const references = [
            { kind: "skill", name: "triage" },
            { kind: "plugin", name: "web_search" },
            { kind: "tool", name: "generate-image" },
            { kind: "connection", name: "linear" },
        ] as const;
        const texts = references.map(referenceText);

        expect(parseReferences(texts.join(" "))).toEqual(references);
    });

    it("still counts a reference in backticks or bold", () => {
        expect(parseReferences("Call `@tool:x`, then load **@skill:y**.")).toEqual([
            { kind: "tool", name: "x" },
            { kind: "skill", name: "y" },
        ]);
    });

    it("leaves trailing punctuation out of the name", () => {
        expect(parseReferences("Sort with @tool:classify.")).toEqual([{ kind: "tool", name: "classify" }]);
    });

    it("doesn't count an uppercase kind", () => {
        expect(parseReferences("Use @Tool:x")).toEqual([]);
    });
});

describe("referencesNoteFor", () => {
    it("is empty when neither the instructions nor any skill holds a reference", () => {
        expect(referencesNoteFor(["Be brief.", "Triage tickets.", ""])).toBe("");
    });

    it("explains the syntax when only one skill holds a reference", () => {
        expect(referencesNoteFor(["Be brief.", "Triage tickets.", "Sort with @tool:classify."])).toBe(REFERENCES_NOTE);
    });
});
