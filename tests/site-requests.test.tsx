import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installSharedStorage, openTab, type Tab } from "./tabs";

/** What is asked of the site when two tabs work, or when the user has stopped. */

const USER_ID = 7;
const PAGE = 50;
const MENU = `<ul id="navbar"><li id="my-favorites-container"><a href="index.php?page=favorites&amp;s=view&amp;id=${String(USER_ID)}">My Favorites</a></li></ul>`;

beforeEach(() => {
  installSharedStorage();
  window.sessionStorage.clear();
  document.body.replaceChildren();
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Sync favorites", () => {
  let count = 0;
  let status = 200;
  let asked: number[] = [];

  function favoritesPage(pid: number): string {
    const cells = Array.from({ length: Math.min(PAGE, Math.max(0, count - pid)) }, (_, index) => {
      const id = String(10_000 - pid - index);
      return `<span class="thumb"><a id="p${id}" href="#"><img title="a"></a></span>`;
    }).join("");
    const last = Math.max(0, Math.floor((count - 1) / PAGE) * PAGE);
    const link = (to: number, name: string): string =>
      `<a href="#" name="${name}" onclick="document.location='?page=favorites&amp;s=view&amp;id=7&amp;pid=${String(to)}'">x</a>`;
    const more = pid < last ? link(pid + PAGE, "next") + link(last, "lastpage") : "";
    return `<body><div class="image-list">${cells}</div><div id="paginator"><b>1</b>${more}</div></body>`;
  }

  beforeEach(() => {
    count = 300;
    status = 200;
    asked = [];
    document.body.innerHTML = MENU;
    vi.stubGlobal("fetch", (url: string) => {
      const pid = Number(new URL(url, "https://rule34.xxx").searchParams.get("pid"));
      asked.push(pid);
      return Promise.resolve(new Response(status === 200 ? favoritesPage(pid) : "", { status }));
    });
  });

  const sync = (tab: Tab): ReturnType<Tab["sync"]["runFavoritesSync"]> =>
    tab.sync.runFavoritesSync({
      signal: new AbortController().signal,
      onProgress: () => {},
      mode: "full",
    });

  it("does not run in two tabs at once, and says so in the second", async () => {
    const first = sync(await openTab());
    await vi.advanceTimersByTimeAsync(2000);
    const second = await openTab();
    await expect(sync(second)).resolves.toEqual({
      status: "error",
      message: second.sync.FAVORITES_SYNC_ERROR_BUSY,
    });
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await first).status).toBe("completed");
    expect(asked).toEqual([0, 50, 100, 150, 200, 250]);

    // The lock is given back with the end of the run.
    const again = sync(second);
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await again).status).toBe("completed");
  });

  it("is not taken over by a page opened while it waits after a refusal", async () => {
    status = 429;
    void sync(await openTab());
    await vi.advanceTimersByTimeAsync(24_000);
    const before = asked.length;
    const opened = await openTab();
    const resumed = opened.syncRunner.resumeFavoritesSyncIfStale();
    await vi.advanceTimersByTimeAsync(5000);
    await resumed;
    expect(asked).toHaveLength(before);
  });

  it("does not ask again on every page opened, when the site answers with no favorites", async () => {
    count = 0;
    const run = sync(await openTab());
    await vi.advanceTimersByTimeAsync(1000);
    expect((await run).status).toBe("error");
    expect(asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(20_000);
    const resumed = (await openTab()).syncRunner.resumeFavoritesSyncIfStale();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await resumed).toBe(false);
    expect(asked).toHaveLength(1);
  });
});

describe("downloads", () => {
  let apiAsked: number[] = [];
  let filesAsked = 0;

  function stub(answer: number, fileFails = false): void {
    apiAsked = [];
    filesAsked = 0;
    GM_setValue("ruledesk-web.api", { userId: "42", apiKey: "key" });
    vi.stubGlobal(
      "GM_xmlhttpRequest",
      (details: { url: string; onload: (response: { status: number; responseText: string }) => void }) => {
        apiAsked.push(Date.now());
        const id = Number(new URL(details.url).searchParams.get("id") ?? "1");
        const body = JSON.stringify([{ id, file_url: "https://wimg.rule34.xxx//images/1/a.png" }]);
        queueMicrotask(() => {
          details.onload({ status: answer, responseText: body });
        });
      },
    );
    vi.stubGlobal(
      "GM_download",
      (details: { onload: () => void; onerror: (error: { error: string }) => void }) => {
        filesAsked += 1;
        window.setTimeout(() => {
          if (fileFails) {
            details.onerror({ error: "x" });
          } else {
            details.onload();
          }
        }, 10);
      },
    );
  }

  const ids = (length: number): number[] => Array.from({ length }, (_, index) => index + 1);

  it("keep one pace of the key in two tabs", async () => {
    stub(200);
    const first = await openTab();
    const second = await openTab();
    void first.downloads.startDownload("A", { kind: "ids", ids: ids(200) });
    await vi.advanceTimersByTimeAsync(300);
    void second.downloads.startDownload("B", { kind: "ids", ids: ids(200) });
    await vi.advanceTimersByTimeAsync(5000);
    const before = apiAsked.length;
    await vi.advanceTimersByTimeAsync(60_000);
    const inMinute = apiAsked.length - before;
    expect(inMinute).toBeLessThanOrEqual(60);
    expect(inMinute).toBeGreaterThan(50);
    const gaps = apiAsked.slice(1).map((at, index) => at - (apiAsked[index] ?? 0));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(1100);
  });

  it("ask the API no more after Cancel during the wait for the limit", async () => {
    stub(429);
    const { downloads } = await openTab();
    void downloads.startDownload("A", { kind: "query", tags: "cat" });
    await vi.advanceTimersByTimeAsync(1000);
    downloads.cancelDownload();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(apiAsked).toHaveLength(1);
  });

  it("do not ask for a file again after Cancel during the wait before the retry", async () => {
    stub(200, true);
    const { downloads } = await openTab();
    void downloads.startDownload("A", { kind: "ids", ids: [1, 2] });
    await vi.advanceTimersByTimeAsync(4000);
    expect(filesAsked).toBe(1);
    downloads.cancelDownload();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(filesAsked).toBe(1);
    expect(downloads.getDownloadState().phase).toBe("idle");
  });
});

