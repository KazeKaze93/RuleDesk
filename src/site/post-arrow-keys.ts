/**
 * The site's own keys on a post page: `document.onkeydown` takes Left and
 * Right for the previous and the next post (docs/site.md). It leaves the
 * fields and the buttons of the page alone, but a key pressed inside a shadow
 * root reaches it as pressed on the host, a `div`: an arrow in a text field of
 * the settings opened over a post left that post.
 *
 * While something of the script covers the post, the two keys are stopped at
 * `<html>`, on the way up: after everything of the script's own that is under
 * the caret has had them, one step before `document`. The default action (the
 * caret, a slider) is not touched.
 */

const EVENT_KEYDOWN = "keydown";
const SITE_POST_KEYS: ReadonlySet<string> = new Set(["ArrowLeft", "ArrowRight"]);

const holders = new Set<string>();

function stopAtRoot(event: KeyboardEvent): void {
  if (SITE_POST_KEYS.has(event.key)) {
    event.stopPropagation();
  }
}

/** Keeps the arrows from the site while any holder, named by the caller, has them. */
export function holdPostArrowKeys(holder: string, held: boolean): void {
  if (held) {
    holders.add(holder);
  } else {
    holders.delete(holder);
  }
  if (holders.size > 0) {
    document.documentElement.addEventListener(EVENT_KEYDOWN, stopAtRoot);
  } else {
    document.documentElement.removeEventListener(EVENT_KEYDOWN, stopAtRoot);
  }
}
