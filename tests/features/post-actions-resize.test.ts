import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

import { postActionsFeature } from "../../src/features/post-actions";
import { POST_ACTIONS_ID } from "../../src/features/types";
import { clearStorageCache } from "../../src/storage/store";

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("leaves the caret in the panel when the window is resized", async () => {
  clearStorageCache();
  vi.stubGlobal("GM_getValue", (_key: string, fallback?: unknown): unknown => fallback);
  vi.stubGlobal("GM_setValue", () => undefined);
  document.body.innerHTML =
    '<div id="post-view"><div id="right-col"><div class="flexi"><div><img id="image" src="a.jpg"></div></div></div></div>';
  await act(async () => {
    postActionsFeature.mount({
      pageKind: "post",
      search: "?page=post&s=view&id=42",
      getState: <T>(parse: (raw: unknown) => T): T => parse(undefined),
      setState: (): void => {},
    });
  });
  const panel = document.getElementById(POST_ACTIONS_ID);
  const area = document.createElement("textarea");
  panel?.append(area);
  area.focus();
  window.dispatchEvent(new Event("resize"));
  expect(document.activeElement).toBe(area);

  // Moved away by something else, it is put back beside the picture.
  if (panel !== null) {
    document.querySelector("div.flexi")?.prepend(panel);
  }
  window.dispatchEvent(new Event("resize"));
  expect(panel?.previousElementSibling?.querySelector("img#image")).not.toBeNull();
});
