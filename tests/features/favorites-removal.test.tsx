import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

import type { FavoriteIndexEntry } from "../../src/storage/favorites-index";

const stub = vi.hoisted(() => ({
  read: vi.fn<() => Promise<FavoriteIndexEntry[]>>(),
}));
vi.mock("../../src/storage/favorites-index", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/storage/favorites-index")>()),
  readFavoriteIndex: stub.read,
}));

import {
  FavoritesBrowser,
  RESULTS_CHUNK,
  bindInPlaceRemoval,
  dropRemovedFavorite,
  resetFavoritesBrowserState,
  shownFavoriteIds,
} from "../../src/features/favorites-browser";
import { syncFavoritesPage } from "../../src/site/favorites-page";
import { addFavs, clearFavsCache, isFav, setSyncState } from "../../src/storage/favs";
import { clearStorageCache } from "../../src/storage/store";

const USER_ID = 7;
const OWN_PAGE = `/index.php?page=favorites&s=view&id=${String(USER_ID)}`;
const FIRST_SYNC = "2026-12-01T00:00:00.000Z";
const LATER_SYNC = "2026-12-27T00:00:00.000Z";
const SETTLE_MS = 1000;
const HTTP_OK = 200;
const HTTP_TOO_MANY = 429;

let index: FavoriteIndexEntry[] = [];
let root: HTMLElement;
let side: HTMLElement;

function entries(ids: readonly number[]): FavoriteIndexEntry[] {
  return ids.map((id, pos) => ({ id, tags: `cat post_${String(id)}`, thumb: "", run: 1, pos }));
}

function range(count: number): number[] {
  return Array.from({ length: count }, (_, at) => count - at);
}

function finishSync(finishedAt: string): void {
  setSyncState({ nextPid: 50, lastPid: 0, startedAt: finishedAt, finishedAt, userId: USER_ID });
}

/** The favorites grid as docs/site.md records it. */
function buildPage(ids: readonly number[]): void {
  const cells = ids
    .map(
      (id) =>
        `<span><span class="thumb"><a id="p${String(id)}" href="index.php?page=post&amp;s=view&amp;id=${String(id)}"><img title="cat" alt="image_thumb"></a></span><br><a href="#" onclick="document.location='index.php?page=favorites&amp;s=delete&amp;id=${String(id)}&amp;return_pid=0'; return false;"><b>Remove</b></a></span>`,
    )
    .join("");
  document.body.innerHTML = `<ul id="navbar"><li id="my-favorites-container"><a href="index.php?page=favorites&amp;s=view&amp;id=${String(USER_ID)}">My Favorites</a></li></ul><div id="content"><div class="image-list">${cells}</div><div id="paginator"><b>1</b></div></div>`;
  side = document.createElement("div");
  root = document.createElement("div");
  document.body.append(side, root);
}

function siteGrid(): Element {
  const found = document.querySelector(".image-list:not(.rdw-fav-results)");
  if (found === null) {
    throw new Error("no grid");
  }
  return found;
}

async function settle(): Promise<void> {
  // Twice: the index is read first, the list is drawn after a pause.
  for (let pass = 0; pass < 2; pass += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLE_MS);
    });
  }
}

function answerWith(status: number): ReturnType<typeof vi.fn> {
  const request = vi.fn(async () => ({ ok: status === HTTP_OK, status, text: async () => "" }));
  vi.stubGlobal("fetch", request);
  return request;
}

async function pressBin(grid: ParentNode, id: number): Promise<void> {
  const bin = grid.querySelector(`a[onclick*="&id=${String(id)}&"] b`);
  expect(bin).not.toBeNull();
  await act(async () => {
    bin?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  await settle();
}

async function mountBrowser(): Promise<void> {
  act(() => {
    render(<FavoritesBrowser sideHost={side} />, root);
  });
  await settle();
}

async function press(label: string): Promise<void> {
  const button = [...side.querySelectorAll("button")].find((item) => item.textContent === label);
  expect(button).toBeDefined();
  await act(async () => {
    button?.click();
  });
  await settle();
}

function countText(): string {
  return side.querySelector(".rdw-favorites-count")?.textContent ?? "";
}

function results(): Element {
  const found = document.querySelector(".rdw-fav-results");
  if (found === null) {
    throw new Error("no results");
  }
  return found;
}

function drawnIds(): number[] {
  return [...results().querySelectorAll('a[id^="p"]')].map((link) => Number(link.id.slice(1)));
}

beforeEach(() => {
  const memory = new Map<string, unknown>();
  vi.stubGlobal("GM_getValue", (key: string, fallback?: unknown): unknown =>
    memory.has(key) ? structuredClone(memory.get(key)) : fallback,
  );
  vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
    memory.set(key, structuredClone(value));
  });
  clearFavsCache();
  clearStorageCache();
  vi.useFakeTimers();
  history.replaceState(null, "", OWN_PAGE);
  index = [];
  stub.read.mockReset();
  stub.read.mockImplementation(async () => [...index]);
});

