import { defineTool } from "eve/tools";
import { z } from "zod";

// The Web Search plugin's `web_search` tool. AI Gateway runs its search tools only inside a model
// call, so a small model makes the one search with the query as given, and the tool returns the
// raw results. It's the Exa search eve's own web_search uses, with the same settings. eve's
// web_search is a provider tool that can only be static, so it couldn't be added per agent.

const DESCRIPTION = `Search the web for real-time information. Use it to find up-to-date information about current events, recent developments, or anything that may have changed since your knowledge cutoff.

Usage notes:
- Returns up to 10 results, each with its title, URL, publish date when known, and short excerpts
- Excerpts are short. To read a result in full, fetch its URL
- Narrow a search with \`domains\` (only those sites), \`category\` (such as news or research papers), or \`since\` (published on or after a date)
- Search again with different words when the results miss`;

const inputSchema = z.object({
    query: z.string().min(1).max(500).describe("What to look for, written as a natural search query."),
    domains: z.array(z.string().min(1).max(253)).max(20).optional().describe("Only return results from these sites, e.g. [\"reuters.com\"]."),
    category: z.enum(["news", "research paper", "company", "people", "personal site", "financial report"]).optional().describe("Only return this kind of page."),
    since: z.iso.date().optional().describe("Only return pages published on or after this date, as YYYY-MM-DD."),
});

// It only forwards the query, so the smallest model that calls tools is enough.
const SEARCH_MODEL = "openai/gpt-5.4-nano";

// Not `web_search`: OpenAI and Azure read a forced tool choice by that name as their own built-in
// search tool, which isn't in the request, and reject the call.
const SEARCH_TOOL_NAME = "exa_search";

// The parts of Exa's answer we keep. AI Gateway passes it through untyped.
const exaOutputSchema = z.union([
    z.object({ message: z.string() }),
    z.object({
        results: z.array(z.object({
            title: z.string().nullish(),
            url: z.string(),
            publishedDate: z.string().nullish(),
            highlights: z.array(z.string()).nullish(),
        })),
    }),
]);

async function searchWeb({ query, domains, category, since }: z.infer<typeof inputSchema>, signal: AbortSignal) {
    const { gateway, generateText, stepCountIs } = await import("ai");
    const exaSearch = gateway.tools.exaSearch({
        numResults: 10,
        contents: { highlights: { maxCharacters: 1000 } },
        includeDomains: domains,
        category,
        startPublishedDate: since ? `${since}T00:00:00.000Z` : undefined,
    });
    const result = await generateText({
        model: SEARCH_MODEL,
        tools: { [SEARCH_TOOL_NAME]: exaSearch },
        toolChoice: {
            type: "tool",
            toolName: SEARCH_TOOL_NAME,
        },
        stopWhen: stepCountIs(1),
        prompt: `Call ${SEARCH_TOOL_NAME} once. Pass this query exactly as written:\n\n${query}`,
        abortSignal: signal,
    });
    const [searched] = result.toolResults;
    if (!searched) {
        throw new Error("The search didn't run. Try again.");
    }
    const output = exaOutputSchema.parse(searched.output);
    if ("message" in output) {
        throw new Error(`The search failed: ${output.message}`);
    }
    const results = output.results.map(({ title, url, publishedDate, highlights }) => ({
        title: title || url,
        url,
        publishedDate: publishedDate ?? null,
        excerpts: highlights ?? [],
    }));
    return {
        query,
        results,
    };
}

export const webSearchTool = defineTool({
    description: DESCRIPTION,
    inputSchema,
    label: { start: ({ query }) => `Search ${query}` },
    execute: (input, ctx) => searchWeb(input, ctx.abortSignal),
});
