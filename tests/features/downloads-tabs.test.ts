import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installSharedStorage, openTab, type Tab } from "../tabs";

/** The download manager in two tabs, and across a change of the page. */

type Queue = Tab["downloads"];
type FileRequest = {
  readonly name: string;
  readonly onload: () => void;
  readonly onerror: (error: { error: string }) => void;
};

const FILE_MS = 1000;
const JOB_KEY = "ruledesk-web.downloads";
const RUNNING_KEY = "ruledesk-web.downloads.running";

let saved: string[] = [];
let asked: string[] = [];
/** Ids the API fails on, however often it is asked. */
let failing: number[] = [];

function range(from: number, length: number): number[] {
  return Array.from({ length }, (_, index) => from + index);
}

beforeEach(() => {
  installSharedStorage();
  window.sessionStorage.clear();
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  saved = [];
  asked = [];
  failing = [];
  GM_setValue("ruledesk-web.api", { userId: "42", apiKey: "key" });
  vi.stubGlobal("GM_download", (details: FileRequest) => {
    saved.push(details.name.replace(/^(.*)\/rule34-(\d+)\.png$/, "$1$2"));
    window.setTimeout(details.onload, FILE_MS);
  });
  vi.stubGlobal(
    "GM_xmlhttpRequest",
    (details: {
      url: string;
      onload: (response: { status: number; responseText: string }) => void;
      onerror: () => void;
    }) => {
      const id = new URL(details.url).searchParams.get("id") ?? "";
      asked.push(id);
      queueMicrotask(() => {
        if (failing.includes(Number(id))) {
          details.onerror();
          return;
        }
        const file = { id: Number(id), file_url: `https://wimg.rule34.xxx//images/1/${id}.png` };
        details.onload({ status: 200, responseText: JSON.stringify([file]) });
      });
    },
  );
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function open(): Promise<Queue> {
  const { downloads } = await openTab();
  downloads.restoreDownloads();
  return downloads;
}

/** Another tab: `sessionStorage` is each tab's own, and this one's is empty. */
async function openOther(): Promise<Queue> {
  const mark = window.sessionStorage.getItem(RUNNING_KEY);
  window.sessionStorage.clear();
  const downloads = await open();
  await vi.advanceTimersByTimeAsync(0);
  if (mark !== null) {
    window.sessionStorage.setItem(RUNNING_KEY, mark);
  }
  return downloads;
}

/** The tab goes to another page: the old one is gone, its lock too. */
async function changePage(old: Queue): Promise<Queue> {
  old.resetDownloadsState();
  await vi.advanceTimersByTimeAsync(0);
  return open();
}

const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const ids = (list: number[]): { kind: "ids"; ids: number[] } => ({ kind: "ids", ids: list });

describe("downloads in two tabs", () => {
  it("do not start a job over one at work in another tab", async () => {
    const other = await open();
    const first = await open();
    void first.startDownload("A", ids([1, 2, 3, 4]));
    await pass(6000);
    expect(first.getDownloadState().phase).toBe("running");

    void other.startDownload("B", ids([101, 102]));
    await pass(2000);
    expect(other.getDownloadState()).toMatchObject({
      phase: "error",
      message: other.BUSY_ELSEWHERE,
    });
    // Closing that message leaves the other tab's job alone.
    other.cancelDownload();
    await pass(20_000);
    expect(saved).toEqual(["A1", "A2", "A3", "A4"]);
    expect(first.getDownloadState().phase).toBe("done");

    void other.startDownload("B", ids([101, 102]));
    await pass(20_000);
    expect(saved.slice(4)).toEqual(["B101", "B102"]);
  });

  it("show a job that waits in place of starting another over it", async () => {
    const other = await open();
    const first = await open();
    void first.startDownload("A", ids([1, 2, 3]));
    await pass(4000);
    first.pauseDownload();
    await pass(5000);
    void other.startDownload("B", ids([101]));
    await pass(5000);
    expect(other.getDownloadState()).toMatchObject({ phase: "paused", label: "A", total: 3 });
    other.resumeDownload();
    await pass(20_000);
    expect(saved).toEqual(["A1", "A2", "A3"]);

    // The first tab learns of it from the storage and saves nothing again.
    first.resumeDownload();
    await pass(20_000);
    expect(first.getDownloadState().phase).toBe("idle");
    expect(saved).toHaveLength(3);
  });

  it("say that the job is at work elsewhere, do not take it over, and Cancel stops it there", async () => {
    const first = await open();
    void first.startDownload("A", ids([1, 2, 3, 4, 5, 6]));
    await pass(7500);
    const other = await openOther();
    expect(other.getDownloadState()).toMatchObject({
      phase: "paused",
      message: other.RUNNING_ELSEWHERE,
    });
    other.resumeDownload();
    await pass(1500);
    expect(other.getDownloadState().message).toBe(other.RUNNING_ELSEWHERE);
    expect(new Set(saved).size).toBe(saved.length);

    other.cancelDownload();
    const before = saved.length;
    await pass(20_000);
    expect(saved).toHaveLength(before);
    expect(first.getDownloadState().phase).toBe("idle");
    expect(GM_getValue(JOB_KEY)).toBeNull();
  });
});

describe("a download across pages and failures", () => {
  it("goes on looking files up on the next page, from about where it was", async () => {
    const first = await open();
    void first.startDownload("A", ids(range(1, 40)));
    await pass(30_000);
    expect(first.getDownloadState().phase).toBe("collecting");
    const before = asked.length;
    const next = await changePage(first);
    await pass(1500);
    expect(next.getDownloadState()).toMatchObject({ phase: "collecting", expected: 40 });
    await pass(120_000);
    expect(next.getDownloadState()).toMatchObject({ phase: "done", done: 40 });
    expect(saved).toEqual(range(1, 40).map((id) => `A${String(id)}`));
    // No more is asked again than what was found since it was last written down.
    expect(asked.length - 40).toBeLessThanOrEqual(10);
    expect(before).toBeGreaterThan(20);
  });

  it("keeps what was found when the API fails, and Resume goes on from there", async () => {
    failing = [9];
    const queue = await open();
    void queue.startDownload("A", ids(range(1, 10)));
    await pass(60_000);
    expect(queue.getDownloadState()).toMatchObject({
      phase: "paused",
      total: 8,
      message: "API request failed",
      lookingUp: true,
    });
    expect(asked.filter((id) => id === "9")).toHaveLength(2);

    failing = [];
    queue.resumeDownload();
    await pass(60_000);
    expect(saved).toEqual(range(1, 10).map((id) => `A${String(id)}`));
    expect(asked.filter((id) => id === "1")).toHaveLength(1);
  });

  it("does not save the file in flight twice after Pause and Resume, late or at once", async () => {
    const queue = await open();
    void queue.startDownload("A", ids([1, 2, 3]));
    await pass(3000);
    expect(saved).toEqual(["A1"]);
    queue.pauseDownload();
    await pass(10_000);
    expect(queue.getDownloadState()).toMatchObject({ phase: "paused", done: 1, message: "" });
    queue.resumeDownload();
    await pass(100);
    expect(saved).toEqual(["A1", "A2"]);
    queue.pauseDownload();
    await pass(100);
    queue.resumeDownload();
    await pass(20_000);
    expect(saved).toEqual(["A1", "A2", "A3"]);
    expect(queue.getDownloadState().phase).toBe("done");
  });

  it("remembers on the next page that it was the user who paused", async () => {
    const first = await open();
    void first.startDownload("A", ids([1, 2, 3]));
    await pass(3000);
    first.pauseDownload();
    await pass(5000);
    const next = await changePage(first);
    await pass(5000);
    expect(next.getDownloadState()).toMatchObject({ phase: "paused", done: 1, message: "" });
  });

  it("starts another job right after Cancel, with a file still on its way", async () => {
    const queue = await open();
    void queue.startDownload("A", ids([1, 2]));
    await pass(1500);
    queue.cancelDownload();
    void queue.startDownload("B", ids([5]));
    await pass(20_000);
    expect(saved).toEqual(["A1", "B5"]);
    expect(queue.getDownloadState()).toMatchObject({ phase: "done", label: "B", done: 1 });
  });
});
