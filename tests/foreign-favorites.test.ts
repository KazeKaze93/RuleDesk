import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FAVORITES_USER_KEY,
  isForeignFavoritesPage,
  readFavoritesUserFromMenu,
} from "../src/boot/favorites-user";
import { markFavoritesCurrent } from "../src/boot/header-layout";
import { runsOnPage } from "../src/features/chrome";
import { favoritesBulkFeature } from "../src/features/favorites-bulk";
import { CURRENT_PAGE_CLASS, MENU_ITEM_ID, MY_FAVORITES_CONTAINER_ID } from "../src/pages/constants";
import { mountFavoritesPager } from "../src/site/favorites-pager";
import { syncFavoritesPage } from "../src/site/favorites-page";
import { addFav, clearFavsCache, isFav, setSyncState } from "../src/storage/favs";
import { clearStorageCache } from "../src/storage/store";

/** The user's own id and another user's, as on the live site (Kaze, 01.12.2026). */
const OWN_ID = "479099";
const OTHER_ID = "2796492";
const OWN_PAGE = `?page=favorites&s=view&id=${OWN_ID}`;
const OTHER_PAGE = `?page=favorites&s=view&id=${OTHER_ID}`;

const memory = new Map<string, unknown>();

function installGmMocks(): void {
  memory.clear();
  clearFavsCache();
  clearStorageCache();
  vi.stubGlobal("GM_getValue", (key: string, defaultValue?: unknown): unknown =>
    memory.has(key) ? memory.get(key) : defaultValue,
  );
  vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
    memory.set(key, value);
  });
}

function mountMenuLink(userId: string): void {
  document.body.insertAdjacentHTML(
    "beforeend",
    `<ul id="navbar"><li id="${MY_FAVORITES_CONTAINER_ID}"><a href="index.php?page=favorites&s=view&id=${userId}">My Favorites</a></li></ul>`,
  );
}

/** A favorites grid with Remove links, as on the user's own page (docs/site.md). */
function favoritesGrid(): HTMLDivElement {
  const root = document.createElement("div");
  root.innerHTML = `
    <div class="image-list">
      <span><span class="thumb"><a id="p111" href="index.php?page=post&s=view&id=111"><img></a></span><br>
      <a href="#" onclick="document.location='index.php?page=favorites&s=delete&id=111&return_pid=0'; return false;"><b>Remove</b></a></span>
    </div>`;
  return root;
}

function pager(): void {
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div id="paginator"><a href="#" onclick="document.location='?page=favorites&s=view&id=${OTHER_ID}&pid=500'; return false;">11</a></div>`,
  );
}

beforeEach(() => {
  installGmMocks();
  window.localStorage.clear();
  document.body.replaceChildren();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isForeignFavoritesPage", () => {
  it("is false off the Favorites page", () => {
    window.localStorage.setItem(FAVORITES_USER_KEY, OWN_ID);
    expect(isForeignFavoritesPage(`?page=post&s=list&tags=all`)).toBe(false);
  });

  it("tells the user's own page from another user's by the kept id", () => {
    window.localStorage.setItem(FAVORITES_USER_KEY, OWN_ID);
    expect(isForeignFavoritesPage(OWN_PAGE)).toBe(false);
    expect(isForeignFavoritesPage(OTHER_PAGE)).toBe(true);
  });

  it("takes the id of the site's menu link over the kept one", () => {
    window.localStorage.setItem(FAVORITES_USER_KEY, OTHER_ID);
    mountMenuLink(OWN_ID);
    expect(readFavoritesUserFromMenu()).toBe(OWN_ID);
    expect(isForeignFavoritesPage(OTHER_PAGE)).toBe(true);
    expect(isForeignFavoritesPage(OWN_PAGE)).toBe(false);
  });

  it("takes a page with an id as another user's when no own id is known", () => {
    expect(isForeignFavoritesPage(OTHER_PAGE)).toBe(true);
  });

  it("takes a favorites address without an id as the user's own", () => {
    expect(isForeignFavoritesPage("?page=favorites&s=view")).toBe(false);
  });
});

describe("another user's Favorites page", () => {
  beforeEach(() => {
    window.localStorage.setItem(FAVORITES_USER_KEY, OWN_ID);
  });

  it("does not run the script's own favorites grid there", () => {
    expect(runsOnPage(favoritesBulkFeature, "favorites", OTHER_PAGE)).toBe(false);
    expect(runsOnPage(favoritesBulkFeature, "favorites", OWN_PAGE)).toBe(true);
  });

  it("stores nothing of the posts shown", () => {
    const root = favoritesGrid();
    syncFavoritesPage(root, OTHER_PAGE);
    expect(isFav("111")).toBe(false);
    syncFavoritesPage(root, OWN_PAGE);
    expect(isFav("111")).toBe(true);
  });

  it("leaves the site's pager as it is", () => {
    addFav("1");
    setSyncState({
      nextPid: 50,
      lastPid: 0,
      startedAt: "2026-12-01T00:00:00.000Z",
      finishedAt: "2026-12-01T00:00:00.000Z",
      userId: Number(OWN_ID),
    });
    pager();
    mountFavoritesPager(OTHER_PAGE);
    const link = document.querySelector("#paginator a");
    expect(link instanceof HTMLElement ? link.style.display : "missing").toBe("");
    expect(link?.getAttribute("onclick") ?? "").toContain("pid=500");
  });

  it("does not mark the menu's Favorites item as the current one", () => {
    window.history.replaceState(null, "", `/index.php${OTHER_PAGE}`);
    document.body.insertAdjacentHTML(
      "beforeend",
      `<ul id="navbar"><li id="${MENU_ITEM_ID.favorites}"><a href="#">Favorites</a></li></ul>`,
    );
    const navbar = document.getElementById("navbar");
    expect(navbar).not.toBeNull();
    if (navbar !== null) {
      markFavoritesCurrent(navbar);
    }
    expect(document.querySelector(`li.${CURRENT_PAGE_CLASS}`)).toBeNull();
    window.history.replaceState(null, "", "/");
  });
});
