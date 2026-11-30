import type { MockModelRequest, MockModelResponse } from "eve/evals";

// The mock model's replies under FOUNDRY_E2E. By default it names the tools it was given, so a
// UI test can check what a factory hands its agent. `call <toolName> <json>` calls that tool
// with the JSON as input, then reports what it returned. `say <text>` replies with the text as
// written, so a UI test can check how a reply renders.
const CALL_PATTERN = /^call (\S+) (.+)$/s;
const SAY_PATTERN = /^say (.+)$/s;

// The AI Gateway catalog doesn't list the mock, so a dynamic selection names its context window.
// The same size eve gives a static mockModel.
export const E2E_CONTEXT_WINDOW_TOKENS = 1_000_000;

export function e2eReply({ lastUserMessage, tools, toolResults }: MockModelRequest): MockModelResponse | string {
    const say = lastUserMessage?.match(SAY_PATTERN);
    if (say) {
        const [, text] = say;
        return text;
    }
    const call = lastUserMessage?.match(CALL_PATTERN);
    if (call && toolResults.length === 0) {
        const [, name, json] = call;
        const input: unknown = JSON.parse(json);
        return { toolCalls: [{ name, input }] };
    }
    if (call) {
        return `Result: ${JSON.stringify(toolResults[0].output)}`;
    }
    const names = tools.map((tool) => tool.name).sort();
    return `Tools: ${names.join(", ")}`;
}
