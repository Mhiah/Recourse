// What a person can see in a piece of text.

const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const LINE_BREAKING = /[\p{Cc}\u2028\u2029]/u;

/** Drops characters that show nothing, such as zero-width spaces and soft hyphens. */
export const withoutInvisible = (text) => text.replace(INVISIBLE, "");

/** True for text that could only fake the layout of a claim: line breaks and other control characters. */
export const hasControls = (text) => LINE_BREAKING.test(text);

/** A clause reference must hold a visible letter or digit, on one line. */
export const isClause = (value) => typeof value === "string" && !hasControls(value) && /[\p{L}\p{N}]/u.test(withoutInvisible(value));
