import { PREBUILT_TOOLS } from "@foundry/factory";
import { defineWorkflowTool, type WorkflowToolContext } from "eve/tools";
import { FatalError } from "eve/workflow";
import { decideInputSchema } from "./decide-spec";
import { generateImageInputSchema, generateVideoInputSchema, imageModelOutput, videoModelOutput } from "./media-spec";
import { runDecide, runGenerateImage, runGenerateVideo } from "./reviewed-steps";

// Result review asks after the tool has already run. The consts stay at the top level:
// a workflow tool built inside `defineDynamic` does not compile. factory.ts spreads each one
// with the library tool's description and the before-it-runs policy, so this module never imports
// the database.

export const reviewedDecide = defineWorkflowTool({
    description: PREBUILT_TOOLS.decide.description,
    inputSchema: decideInputSchema,
    async execute(input, ctx) {
        "use workflow";
        const ran = await runDecide(input, ctx);
        if (!ran.ok) {
            throw new FatalError(ran.message);
        }
        return acceptResult(ctx, ran.output);
    },
});

export const reviewedGenerateImage = defineWorkflowTool({
    description: PREBUILT_TOOLS.generate_image.description,
    inputSchema: generateImageInputSchema,
    async execute(input, ctx) {
        "use workflow";
        const ran = await runGenerateImage(input, ctx);
        if (!ran.ok) {
            throw new FatalError(ran.message);
        }
        return acceptResult(ctx, ran.output);
    },
    toModelOutput: imageModelOutput,
});

export const reviewedGenerateVideo = defineWorkflowTool({
    description: PREBUILT_TOOLS.generate_video.description,
    inputSchema: generateVideoInputSchema,
    async execute(input, ctx) {
        "use workflow";
        const ran = await runGenerateVideo(input, ctx);
        if (!ran.ok) {
            throw new FatalError(ran.message);
        }
        return acceptResult(ctx, ran.output);
    },
    toModelOutput: videoModelOutput,
});

// Runs in the workflow body. With no one to ask, the result goes through. `toolName` is the
// name the agent called, so each library tool asks under its own name.
async function acceptResult<T>(ctx: WorkflowToolContext, output: T) {
    const answer = await ctx.ask({
        prompt: `${ctx.toolName} has already run. Accept this result before the agent continues?`,
        display: "confirmation",
        allowFreeform: true,
        options: [
            { id: "approve", label: "Approve", style: "primary" },
            { id: "deny", label: "Deny", style: "danger" },
        ],
    });
    if (answer.status === "unavailable") {
        return output;
    }
    if (answer.status === "answered" && answer.optionId === "approve") {
        return output;
    }
    const note = answer.status === "answered" && answer.text ? ` ${answer.text}` : "";
    throw new FatalError(`A person rejected this result.${note}`);
}
