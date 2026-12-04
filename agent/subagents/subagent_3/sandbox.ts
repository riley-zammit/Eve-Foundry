// A declared subagent falls back to eve's default sandbox, which has network access, so each
// helper uses the orchestrator's sandbox setup: its own sandbox, reaching only package mirrors.
export { default, environment } from "../../sandbox";