describe("the kinds of tags", () => {
  it("are not asked for words still being typed", async () => {
    vi.resetModules();
    const asked: string[] = [];
    vi.stubGlobal("fetch", (url: string | URL) => {
      asked.push(new URL(String(url)).searchParams.get("q") ?? "");
      return Promise.resolve(new Response("[]"));
    });
    const { h, render } = await import("preact");
    const { useTagKindLookup } = await import("../src/ui/use-tag-kinds");
    const Chips = (props: { readonly tags: readonly string[] }): null => {
      useTagKindLookup(props.tags);
      return null;
    };
    const host = document.createElement("div");
    const field = document.createElement("input");
    document.body.append(host, field);
    field.focus();
    const type = async (text: string, wait: number): Promise<void> => {
      field.value = text;
      act(() => { render(h(Chips, { tags: text.split(" ").filter(Boolean) }), host); });
      await act(async () => { await vi.advanceTimersByTimeAsync(wait); });
    };

    for (const text of ["cat zo", "cat zoo", "cat zoot"]) {
      await type(text, 150);
    }
    expect(asked).toEqual([]);
    // A long stop in the middle of a word: the finished word is asked about, this one is not.
    await type("cat zooto", 5000);
    expect(asked).toEqual(["cat"]);
    await type("cat zootopia ", 5000);
    expect(asked).toEqual(["cat", "zootopia"]);
    await type("cat zootopia fox", 5000);
    field.blur();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(asked).toEqual(["cat", "zootopia", "fox"]);
    act(() => { render(null, host); });
  });
});

describe("other runs", () => {
  it("Refresh does not ask about someone unfollowed while it was on", async () => {
    const { store } = await openTab();
    const snapshots = await import("../src/site/artist-snapshot");
    const fetchMock = vi
      .spyOn(snapshots, "fetchArtistSnapshot")
      .mockResolvedValue({ cover: [], postCount: null, lastPostId: 1 });
    const { createFollowingPage } = await import("../src/pages/following-page");
    const actInTab = (await import("preact/test-utils")).act;
    store.addArtists(["aa", "bb", "cc"]);
    await actInTab(() => { document.body.append(createFollowingPage()); });
    const refresh = (): HTMLButtonElement[] =>
      [...document.querySelectorAll("button")].filter((item) => item.textContent?.trim() === "Refresh");
    await actInTab(() => { refresh()[0]?.click(); });
    await actInTab(() => { refresh().at(-1)?.click(); });
    await actInTab(async () => { await vi.advanceTimersByTimeAsync(100); });
    store.removeArtist("bb");
    await actInTab(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(fetchMock.mock.calls.map(([tag]) => tag)).toEqual(["aa", "cc"]);
  });

  it("Check for new asks nothing more after Cancel during its wait", async () => {
    vi.resetModules();
    const { store } = await openTab();
    const nextPage = await import("../src/site/next-page");
    const fetchMock = vi.spyOn(nextPage, "fetchNextPage").mockRejectedValue(new Error("HTTP 429"));
    const { runCollectionsCheck } = await import("../src/pages/collections-check");
    const dogs = store.createDynamicCollection("Dogs", "dog");
    let cancelled = false;
    const run = runCollectionsCheck([dogs], () => {}, () => cancelled);
    await vi.advanceTimersByTimeAsync(100);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    cancelled = true;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await run).toEqual({ ok: true, checked: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("the profile is read once when Statistics is opened twice in a row", async () => {
    vi.resetModules();
    const fetchMock = vi.fn(() => Promise.resolve(new Response("", { status: 500 })));
    vi.stubGlobal("fetch", fetchMock);
    const { refreshProfileStats } = await import("../src/site/profile");
    const both = Promise.allSettled([refreshProfileStats(), refreshProfileStats()]);
    await vi.advanceTimersByTimeAsync(100);
    expect((await both).map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // A failed reading does not stand in the way of the next one.
    await expect(refreshProfileStats()).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
