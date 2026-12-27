import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installSharedStorage, openTab, type Tab } from "./tabs";

const USER_ID = 7;
const PAGE = 50;

type Write = (tab: Tab) => void;

beforeEach(() => {
  installSharedStorage();
  document.body.replaceChildren();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

/** A tab that has read everything and then stood open while another one wrote. */
async function openOldTab(): Promise<Tab> {
  const tab = await openTab();
  tab.store.load();
  tab.favs.loadFavSet();
  return tab;
}

describe("a tab opened earlier writes", () => {
  const writes: readonly (readonly [string, Write])[] = [
    ["a feature switch", (tab) => { tab.store.setFeatureEnabled("x", true); }],
    ["a feature choice", (tab) => { tab.store.setFeatureChoiceValue("x", "y"); }],
    ["a feature state", (tab) => { tab.store.setFeatureState("x", 1); }],
    ["the switch of all tweaks", (tab) => { tab.store.setTweaksEnabled(false); }],
    ["the stars in the grid", (tab) => { tab.store.setGridFavButtonsEnabled(false); }],
    ["the size of a group", (tab) => { tab.store.setUpdatesGroupSize(10); }],
    ["the size of a part", (tab) => { tab.store.setPlaylistChunkSize(10); }],
    ["the theme", (tab) => { tab.store.setAppearance({ theme: "light" }); }],
    ["the mark of the feed", (tab) => { tab.store.setSeenPostId(5); }],
    ["the mark of a post", (tab) => { tab.store.setPostSeenMark("5"); }],
  ];

  it.each(writes)("%s, and what another tab saved stays", async (_name, write) => {
    const old = await openOldTab();
    const other = await openTab();
    other.store.addArtist("someone");
    other.store.createPlaylist("Mine");
    other.store.setPostSeenMark("42");

    write(old);

    const data = (await openTab()).store.load();
    expect(data.artists.map((artist) => artist.tag)).toEqual(["someone"]);
    expect(data.collections.map((collection) => collection.name)).toEqual(["Mine"]);
    expect(data.marks["42"]?.seen).toBe(true);
  });

  it("a merged import, and what another tab saved stays, in the copy made before it too", async () => {
    const old = await openOldTab();
    const options = { includeBackground: false, includeFavorites: false };
    const file = old.backup.serializeBackupFile(await old.backup.buildBackupFile(options));
    const other = await openTab();
    other.store.createPlaylist("Mine");

    expect((await old.backup.importBackupJson(file, "merge")).ok).toBe(true);

    expect((await openTab()).store.load().collections).toHaveLength(1);
    expect(JSON.stringify(GM_getValue("ruledesk-web.storage.backup"))).toContain("Mine");
  });

  it("an export, and it holds what another tab saved", async () => {
    const old = await openOldTab();
    (await openTab()).store.createPlaylist("Mine");
    const file = await old.backup.buildBackupFile({
      includeBackground: false,
      includeFavorites: false,
    });
    expect(file.storage.collections).toHaveLength(1);
  });
});

describe("favorites in two tabs", () => {
  it("keeps a favorite added in each, and one removed in the other stays removed", async () => {
    const old = await openOldTab();
    const other = await openTab();
    other.favs.addFavs([1, 2]);
    old.favs.addFav(3);
    expect([...(await openTab()).favs.loadFavSet()]).toEqual([1, 2, 3]);

    other.favs.removeFav(1);
    old.favs.addFav(4);
    expect([...(await openTab()).favs.loadFavSet()]).toEqual([2, 3, 4]);
  });

  it("a heart in an old tab does not bring a finished sync back to running", async () => {
    const first = await openTab();
    const run = { nextPid: PAGE, lastPid: PAGE, startedAt: "2026-12-01T00:00:00.000Z", userId: USER_ID };
    first.favs.setSyncState({ ...run, running: true });
    const old = await openOldTab();
    first.favs.setSyncState({ ...run, running: false, finishedAt: "2026-12-01T00:01:00.000Z" });

    old.favs.addFav(9);

    const sync = (await openTab()).favs.getSyncState();
    expect(sync?.running).toBe(false);
    expect(sync?.finishedAt).toBeDefined();
  });
});

describe("the list of favorites on a new install", () => {
  const cells = (ids: readonly number[]): string =>
    `<div class="image-list">${ids
      .map(
        (id) =>
          `<span><span class="thumb"><a id="p${String(id)}" href="#"><img title="a b"></a></span></span>`,
      )
      .join("")}</div>`;
  const pager = (count: number, pid: number): string => {
    const last = Math.floor((count - 1) / PAGE) * PAGE;
    const link = (to: number, name: string): string =>
      `<a href="#" name="${name}" onclick="document.location='?page=favorites&amp;s=view&amp;id=${String(USER_ID)}&amp;pid=${String(to)}'; return false;">${name}</a>`;
    const more = pid < last ? `${link(pid + PAGE, "next")}${link(last, "lastpage")}` : "";
    return `<div id="paginator"><b>x</b>${more}</div>`;
  };
  const MENU = `<ul id="navbar"><li id="my-favorites-container"><a href="index.php?page=favorites&amp;s=view&amp;id=${String(USER_ID)}">My Favorites</a></li></ul>`;
  let site: number[] = [];
  let asked = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    site = Array.from({ length: 200 }, (_, index) => 1000 - index);
    asked = 0;
    document.body.innerHTML = MENU;
    vi.stubGlobal("fetch", (url: string) => {
      asked += 1;
      const pid = Number(new URL(url, "https://rule34.xxx").searchParams.get("pid"));
      return Promise.resolve(
        new Response(`<body>${cells(site.slice(pid, pid + PAGE))}${pager(site.length, pid)}</body>`),
      );
    });
  });

  async function syncIn(tab: Tab, signal = new AbortController().signal): Promise<string> {
    const run = tab.sync.runFavoritesSync({ signal, onProgress: () => {}, mode: "incremental" });
    await vi.advanceTimersByTimeAsync(60_000);
    return (await run).status;
  }

  it("is not taken for synced, and the pager of the site stays whole", async () => {
    document.body.innerHTML = `${MENU}${pager(site.length, 0)}`;
    window.history.replaceState(null, "", `/index.php?page=favorites&s=view&id=${String(USER_ID)}`);
    const tab = await openTab();
    tab.favs.addFavs(site.slice(0, PAGE));
    tab.menu.resolveFavoritesHref();
    expect(tab.favs.lastFavoritesSyncAt()).toBeUndefined();

    tab.pager.mountFavoritesPager();
    const hidden = [...document.querySelectorAll<HTMLElement>("#paginator a")].filter(
      (link) => link.style.display === "none",
    );
    expect(hidden).toHaveLength(0);
  });

  it("is read to its end by the first Sync, though the first page is known; the next Sync asks once", async () => {
    const tab = await openTab();
    tab.favs.addFavs(site.slice(0, PAGE));
    tab.menu.resolveFavoritesHref();

    expect(await syncIn(tab)).toBe("completed");
    expect(tab.favs.loadFavSet().size).toBe(200);
    expect(asked).toBe(4);

    expect(await syncIn(tab)).toBe("completed");
    expect(asked).toBe(5);
  });

  it("is mended by Sync where an earlier version had stopped at the first page", async () => {
    const tab = await openTab();
    tab.favs.addFavs(site.slice(0, PAGE));
    tab.favs.setSyncState({
      nextPid: PAGE,
      lastPid: 150,
      startedAt: "2026-12-01T00:00:00.000Z",
      finishedAt: "2026-12-01T00:00:01.000Z",
      userId: USER_ID,
      running: false,
      mode: "incremental",
    });
    await syncIn(tab);
    expect(tab.favs.loadFavSet().size).toBe(200);
  });

  it("is read on by a stopped Sync past favorites added meanwhile", async () => {
    const tab = await openTab();
    const stop = new AbortController();
    const run = tab.sync.runFavoritesSync({ signal: stop.signal, onProgress: () => {}, mode: "incremental" });
    await vi.advanceTimersByTimeAsync(2000);
    stop.abort();
    expect((await run).status).toBe("aborted");
    site = [...Array.from({ length: PAGE }, (_, index) => 2000 - index), ...site];

    await syncIn(tab);
    await syncIn(tab);
    expect(tab.favs.loadFavSet().size).toBe(250);
  });

  it("is read to its end after a change of the account, whatever the other one had", async () => {
    const tab = await openTab();
    tab.favs.addFavs(Array.from({ length: 5000 }, (_, index) => 100_000 + index));
    tab.favs.setSyncState({
      nextPid: 5000,
      lastPid: 4950,
      startedAt: "2026-12-01T00:00:00.000Z",
      finishedAt: "2026-12-01T00:10:00.000Z",
      userId: 1,
      running: false,
      mode: "full",
      whole: true,
    });
    tab.favs.addFavs(site.slice(0, PAGE));
    tab.menu.resolveFavoritesHref();
    expect(tab.favs.isFavoritesListWhole()).toBe(false);

    await syncIn(tab);
    expect(site.every((id) => tab.favs.isFav(id))).toBe(true);
    expect(tab.favs.isFavoritesListWhole()).toBe(true);
  });
});

describe("the sets of tags of the Upload page in two tabs", () => {
  it("keeps a set made in another tab when one is typed in here", async () => {
    const old = await openTab();
    old.tagSets.writeTagSets([{ name: "A", tags: "cat" }]);
    const { h, render } = await import("preact");
    const { act } = await import("preact/test-utils");
    const { UploadSetsSection } = await import("../src/pages/upload-sets-section");
    const host = document.createElement("div");
    document.body.append(host);
    act(() => { render(h(UploadSetsSection, {}), host); });
    const field = host.querySelector("input");
    if (field === null) {
      throw new Error("no field");
    }

    // Another tab puts a set before the one that is open here, and one after.
    const other = await openTab();
    other.tagSets.writeTagSets([
      { name: "First", tags: "x" },
      { name: "A", tags: "cat" },
      { name: "Last", tags: "y" },
    ]);
    const type = (value: string): void => {
      act(() => {
        field.value = value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    type("A2");
    type("A23");

    expect((await openTab()).tagSets.readTagSets().map((set) => set.name)).toEqual([
      "First",
      "A23",
      "Last",
    ]);
    act(() => { render(null, host); });
  });
});
