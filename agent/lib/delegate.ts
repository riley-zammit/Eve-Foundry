import { DEFAULT_MODEL, PREBUILT_TOOLS } from "@foundry/factory";
import { defineWorkflowTool, type WorkflowStepToolContext } from "eve/tools";
import { FatalError } from "eve/workflow";
import { z } from "zod";
import { acceptResult } from "./reviewed-tools";

// The delegate template: eve's copy of the root agent, on the library tool's model. eve's own
// `agent` tool only works as a static tool, so it would reach every factory; a workflow tool can
// be offered per factory. Each call runs as a task, so the orchestrator can start several copies
// and keep working. Copies share its sandbox.
//
// One workflow serves every tool made from the template, so it reads the tool's model and gate
// by the name the agent called. It reviews its own result, since there's no second version.

export const delegateTool = defineWorkflowTool({
    description: PREBUILT_TOOLS.delegate.description,
    // Only the root session can open a copy, so copies and subagents never get it.
    availableInSubagents: false,
    inputSchema: z.object({
        message: z.string().min(1).describe("Everything the copy needs for the task, and what to reply with."),
    }),
    label: { start: () => "Hand off a task" },
    async task({ message }, ctx) {
        "use workflow";
        const settings = await loadSettings(ctx);
        const copy = ctx.agent("agent", { model: settings.model });
        const response = await copy.send(message, { signal: ctx.abortSignal });
        const result = await response.result();
        if (result.status !== "completed") {
            throw new FatalError(result.error?.message ?? "The copy stopped before it finished.");
        }
        const reply = result.reply ?? "The copy finished without a reply.";
        if (settings.reviewResult) {
            return acceptResult(ctx, reply);
        }
        return reply;
    },
});

async function loadSettings(ctx: WorkflowStepToolContext) {
    "use step";
    const factoryId = ctx.session.auth.initiator?.attributes.factoryId;
    if (typeof factoryId !== "string") {
        throw new FatalError("This session has no factory.");
    }
    const { loadToolSettings } = await import("@foundry/factory/db");
    const { model, gate } = await loadToolSettings(factoryId, ctx.toolName);
    return {
        model: model ?? DEFAULT_MODEL,
        reviewResult: gate.result === "always",
    };
}
