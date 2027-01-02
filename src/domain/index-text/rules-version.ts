// The Chunk rules version (GLOSSARY, ADR-0066): what the Index is to remember per Book, so that it cuts and embeds a
// Book again when the rules have changed.

/**
 * Raise it with every change after which the same Book comes out with other Chunks, another embedded text or another
 * metadata text: where Chunks end, their budget, the line before an embedded Chunk, the recipe of the metadata text.
 * The Figure markers belong to the Figure rules version, the Matter kinds to the Outline rules version.
 */
export const CHUNK_RULES_VERSION = 1;
