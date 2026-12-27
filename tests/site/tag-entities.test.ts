import { beforeEach, describe, expect, it, vi } from "vitest";

import { sidebarRowTag } from "../../src/features/tag-wiki";
import { readResultCount, readSingleTag } from "../../src/site/result-page";
import { decodeTagEntities } from "../../src/site/tag-entities";
import { clearArtistsMirror } from "../../src/storage/artists-mirror";
import { createDefaultStorage } from "../../src/storage/schema";
import { clearStorageCache, listArtistTags, save } from "../../src/storage/store";
import { mountArtistSidebar } from "../../src/ui/artists-sidebar";

const TAG = "baldur's_gate";
const ENCODED = "baldur&#039;s_gate";

function row(tagInAddress: string): string {
  return `<ul id="tag-sidebar"><li class="tag-type-copyright tag"><a href="index.php?page=wiki&amp;s=list&amp;search=x">?</a> <a href="index.php?page=post&amp;s=list&amp;tags=${encodeURIComponent(tagInAddress)}">t</a> <span class="tag-count">12516</span></li></ul>`;
}

function followButton(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>("#tag-sidebar button");
  if (button === null) {
    throw new Error("no Follow button");
  }
  return button;
}

beforeEach(() => {
  const memory = new Map<string, unknown>();
  clearStorageCache();
  clearArtistsMirror();
  vi.stubGlobal("GM_getValue", (key: string, fallback?: unknown): unknown =>
    memory.has(key) ? memory.get(key) : fallback,
  );
  vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
    memory.set(key, value);
  });
  document.body.innerHTML = row(ENCODED);
});

describe("a tag with an apostrophe in the tag list", () => {
  it("is followed under its real name", () => {
    mountArtistSidebar(document, "?page=post&s=list");
    followButton().click();
    expect(listArtistTags()).toEqual([TAG]);
  });

  it("followed by an older version is the same follow, and Unfollow removes it", () => {
    const data = createDefaultStorage();
    data.artists = [{ tag: ENCODED, addedAt: 1 }];
    save(data);
    mountArtistSidebar(document, "?page=post&s=list");
    expect(followButton().getAttribute("aria-pressed")).toBe("true");
    followButton().click();
    expect(listArtistTags()).toEqual([]);
  });

  it("is asked of the wiki under its real name", () => {
    const li = document.querySelector("li");
    expect(li === null ? null : sidebarRowTag(li)).toBe(TAG);
  });

  it("gives the exact count, typed or opened from the site's link", () => {
    expect(readResultCount(document, TAG)).toEqual({ value: 12516, exact: true });
    expect(readResultCount(document, ENCODED)).toEqual({ value: 12516, exact: true });
    expect(readSingleTag(ENCODED)).toBe(TAG);
  });

  it("leaves a number that is no character alone", () => {
    expect(decodeTagEntities("a&#99999999;b")).toBe("a&#99999999;b");
  });
});

describe("a tag with a colon", () => {
  it("is a single tag with an exact count", () => {
    document.body.innerHTML = row("re:zero");
    expect(readSingleTag("re:zero")).toBe("re:zero");
    expect(readResultCount(document, "re:zero")).toEqual({ value: 12516, exact: true });
  });

  it.each(["rating:safe", "score:>=10", "id:5", "user:someone", "sort:score:desc", "-re:zero"])(
    "a filter or an excluded tag is not: %s",
    (query) => {
      expect(readSingleTag(query)).toBeNull();
    },
  );
});
