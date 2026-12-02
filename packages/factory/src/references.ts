// Instructions and skills can name items in the factory's library as `@<kind>:<name>`, like
// `@tool:generate_image`. The builder suggests them as you type and offers to add the ones an agent
// is missing. Agents read them as written, with REFERENCES_NOTE explaining them.

export const REFERENCE_KINDS = ["skill", "plugin", "tool", "connection"] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

export type Reference = {
    kind: ReferenceKind;
    name: string;
};

// Not right after a letter, digit, or `@`, so an email address never reads as one.
const REFERENCE_PATTERN = /(?<![\w@])@(skill|plugin|tool|connection):([a-z][a-z0-9_-]*)/g;

// Each reference once, in the order it first appears.
export function parseReferences(text: string): Reference[] {
    const references: Reference[] = [];
    for (const [, kind, name] of text.matchAll(REFERENCE_PATTERN)) {
        const isRepeat = references.some((reference) => reference.kind === kind && reference.name === name);
        if (!isRepeat) {
            references.push({
                kind: kind as ReferenceKind,
                name,
            });
        }
    }
    return references;
}

export function referenceText({ kind, name }: Reference) {
    return `@${kind}:${name}`;
}

// Added to an agent's instructions when its instructions or skills hold a reference.
export const REFERENCES_NOTE = `## References
Your instructions and skills name what you've been given as \`@<kind>:<name>\`:
- \`@tool:<name>\`: a tool you call by that name.
- \`@skill:<name>\`: a skill you load by that name.
- \`@connection:<name>\`: a connection. Its tools are named \`<name>__<tool>\`.
- \`@plugin:<name>\`: a plugin, a set of tools and skills you were given together.`;

// The note for an agent whose instructions and skill contents are these texts. Empty unless one
// holds a reference, so agents that don't use them pay no tokens.
export function referencesNoteFor(texts: string[]) {
    const hasReferences = texts.some((text) => parseReferences(text).length > 0);
    return hasReferences ? REFERENCES_NOTE : "";
}
