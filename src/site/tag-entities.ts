const NUMERIC_ENTITY = /&#(\d+);/g;
/** The last code a character can have; a larger number is no character. */
const MAX_CODE_POINT = 0x10ffff;
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&quot;": '"',
  "&lt;": "<",
  "&gt;": ">",
};
const NAMED_ENTITY = /&(?:amp|quot|lt|gt);/g;

/**
 * The site writes an apostrophe of a tag into the address of its link as the
 * text "&#039;", escaped once more than a link needs: read back from the
 * address, the tag was "baldur&#039;s_gate" (Kaze, 19.11.2026). The codes are
 * turned into the characters they stand for.
 */
export function decodeTagEntities(tag: string): string {
  return tag
    .replace(NUMERIC_ENTITY, (match, digits: string) => {
      const code = Number(digits);
      return code > MAX_CODE_POINT ? match : String.fromCodePoint(code);
    })
    .replace(NAMED_ENTITY, (match) => NAMED_ENTITIES[match] ?? match);
}
