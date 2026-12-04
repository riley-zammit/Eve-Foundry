import type { WorkflowStepToolContext } from "eve/tools";
import { runDecision, type DecideOutput } from "./decide";
import type { DecideInput } from "./decide-spec";
import { createImages, createVideo } from "./media";
import type { GenerateImageInput, GenerateImageOutput, GenerateVideoInput, GenerateVideoOutput } from "./media-spec";

// Steps own the real call. A replay after the person answers reuses the step result,
// so the call does not run a second time. Errors stay inside the step:
// a thrown step retries, and a retried call would run twice.

type StepResult<T> = { ok: true; output: T } | { ok: false; message: string };

export async function runDecide(input: DecideInput, ctx: WorkflowStepToolContext): Promise<StepResult<DecideOutput>> {
    "use step";
    try {
        const model = await loadModel(ctx);
        const output = await runDecision(input, model, ctx.abortSignal);
        return { ok: true, output };
    } catch (error) {
        return { ok: false, message: errorText(error, "decide failed.") };
    }
}

export async function runGenerateImage(input: GenerateImageInput, ctx: WorkflowStepToolContext): Promise<StepResult<GenerateImageOutput>> {
    "use step";
    try {
        const model = await loadModel(ctx);
        const output = await createImages(input, model, ctx);
        return { ok: true, output };
    } catch (error) {
        return { ok: false, message: errorText(error, "generate_image failed.") };
    }
}

export async function runGenerateVideo(input: GenerateVideoInput, ctx: WorkflowStepToolContext): Promise<StepResult<GenerateVideoOutput>> {
    "use step";
    try {
        const model = await loadModel(ctx);
        const output = await createVideo(input, model, ctx);
        return { ok: true, output };
    } catch (error) {
        return { ok: false, message: errorText(error, "generate_video failed.") };
    }
}

// The workflow is shared by every tool made from a template, so the step looks up the model by
// the name the agent called.
async function loadModel(ctx: WorkflowStepToolContext) {
    const factoryId = ctx.session.auth.initiator?.attributes.factoryId;
    if (typeof factoryId !== "string") {
        throw new Error("This session has no factory.");
    }
    const { loadToolModel } = await import("@foundry/factory/db");
    return loadToolModel(factoryId, ctx.toolName);
}

function errorText(error: unknown, fallback: string) {
    return error instanceof Error && error.message ? error.message : fallback;
}
