import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { STORAGE_KEY } from "../src/config/constants";
import { playlistBarFeature } from "../src/features/playlist-bar";
import { collectionDetailHash } from "../src/pages/constants";
import { createCollectionsPage } from "../src/pages/collections-page";
import { hideRdwPage, showRdwPage } from "../src/pages/host";
import {
  buildBackupFile,
  importBackupJson,
  IMPORT_MODE_MERGE,
  IMPORT_MODE_REPLACE,
  serializeBackupFile,
} from "../src/storage/backup";
import { readCountMirror, readCoverMirror } from "../src/storage/cover-mirror";
import { StorageSchema, createDefaultStorage, type StorageData } from "../src/storage/schema";
import {
  addPostToCollection,
  clearStorageCache,
  createDynamicCollection,
  createPlaylist,
  getCollectionOrder,
  removePostsFromCollection,
  restorePosts,
  save,
  setCollectionGroup,
  setDynamicCover,
  setDynamicPostCount,
  shuffleCollection,
  updateDynamicQuery,
} from "../src/storage/store";
import { BulkCollectionDialog } from "../src/ui/bulk-collection-dialog";
import { CollectionPicker } from "../src/ui/collection-picker";
import { cleanupKit, fireClick, flushEffects, renderKit } from "./kit/render";

const NAME_TAKEN = "A collection with this name already exists.";
const memory = new Map<string, unknown>();

function stored(): StorageData {
  return StorageSchema.parse(structuredClone(memory.get(STORAGE_KEY)));
}

function names(): string[] {
  return stored().collections.map((item) => item.name);
}

/** A write of another tab: the storage changes, what this page has read does not. */
function otherTab(change: (data: StorageData) => void): void {
  const data = stored();
  change(data);
  memory.set(STORAGE_KEY, data);
}

function button(root: ParentNode, text: string): HTMLButtonElement {
  const found = [...root.querySelectorAll("button")].find(
    (item) => item.textContent?.trim() === text,
  );
  if (found === undefined) {
    throw new Error(`no button ${text}`);
  }
  return found;
}

