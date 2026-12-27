import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { feedFeature, resetFeedRuntimeState } from "../../src/features/feed";
import { resetArtistSnapshotsState } from "../../src/features/artist-snapshots";
import { buildUpdatesSearchUrl } from "../../src/search/query";
import { fetchNextPage } from "../../src/site/next-page";
import { clearArtistsMirror } from "../../src/storage/artists-mirror";
import { createDefaultStorage } from "../../src/storage/schema";
import { clearStorageCache, save } from "../../src/storage/store";

vi.mock("../../src/site/next-page", () => ({ fetchNextPage: vi.fn() }));

function thumb(id: number): HTMLElement {
  const node = document.createElement("span");
  node.className = "thumb";
  node.id = `s${String(id)}`;
  return node;
}

function shownIds(): string[] {
  return [...document.querySelectorAll(".image-list span.thumb")].map((node) => node.id);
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
  const data = createDefaultStorage();
  data.artists = ["a_one", "b_two", "c_three", "d_four"].map((tag) => ({ tag, addedAt: 1 }));
  data.settings = { gridFavButtons: true, updatesGroupSize: 2 };
  save(data);
  document.body.innerHTML = '<ul><li><a href="#">Posts</a></li></ul><div class="image-list"></div>';
  document.querySelector(".image-list")?.append(thumb(3), thumb(90), thumb(41));
  vi.mocked(fetchNextPage).mockReset();
  vi.mocked(fetchNextPage).mockResolvedValue({
    thumbs: [thumb(7), thumb(90), thumb(80), thumb(1)],
    nextUrl: null,
  });
});

afterEach(() => {
  resetFeedRuntimeState();
  resetArtistSnapshotsState();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.body.className = "";
});

async function open(tags: string): Promise<void> {
  feedFeature.mount({
    pageKind: "list",
    search: `?page=post&s=list&tags=${encodeURIComponent(tags)}`,
    getState: (parse) => parse(undefined),
    setState: () => {},
  });
  await vi.waitFor(() => {
    expect(document.querySelector(".rdw-feed-merge-status")?.textContent).toBe("End of feed");
  });
}

it("Random asks every group in random order and mixes them as they came", async () => {
  await open("( a_one ~ b_two ) sort:random");
  expect(fetchNextPage).toHaveBeenCalledWith(
    buildUpdatesSearchUrl("( c_three ~ d_four ) sort:random"),
  );
  expect(shownIds()).toEqual(["s3", "s7", "s90", "s41", "s80", "s1"]);
});

it("without Random the groups are still one list by date", async () => {
  await open("( a_one ~ b_two )");
  expect(fetchNextPage).toHaveBeenCalledWith(buildUpdatesSearchUrl("( c_three ~ d_four )"));
  expect(shownIds()).toEqual(["s90", "s80", "s41", "s7", "s3", "s1"]);
});
