import { useEffect, useState } from "preact/hooks";

import { lookUpTagKinds, onTagKindsLearned } from "../site/tag-type-lookup";
import { tagKey } from "../site/tag-types";
import { chipKindOfTag } from "./tag-chip-kind";

const SEPARATOR = " ";
/** The tags must stand unchanged for this long before the site is asked about them. */
export const TAG_KINDS_REST_MS = 700;
const WORD_END = /\S*$/;
const WORD_START = /^\S*/;

/**
 * The word at the caret of the field being typed in, or "" when there is none.
 * It is not a tag yet: "zoot" on the way to "zootopia" was asked of the site,
 * and remembered as a general tag for good.
 */
function wordBeingTyped(): string {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  // A field that only has the focus, with the text the page came with, is not typed in.
  if (!(active instanceof HTMLInputElement) || active.value === active.defaultValue) {
    return "";
  }
  const caret = active.selectionStart ?? active.value.length;
  const before = WORD_END.exec(active.value.slice(0, caret))?.[0] ?? "";
  const after = WORD_START.exec(active.value.slice(caret))?.[0] ?? "";
  return tagKey(before + after);
}

/**
 * For a component that draws chips of tags: the kinds of those not known yet
 * are asked of the site, and the component is drawn again as they come, so a
 * grey dot takes its colour without the page being opened anew.
 */
export function useTagKindLookup(tags: readonly string[]): void {
  const [, bump] = useState(0);
  const key = tags.join(SEPARATOR);
  useEffect(() => {
    if (key.length === 0) {
      return;
    }
    let timer = 0;
    const askWhenAtRest = (): void => {
      timer = window.setTimeout(() => {
        const typed = wordBeingTyped();
        // A followed tag has the kind it is followed as: the site is not asked about it.
        const unknown = key.split(SEPARATOR).filter((tag) => chipKindOfTag(tag) === "default");
        lookUpTagKinds(unknown.filter((tag) => tagKey(tag) !== typed));
        if (unknown.some((tag) => tagKey(tag) === typed)) {
          // Its turn comes when a space is typed after it or the field is left.
          askWhenAtRest();
        }
      }, TAG_KINDS_REST_MS);
    };
    askWhenAtRest();
    return () => {
      window.clearTimeout(timer);
    };
  }, [key]);
  useEffect(
    () =>
      onTagKindsLearned(() => {
        bump((value) => value + 1);
      }),
    [],
  );
}