afterEach(() => {
  act(() => {
    render(null, root);
  });
  resetFavoritesBrowserState();
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the bin on Favorites", () => {
  it("keeps the post in the local list when the site refuses, and drops it when it agrees", async () => {
    buildPage([3, 2, 1]);
    syncFavoritesPage();
    bindInPlaceRemoval(siteGrid());

    const refused = answerWith(HTTP_TOO_MANY);
    await pressBin(siteGrid(), 2);
    expect(refused).toHaveBeenCalledTimes(1);
    expect(isFav(2)).toBe(true);
    expect(document.querySelector("#p2")).not.toBeNull();

    answerWith(HTTP_OK);
    await pressBin(siteGrid(), 2);
    expect(isFav(2)).toBe(false);
    expect(document.querySelector("#p2")).toBeNull();
  });
});

describe("a post removed while the list is narrowed", () => {
  async function openScroll(ids: readonly number[], onPage: readonly number[] = ids): Promise<void> {
    buildPage(onPage);
    addFavs([...ids]);
    finishSync(FIRST_SYNC);
    index = entries(ids);
    answerWith(HTTP_OK);
    await mountBrowser();
    await press("Scroll");
    expect(shownFavoriteIds()).toEqual(ids);
  }

  it("leaves the count, the results to download and the site's grid under them", async () => {
    await openScroll([3, 2, 1]);
    expect(countText()).toBe("3 posts");
    await pressBin(results(), 2);
    expect(shownFavoriteIds()).toEqual([3, 1]);
    expect(countText()).toBe("2 posts");
    expect(drawnIds()).toEqual([3, 1]);
    expect(siteGrid().querySelector("#p2")).toBeNull();
  });

  it("does not make the next chunk skip a post, and is not drawn if it was still to come", async () => {
    const ids = range(RESULTS_CHUNK + 5);
    await openScroll(ids, [1]);
    const drawn = ids[0] ?? 0;
    const waiting = ids[RESULTS_CHUNK + 1] ?? 0;
    await pressBin(results(), drawn);
    act(() => {
      dropRemovedFavorite(String(waiting));
    });
    document.querySelector<HTMLElement>(".rdw-fav-more")?.click();
    const left = ids.filter((id) => id !== drawn && id !== waiting);
    expect(drawnIds()).toEqual(left);
    expect(countText()).toBe(`${String(left.length)} posts`);
  });

  it("shows what an empty search shows when the last one goes", async () => {
    await openScroll([2, 1]);
    const field = side.querySelector("input");
    if (field === null) {
      throw new Error("no field");
    }
    await act(async () => {
      field.value = "post_2";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await settle();
    expect(shownFavoriteIds()).toEqual([2]);
    await pressBin(results(), 2);
    expect(shownFavoriteIds()).toEqual([]);
    expect(countText()).toBe("0 posts");
    expect(results().querySelector(".rdw-fav-empty")).not.toBeNull();
  });
});

describe("the index after a sync in the settings over the page", () => {
  async function comeBack(): Promise<void> {
    act(() => {
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    await settle();
  }

  it("is read again when the page comes back, once, and not without a sync", async () => {
    buildPage([3, 2, 1]);
    addFavs([3, 2, 1]);
    finishSync(FIRST_SYNC);
    await mountBrowser();
    await press("Scroll");
    expect(side.textContent).toContain("No index yet");
    expect(stub.read).toHaveBeenCalledTimes(1);

    await comeBack();
    expect(stub.read).toHaveBeenCalledTimes(1);

    index = entries([3, 2, 1]);
    finishSync(LATER_SYNC);
    await comeBack();
    expect(shownFavoriteIds()).toEqual([3, 2, 1]);
    expect(side.textContent).not.toContain("No index yet");
    await comeBack();
    expect(stub.read).toHaveBeenCalledTimes(2);
  });
});
