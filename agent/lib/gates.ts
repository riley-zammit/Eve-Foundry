import type { ToolGate } from "@foundry/factory";
import { always, auto, never, once, type ApprovalContext, type ApprovalPolicy, type ApprovalStatus } from "eve/tools/approval";

// `once()` remembers the answer for the tool's final name, and only when its own
// function asked. One function per tool keeps that memory across turns.
const onceByTool = new Map<string, ApprovalPolicy>();
const askAlways = always();
const askAuto = auto();
const askNever = never();

type GateContext = {
    session: ApprovalContext["session"];
    toolName: string;
};

export function runPolicy<T = unknown>({ run, criterion }: ToolGate, toolName: string): ApprovalPolicy<T> {
    if (run === "always") {
        return askAlways as ApprovalPolicy<T>;
    }
    if (run === "auto") {
        const policy = criterion ? checkCriterion(criterion) : askAuto;
        return policy as ApprovalPolicy<T>;
    }
    if (run === "once") {
        const cached = onceByTool.get(toolName) ?? once();
        onceByTool.set(toolName, cached);
        return cached as ApprovalPolicy<T>;
    }
    return askNever as ApprovalPolicy<T>;
}

// The factory's requirement replaces eve's risk review. A call that clearly meets it runs;
// anything else asks a person, as eve's auto() does.
function checkCriterion(criterion: string) {
    return auto({
        instructions: `Check whether the exact tool action meets this requirement: ${criterion}`,
        criteria: {
            clear: "The action meets the requirement.",
            caution: "The action breaks the requirement, or it's unclear whether it meets it.",
        },
    });
}

// For the reviewed workflow tools. It reads the current row when the call starts instead
// of closing over the turn that offered the tool.
export async function reviewedRunApproval(ctx: GateContext, toolKey: string): Promise<ApprovalStatus> {
    try {
        const gate = await readGate(ctx, toolKey);
        return runPolicy(gate, ctx.toolName)(ctx as ApprovalContext);
    } catch {
        return "user-approval";
    }
}

async function readGate(ctx: GateContext, toolKey: string): Promise<ToolGate> {
    const factoryId = ctx.session.auth.initiator?.attributes.factoryId;
    if (typeof factoryId !== "string") {
        throw new Error("This session has no factory.");
    }
    const { loadToolGate } = await import("@foundry/factory/db");
    return loadToolGate(factoryId, toolKey);
}
