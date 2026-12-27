import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { STORAGE_KEY } from "../../src/config/constants";
import { UPLOAD_SET_CLASS, mountUploadPage } from "../../src/site/upload-page";
import { UPLOAD_TAG_SETS_STATE_ID, writeTagSets } from "../../src/site/upload-tag-sets";
import { StorageSchema } from "../../src/storage/schema";
import { clearStorageCache } from "../../src/storage/store";

const memory = new Map<string, unknown>();

function labels(): (string | null)[] {
  return [...document.querySelectorAll(`.${UPLOAD_SET_CLASS}`)].map((item) => item.textContent);
}

beforeEach(() => {
  memory.clear();
  clearStorageCache();
  vi.stubGlobal("GM_getValue", (key: string, fallback?: unknown): unknown =>
    memory.has(key) ? structuredClone(memory.get(key)) : fallback,
  );
  vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
    memory.set(key, structuredClone(value));
  });
  // The parts of the site's form the row needs (docs/site.md, Upload).
  document.body.innerHTML = `<div id="upload-form"><form><table><tbody>
<tr><td><input type="file" name="upload" id="fileUpload"></td></tr>
<tr><td><div class="awesomplete"><textarea id="tags" name="tags"></textarea></div></td></tr>
</tbody></table></form></div>`;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("shows a set made in the settings over the page, once they are left", () => {
  mountUploadPage();
  expect(labels()).toEqual([]);
  writeTagSets([{ name: "Mine", tags: "cat dog" }]);
  window.dispatchEvent(new Event("hashchange"));
  expect(labels()).toEqual(["Mine"]);

  // Nothing changed: the button is the same one, and keeps the focus.
  const button = document.querySelector(`.${UPLOAD_SET_CLASS}`);
  window.dispatchEvent(new Event("hashchange"));
  expect(document.querySelector(`.${UPLOAD_SET_CLASS}`)).toBe(button);
});

it("shows a set made in another tab when the user comes back", () => {
  writeTagSets([{ name: "Mine", tags: "cat" }]);
  mountUploadPage();
  const data = StorageSchema.parse(structuredClone(memory.get(STORAGE_KEY)));
  data.settings = {
    gridFavButtons: true,
    ...data.settings,
    featureState: {
      [UPLOAD_TAG_SETS_STATE_ID]: [
        { name: "Mine", tags: "cat" },
        { name: "Other", tags: "dog" },
      ],
    },
  };
  memory.set(STORAGE_KEY, data);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(labels()).toEqual(["Mine", "Other"]);
});
