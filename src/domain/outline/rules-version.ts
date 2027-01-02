// The Outline rules version (GLOSSARY, ADR-0065): the Index remembers it per Book and makes the sections and
// Matter kinds of a Book again when it differs.

/**
 * Goes up with every change after which the same Format file and Book text give another Outline or another
 * Matter kind: the reading of Outline sources, the placing of sections, the Front matter, the Matter kinds.
 */
export const OUTLINE_RULES_VERSION = 1;
