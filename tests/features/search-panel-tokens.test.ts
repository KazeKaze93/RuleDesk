import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { searchToolsFeature } from "../../src/features/search-tools";
import { resetTagTypesCache, tagKindOf } from "../../src/site/tag-types";
import { clearArtistsMirror } from "../../src/storage/artists-mirror";
import { clearStorageCache } from "../../src/storage/store";

const memory = new Map<string, unknown>();

beforeEach(() => {
  document.body.replaceChildren();
  memory.clear();
  clearStorageCache();
  clearArtistsMirror();
  resetTagTypesCache();
  vi.stubGlobal("GM_getValue", (key: string, fallback?: unknown): unknown =>
    memory.has(key) ? memory.get(key) : fallback,
  );
  vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
    memory.set(key, value);
  });
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("[]"))));
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mount(value: string, extra = ""): HTMLInputElement {
  document.body.innerHTML = `<form><input name="tags"></form>${extra}`;
  const input = document.querySelector("input");
  if (input === null) {
    throw new Error("no field");
  }
  input.value = value;
  act(() => {
    searchToolsFeature.mount({
      pageKind: "list",
      search: "",
      getState: (parse) => parse(undefined),
      setState: () => {},
    });
  });
  return input;
}

function press(node: Element | null | undefined): void {
  if (node === null || node === undefined) {
    throw new Error("nothing to press");
  }
  act(() => {
    node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function media(label: string): HTMLElement | undefined {
  return [
    ...document.querySelectorAll<HTMLElement>('[role="radiogroup"][aria-label="Media"] button'),
  ].find((node) => node.textContent === label);
}

function pickSort(label: string): void {
  press(document.querySelector('#rdw-search-tools [aria-haspopup="listbox"]'));
  press(
    [...document.querySelectorAll('[role="option"]')].find((node) => node.textContent === label),
  );
}

function setScore(value: string): void {
  const field = document.querySelector<HTMLInputElement>('input[placeholder="Any"]');
  if (field === null) {
    throw new Error("no score field");
  }
  act(() => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
}

function chips(): string[] {
  return [...document.querySelectorAll(".rdw-search-tools-chip > span")].map(
    (node) => node.textContent ?? "",
  );
}

describe("tokens inside parentheses", () => {
  it("are neither read as the state of Media nor removed by it", () => {
    const input = mount("( video ~ 3d ) cat");
    expect(media("All")?.getAttribute("aria-checked")).toBe("true");
    press(media("Images"));
    expect(input.value).toBe("( video ~ 3d ) cat -video");
    press(media("All"));
    expect(input.value).toBe("( video ~ 3d ) cat");
  });

  it("are kept by Sort and Min score, nested groups too", () => {
    const query = "( cat ~ ( score:>=5 ~ sort:random ) )";
    const input = mount(query);
    pickSort("Oldest");
    expect(input.value).toBe(`${query} sort:id:asc`);
    setScore("50");
    expect(input.value).toBe(`${query} sort:id:asc score:>=50`);
  });

  it("an open bracket without its end makes no group", () => {
    const input = mount("( cat");
    press(media("Videos"));
    press(media("Images"));
    expect(input.value).toBe("( cat -video");
  });
});

describe("filters no control can show", () => {
  it.each(["cat -score:>=10", "cat score:<5", "cat score:>10", "cat score:10", "cat sort:width:desc", "cat -sort:random"])(
    "stay as typed and are seen as a chip: %s",
    (query) => {
      const input = mount(query);
      expect(chips()).toEqual(query.split(" "));
      press(media("Videos"));
      expect(input.value).toBe(`${query} video`);
    },
  );

  it("a control changes its own token only", () => {
    const input = mount("video sort:random score:>=10 cat score:<90");
    setScore("20");
    expect(input.value).toBe("video sort:random cat score:<90 score:>=20");
    pickSort("Top score");
    expect(input.value).toBe("video cat score:<90 score:>=20 sort:score:desc");
  });

  it("a chosen order takes the place of one the menu does not have", () => {
    const input = mount("cat sort:width:desc -score:>=10");
    pickSort("Oldest");
    expect(input.value).toBe("cat -score:>=10 sort:id:asc");
  });

  it("takes the default order spelled out for Newest", () => {
    const input = mount("cat sort:id:desc");
    expect(chips()).toEqual(["cat"]);
    pickSort("Oldest");
    expect(input.value).toBe("cat sort:id:asc");
  });
});

describe("tags with a colon or an apostrophe", () => {
  it("a chip of a tag with a colon can be excluded, a metatag cannot", () => {
    const input = mount("re:zero rating:safe");
    const [tag, filter] = document.querySelectorAll(".rdw-search-tools-chip");
    press(filter);
    expect(input.value).toBe("re:zero rating:safe");
    press(tag);
    expect(input.value).toBe("-re:zero rating:safe");
  });

  it("remembers the kind of a tag with an apostrophe under its real name", () => {
    mount(
      "baldur's_gate",
      '<ul id="tag-sidebar"><li class="tag-type-copyright tag"><a href="index.php?page=post&amp;s=list&amp;tags=baldur%26%23039%3Bs_gate">baldur&#039;s gate</a></li></ul>',
    );
    expect(tagKindOf("baldur's_gate")).toBe("copyright");
    expect(document.querySelector(".rdw-search-tools-chip")?.className).toContain(
      "rdw-chip--copyright",
    );
  });
});