function type(input: Element | null, value: string): void {
  if (!(input instanceof HTMLInputElement)) {
    throw new Error("no input");
  }
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function submit(input: Element | null): void {
  act(() => {
    input
      ?.closest("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

function comeBack(): void {
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

async function openPage(route: Parameters<typeof showRdwPage>[0]): Promise<ShadowRoot> {
  const header = document.createElement("div");
  header.id = "header";
  document.body.append(header);
  await act(async () => {
    await showRdwPage(route, header);
  });
  await flushEffects();
  const shadow = document.getElementById("rdw-page-root")?.shadowRoot;
  if (shadow === null || shadow === undefined) {
    throw new Error("no page");
  }
  return shadow;
}

beforeEach(() => {
  memory.clear();
  clearStorageCache();
  localStorage.clear();
  document.body.replaceChildren();
  vi.stubGlobal("GM_getValue", (key: string, fallback?: unknown): unknown =>
    memory.has(key) ? structuredClone(memory.get(key)) : fallback,
  );
  vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
    memory.set(key, structuredClone(value));
  });
  save(createDefaultStorage());
});

afterEach(() => {
  act(() => {
    hideRdwPage();
  });
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("Rename and a name that is taken", () => {
  it("the page of a collection refuses it with the message of the creation", async () => {
    createDynamicCollection("Cats", "cat");
    const dogs = createPlaylist("Dogs");
    const page = await openPage({ kind: "collection", collectionId: dogs.id });
    fireClick(button(page, "Rename"));
    const input = page.querySelector("#rdw-collection-rename-name");
    type(input, " cats ");
    submit(input);
    expect(names()).toEqual(["Cats", "Dogs"]);
    expect(page.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe(NAME_TAKEN);

    type(input, "DOGS");
    expect(page.querySelector('[role="alert"]')).toBeNull();
    submit(input);
    expect(names()).toEqual(["Cats", "DOGS"]);
    expect(page.querySelector('[role="dialog"]')).toBeNull();
  });

  it("the bar over a saved search refuses it too", () => {
    createPlaylist("Cats");
    const dogs = createDynamicCollection("Dogs", "dog");
    const content = document.createElement("div");
    content.id = "content";
    content.innerHTML = '<div class="image-list"></div>';
    document.body.append(content);
    window.history.replaceState(null, "", `/index.php?page=post&s=list&tags=dog#rdw-dc=${dogs.id}`);
    act(() => {
      playlistBarFeature.mount({
        pageKind: "list",
        search: window.location.search,
        getState: (parse) => parse(undefined),
        setState: () => {},
      });
    });
    fireClick(button(document, "Rename"));
    const input = document.querySelector('[role="dialog"] input');
    type(input, "cats");
    submit(input);
    expect(names()).toEqual(["Cats", "Dogs"]);
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe(NAME_TAKEN);

    type(input, "dogs");
    submit(input);
    expect(names()).toEqual(["Cats", "dogs"]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe("the Collections page", () => {
  it("puts a collection made in an open group into that group, where it is seen", () => {
    const first = createPlaylist("A");
    setCollectionGroup([first.id], "Walls");
    const root = createCollectionsPage();
    document.body.append(root);
    const tab = [...root.querySelectorAll('[role="tab"]')].find((item) =>
      item.textContent?.startsWith("Walls"),
    );
    if (tab === undefined) {
      throw new Error("no tab");
    }
    fireClick(tab);
    fireClick(button(root, "New"));
    const input = root.querySelector("#rdw-collection-name");
    type(input, "B");
    submit(input);
    expect(stored().collections.map((item) => item.group)).toEqual(["Walls", "Walls"]);
    expect(root.querySelectorAll("a.rdw-collection-card")).toHaveLength(2);
  });

  it("shows what another tab saved when it is opened and when the user comes back to it", async () => {
    createPlaylist("Mine");
    otherTab((data) => {
      data.collections.push({ id: "x", name: "Peer", tags: [], kind: "posts", postIds: [1] });
    });
    const page = await openPage("collections");
    expect(page.querySelectorAll("a.rdw-collection-card")).toHaveLength(2);
    otherTab((data) => {
      data.collections = [];
    });
    comeBack();
    expect(page.querySelectorAll("a.rdw-collection-card")).toHaveLength(0);
  });

  it("the page of one collection does the same", async () => {
    const mine = createPlaylist("Mine");
    addPostToCollection(mine.id, 1);
    window.history.replaceState(null, "", collectionDetailHash(mine.id));
    otherTab((data) => {
      data.collections[0]!.postIds = [1, 2];
    });
    const page = await openPage({ kind: "collection", collectionId: mine.id });
    expect(page.querySelectorAll(".rdw-collection-grid a")).toHaveLength(2);
    otherTab((data) => {
      data.collections[0]!.postIds = [2];
    });
    comeBack();
    expect(page.querySelectorAll(".rdw-collection-grid a")).toHaveLength(1);
  });
});

describe("adding to a collection deleted in another tab", () => {
  it("the picker of a post says so and drops the row", () => {
    createPlaylist("Gone");
    const host = renderKit(<CollectionPicker postId={1} readThumbUrl={() => null} />);
    otherTab((data) => {
      data.collections = [];
    });
    fireClick(host.querySelector('[role="menuitemcheckbox"]')!);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("deleted in another tab");
    expect(host.querySelector('[role="menuitemcheckbox"]')).toBeNull();
    cleanupKit(host);
  });

  it("the dialog for several posts says so and stays open", () => {
    createPlaylist("Gone");
    const done = vi.fn();
    const close = vi.fn();
    const host = renderKit(
      <BulkCollectionDialog open posts={[{ id: 1 }]} onClose={close} onDone={done} />,
    );
    otherTab((data) => {
      data.collections = [];
    });
    fireClick(document.querySelector("button.rdw-bulk-collection-item")!);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("deleted in another tab");
    expect(document.querySelector("button.rdw-bulk-collection-item")).toBeNull();
    expect(done).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    cleanupKit(host);
  });
});

describe("Undo in a shuffled collection", () => {
  it("puts a post added after the shuffle back where it was", () => {
    const { id } = createPlaylist("A");
    for (const post of [1, 2, 3]) {
      addPostToCollection(id, post);
    }
    shuffleCollection(id);
    addPostToCollection(id, 4);
    addPostToCollection(id, 5);
    const before = getCollectionOrder(id);
    const snapshot = removePostsFromCollection(id, [5]);
    if (snapshot === null) {
      throw new Error("no snapshot");
    }
    restorePosts(snapshot);
    expect(getCollectionOrder(id)).toEqual(before);
  });
});

describe("an import that changes the query of a saved search", () => {
  it.each([IMPORT_MODE_MERGE, IMPORT_MODE_REPLACE])(
    "%s drops the cover and the count of the former query and keeps the others",
    async (mode) => {
      const changed = createDynamicCollection("Changed", "cat");
      const same = createDynamicCollection("Same", "fox");
      const file = serializeBackupFile(
        await buildBackupFile({ includeFavorites: false, includeBackground: false }),
      );
      updateDynamicQuery(changed.id, "dog");
      for (const id of [changed.id, same.id]) {
        setDynamicCover(id, ["https://wimg.rule34.xxx/thumbnails/1/thumbnail_a.jpg"]);
        setDynamicPostCount(id, { value: 7, exact: true });
      }
      expect((await importBackupJson(file, mode)).ok).toBe(true);
      expect(readCoverMirror(changed.id)).toBeNull();
      expect(readCountMirror(changed.id)).toBeNull();
      expect(readCoverMirror(same.id)).toHaveLength(1);
      expect(readCountMirror(same.id)?.value).toBe(7);
    },
  );
});
