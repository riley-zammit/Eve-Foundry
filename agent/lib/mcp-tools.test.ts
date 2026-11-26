import { describe, expect, it } from "vitest";
import { mcpToolOutput } from "./mcp-tools";

describe("mcpToolOutput", () => {
    it("prefers structured content", () => {
        const output = mcpToolOutput({
            content: [{ type: "text", text: "3 contacts" }],
            structuredContent: { count: 3 },
            isError: false,
        });

        expect(output).toEqual({
            value: { count: 3 },
            images: [],
        });
    });

    it("parses text that is JSON", () => {
        const output = mcpToolOutput({
            content: [{ type: "text", text: " [{\"name\": \"Ada\"}] " }],
            structuredContent: null,
            isError: false,
        });

        expect(output.value).toEqual([{ name: "Ada" }]);
    });

    it("joins plain text blocks and embedded resources", () => {
        const output = mcpToolOutput({
            content: [
                { type: "text", text: "First" },
                {
                    type: "resource",
                    resource: {
                        uri: "file:///notes.md",
                        text: "Second",
                    },
                },
                {
                    type: "resource_link",
                    uri: "https://example.com/report",
                },
            ],
            structuredContent: null,
            isError: false,
        });

        expect(output.value).toBe("First\nSecond\nLink: https://example.com/report");
    });

    it("hands images to the model as files", () => {
        const output = mcpToolOutput({
            content: [
                { type: "text", text: "Chart" },
                {
                    type: "image",
                    data: "aGVsbG8=",
                    mimeType: "image/png",
                },
            ],
            structuredContent: null,
            isError: false,
        });

        expect(output.images).toEqual([
            {
                mediaType: "image/png",
                base64: "aGVsbG8=",
            },
        ]);
    });

    it("fails the call with the server's error text", () => {
        const failing = {
            content: [{ type: "text", text: "Rate limited" }],
            structuredContent: null,
            isError: true,
        };

        expect(() => mcpToolOutput(failing)).toThrow("Rate limited");
    });
});
