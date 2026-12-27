import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AI_SCOPE_FEED,
  AI_SCOPE_POSTS,
  apiQueryIn,
  hasAiTag,
  setAiHiddenEverywhere,
  setAiHiddenIn,
  withSiteAiFilter,
} from "../../src/features/ai-scope";
import { DownloadControls } from "../../src/features/downloads/search-controls";
import { resetDownloadsState } from "../../src/features/downloads/queue";
import { postActionsFeature } from "../../src/features/post-actions";
import { readSiteAiFilter, writeSiteAiFilter } from "../../src/site/ai-filter";
import { resetApiPace } from "../../src/site/api";
import { setApiCredentials } from "../../src/storage/api-credentials";
import { clearStorageCache } from "../../src/storage/store";

/** AI posts hidden: what the downloads and the related posts ask the site for. */

const memory = new Map<string, unknown>();

function buttonsNamed(name: string): HTMLButtonElement[] {
  return [...document.querySelectorAll("button")].filter(
    (button) => button.textContent?.trim() === name,
  );
}

beforeEach(() => {
  memory.clear();
  clearStorageCache();
  resetApiPace();
  resetDownloadsState();
  document.body.innerHTML = "";
  vi.stubGlobal("GM_getValue", (key: string, fallback?: unknown): unknown =>
    memory.has(key) ? memory.get(key) : fallback,
  );
  vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
    memory.set(key, value);
  });
  writeSiteAiFilter(false);
});

afterEach(() => {
  resetDownloadsState();
  document.cookie = "filter_ai=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  window.history.replaceState(null, "", "/");
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("Download results", () => {
  /** The search the API is asked for after "Download results" and "Download". */
  async function askedFor(tags: string): Promise<{ readonly tags: string; readonly said: string }> {
    window.history.replaceState(
      null,
      "",
      `/index.php?page=post&s=list&tags=${encodeURIComponent(tags)}`,
    );
    setApiCredentials("42", "key");
    const asked: string[] = [];
    vi.stubGlobal("GM_download", vi.fn());
    vi.stubGlobal(
      "GM_xmlhttpRequest",
      (details: { url: string; onload: (answer: { status: number; responseText: string }) => void }) => {
        asked.push(new URL(details.url).searchParams.get("tags") ?? "");
        details.onload({ status: 200, responseText: "[]" });
      },
    );
    const root = document.createElement("div");
    document.body.append(root);
    await act(async () => {
      render(<DownloadControls />, root);
    });
    await act(async () => {
      buttonsNamed("Download results")[0]?.click();
    });
    const said = document.querySelector('[role="dialog"]')?.textContent ?? "";
    await act(async () => {
      buttonsNamed("Download")[0]?.click();
    });
    await vi.waitFor(() => {
      expect(asked).toHaveLength(1);
    });
    render(null, root);
    return { tags: asked[0] ?? "", said };
  }

  it("leaves AI posts out where the list hides them, and says so", async () => {
    setAiHiddenIn(AI_SCOPE_POSTS, true);
    const { tags, said } = await askedFor("( cat ~ dog ) solo");
    expect(tags).toBe("( cat ~ dog ) solo -ai_generated");
    expect(said).toContain("AI posts are left out");
  });

  it("asks for the search as it is where they are shown", async () => {
    setAiHiddenIn(AI_SCOPE_FEED, true);
    const { tags, said } = await askedFor("cat solo");
    expect(tags).toBe("cat solo");
    expect(said).not.toContain("AI posts");
  });

  it("follows the setting for everywhere, and does not say the tag twice", () => {
    setAiHiddenEverywhere(true);
    expect(apiQueryIn(AI_SCOPE_POSTS, "cat")).toBe("cat -ai_generated");
    expect(apiQueryIn(AI_SCOPE_POSTS, "-ai_generated cat")).toBe("-ai_generated cat");
  });
});

describe("Related posts", () => {
  it("are asked for by the choice of Posts, whatever the last list has left", async () => {
    setAiHiddenIn(AI_SCOPE_POSTS, true);
    // The post was opened from a part where AI posts are shown.
    writeSiteAiFilter(false);
    document.body.innerHTML = `<ul id="tag-sidebar">
      <li class="tag-type-character tag"><a href="index.php?page=post&amp;s=list&amp;tags=jessica_rabbit">jessica rabbit</a> <span class="tag-count">9000</span></li>
      <li class="tag-type-general tag"><a href="index.php?page=post&amp;s=list&amp;tags=red_dress">red dress</a> <span class="tag-count">3000</span></li>
      <li class="tag-type-general tag"><a href="index.php?page=post&amp;s=list&amp;tags=fairy">fairy</a> <span class="tag-count">900</span></li></ul>
      <div id="post-view"><div id="right-col"><div class="flexi"><div><img id="image" src="a.jpg"></div></div></div></div>`;
    const during: (boolean | null)[] = [];
    vi.stubGlobal("fetch", async () => {
      during.push(readSiteAiFilter());
      return Promise.resolve({ ok: true, status: 200, text: async () => Promise.resolve("<p></p>") });
    });
    await act(async () => {
      postActionsFeature.mount({
        pageKind: "post",
        search: "?page=post&s=view&id=42",
        getState: <T,>(parse: (raw: unknown) => T): T => parse(undefined),
        setState: (): void => {},
      });
    });
    const tab = [...document.querySelectorAll('[role="tab"]')].find((item) =>
      item.textContent?.includes("Related posts"),
    );
    if (!(tab instanceof HTMLElement)) {
      throw new Error("no tab of related posts");
    }
    await act(async () => {
      tab.click();
    });
    await vi.waitFor(() => {
      expect(during.length).toBeGreaterThan(0);
    });
    expect(during[0]).toBe(true);
    await vi.waitFor(() => {
      expect(readSiteAiFilter()).toBe(false);
    });
  });

  it("knows an AI post among the favorites by its tag", () => {
    expect(hasAiTag("cat AI_generated solo")).toBe(true);
    expect(hasAiTag("not_ai_generated_at_all solo")).toBe(false);
  });
});

describe("two requests with the switch moved at once", () => {
  it("wait for each other, and the switch ends as it was", async () => {
    setAiHiddenIn(AI_SCOPE_FEED, true);
    let answerFeed: () => void = () => {};
    const seen: (boolean | null)[] = [];
    const feed = withSiteAiFilter(AI_SCOPE_FEED, async () => {
      seen.push(readSiteAiFilter());
      await new Promise<void>((resolve) => {
        answerFeed = resolve;
      });
    });
    const posts = withSiteAiFilter(AI_SCOPE_POSTS, async () => {
      seen.push(readSiteAiFilter());
      return Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(seen).toEqual([true]);
    });
    answerFeed();
    await Promise.all([feed, posts]);
    expect(seen).toEqual([true, false]);
    expect(readSiteAiFilter()).toBe(false);
  });

  it("go on after one that failed", async () => {
    await expect(
      withSiteAiFilter(AI_SCOPE_POSTS, () => Promise.reject(new Error("offline"))),
    ).rejects.toThrow("offline");
    await expect(withSiteAiFilter(AI_SCOPE_POSTS, () => Promise.resolve(1))).resolves.toBe(1);
  });
});
