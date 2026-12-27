import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  APPEARANCE_BACKGROUND_KEY,
  FAVS_STORAGE_KEY,
  STORAGE_BACKUP_KEY,
  STORAGE_KEY,
} from "../src/config/constants";
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  buildBackupFile,
  importBackupJson,
  IMPORT_MODE_MERGE,
  IMPORT_MODE_REPLACE,
  serializeBackupFile,
} from "../src/storage/backup";
import { saveBackground } from "../src/storage/background-store";
import { clearFavsCache, loadFavSet } from "../src/storage/favs";
import { createDefaultFavs, createDefaultStorage } from "../src/storage/schema";
import {
  addArtist,
  rememberArtistSnapshot,
  addCollection,
  addPostToCollection,
  clearStorageCache,
  createPlaylist,
  getCollectionOrder,
  load,
  save,
} from "../src/storage/store";

const memory = new Map<string, unknown>();

type StoreMap = Map<IDBValidKey, unknown>;
type DbStores = Map<string, StoreMap>;

const fakeDatabases = new Map<string, DbStores>();

function getOrCreateStore(dbName: string, storeName: string): StoreMap {
  let stores = fakeDatabases.get(dbName);
  if (stores === undefined) {
    stores = new Map();
    fakeDatabases.set(dbName, stores);
  }
  let store = stores.get(storeName);
  if (store === undefined) {
    store = new Map();
    stores.set(storeName, store);
  }
  return store;
}

function installFakeIndexedDb(): void {
  fakeDatabases.clear();

  class FakeRequest {
    result: unknown = undefined;
    error: DOMException | null = null;
    onsuccess: ((event: Event) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    onupgradeneeded: ((event: Event) => void) | null = null;

    succeed(value: unknown): void {
      this.result = value;
      queueMicrotask(() => {
        this.onsuccess?.(new Event("success"));
      });
    }

    fail(message: string): void {
      this.error = new DOMException(message);
      queueMicrotask(() => {
        this.onerror?.(new Event("error"));
      });
    }
  }

  class FakeTransaction {
    oncomplete: ((event: Event) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    error: DOMException | null = null;
    readonly #store: StoreMap;
    readonly #mode: IDBTransactionMode;
    #pending = 0;

    constructor(store: StoreMap, mode: IDBTransactionMode) {
      this.#store = store;
      this.#mode = mode;
    }

    objectStore(_name: string): {
      get: (key: IDBValidKey) => FakeRequest;
      put: (value: unknown, key: IDBValidKey) => FakeRequest;
      delete: (key: IDBValidKey) => FakeRequest;
    } {
      return {
        get: (key: IDBValidKey): FakeRequest => {
          const request = new FakeRequest();
          this.#pending += 1;
          queueMicrotask(() => {
            request.result = this.#store.get(key);
            request.onsuccess?.(new Event("success"));
            this.#pending -= 1;
            this.#maybeComplete();
          });
          return request;
        },
        put: (value: unknown, key: IDBValidKey): FakeRequest => {
          const request = new FakeRequest();
          if (this.#mode === "readonly") {
            request.fail("ReadonlyError");
            return request;
          }
          this.#pending += 1;
          queueMicrotask(() => {
            this.#store.set(key, value);
            request.onsuccess?.(new Event("success"));
            this.#pending -= 1;
            this.#maybeComplete();
          });
          return request;
        },
        delete: (key: IDBValidKey): FakeRequest => {
          const request = new FakeRequest();
          if (this.#mode === "readonly") {
            request.fail("ReadonlyError");
            return request;
          }
          this.#pending += 1;
          queueMicrotask(() => {
            this.#store.delete(key);
            request.onsuccess?.(new Event("success"));
            this.#pending -= 1;
            this.#maybeComplete();
          });
          return request;
        },
      };
    }

    #maybeComplete(): void {
      if (this.#pending === 0) {
        queueMicrotask(() => {
          this.oncomplete?.(new Event("complete"));
        });
      }
    }
  }

  class FakeDb {
    readonly objectStoreNames: { contains: (name: string) => boolean };
    readonly #dbName: string;
    readonly #stores: DbStores;

    constructor(dbName: string, stores: DbStores) {
      this.#dbName = dbName;
      this.#stores = stores;
      this.objectStoreNames = {
        contains: (name: string): boolean => this.#stores.has(name),
      };
    }

    createObjectStore(name: string): void {
      if (!this.#stores.has(name)) {
        this.#stores.set(name, new Map());
      }
    }

    transaction(storeName: string, mode: IDBTransactionMode): FakeTransaction {
      const store = getOrCreateStore(this.#dbName, storeName);
      return new FakeTransaction(store, mode);
    }

    close(): void {
      // no-op
    }
  }

  const indexedDB = {
    open(dbName: string, _version?: number): FakeRequest {
      const request = new FakeRequest();
      queueMicrotask(() => {
        let stores = fakeDatabases.get(dbName);
        const isNew = stores === undefined;
        if (stores === undefined) {
          stores = new Map();
          fakeDatabases.set(dbName, stores);
        }
        const db = new FakeDb(dbName, stores);
        if (isNew || !stores.has("background")) {
          request.result = db;
          request.onupgradeneeded?.(new Event("upgradeneeded"));
        }
        request.succeed(db);
      });
      return request;
    },
  };

  vi.stubGlobal("indexedDB", indexedDB);
}

function installGmMocks(): void {
  memory.clear();
  clearStorageCache();
  clearFavsCache();
  vi.stubGlobal(
    "GM_getValue",
    (key: string, defaultValue?: unknown): unknown => {
      if (!memory.has(key)) {
        return defaultValue;
      }
      return memory.get(key);
    },
  );
  vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
    memory.set(key, value);
  });
}

describe("backup export/import", () => {
  beforeEach(() => {
    installGmMocks();
    installFakeIndexedDb();
    save(createDefaultStorage());
    memory.set(FAVS_STORAGE_KEY, createDefaultFavs());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("roundtrips export then replace import", async () => {
    addArtist("nyx_x");
    addCollection("Cats", [{ tag: "cat", type: "include" }]);
    memory.set(FAVS_STORAGE_KEY, {
      version: 1,
      ids: [10, 20],
    });
    clearFavsCache();

    const file = await buildBackupFile({
      includeBackground: false,
      includeFavorites: true,
    });
    expect(file.format).toBe(BACKUP_FORMAT);
    expect(file.version).toBe(BACKUP_VERSION);
    expect(file.storage.artists.map((entry) => entry.tag)).toEqual(["nyx_x"]);
    expect(file.favs?.ids).toEqual([10, 20]);
    expect(file.background).toBeUndefined();

    save(createDefaultStorage());
    memory.set(FAVS_STORAGE_KEY, createDefaultFavs());
    clearStorageCache();
    clearFavsCache();

    const result = await importBackupJson(
      serializeBackupFile(file),
      IMPORT_MODE_REPLACE,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.summary).toEqual({
      artistCount: 1,
      collectionCount: 1,
      favCount: 2,
    });
    expect(load().artists.map((entry) => entry.tag)).toEqual(["nyx_x"]);
    expect(Array.from(loadFavSet()).sort((a, b) => a - b)).toEqual([10, 20]);
    expect(memory.has(STORAGE_BACKUP_KEY)).toBe(true);
  });

  it("omit favorites from export when includeFavorites is false", async () => {
    memory.set(FAVS_STORAGE_KEY, { version: 1, ids: [10, 20] });
    clearFavsCache();
    const file = await buildBackupFile({
      includeBackground: false,
      includeFavorites: false,
    });
    expect(file.favs).toBeUndefined();
    const serialized = serializeBackupFile(file);
    expect(serialized).not.toContain('"favs"');
  });

  it("import without favs leaves local fav set untouched", async () => {
    addArtist("keep_artist");
    memory.set(FAVS_STORAGE_KEY, { version: 1, ids: [99, 100] });
    clearFavsCache();

    const file = await buildBackupFile({
      includeBackground: false,
      includeFavorites: false,
    });
    file.storage = {
      ...createDefaultStorage(),
      artists: [{ tag: "from_file" }],
      marks: {
        "7": { fav: true, seen: true },
      },
    };

    const result = await importBackupJson(
      serializeBackupFile(file),
      IMPORT_MODE_REPLACE,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(Array.from(loadFavSet()).sort((a, b) => a - b)).toEqual([99, 100]);
    expect(result.summary.favCount).toBe(2);
    expect(load().artists.map((entry) => entry.tag)).toEqual(["from_file"]);
    expect(load().marks["7"]).toEqual({ seen: true });
    expect(memory.get(FAVS_STORAGE_KEY)).toEqual({
      version: 1,
      ids: [99, 100],
    });
  });

  it("carries artist covers and counts in the file, and a merge does not wipe known ones", async () => {
    addArtist("alpha");
    rememberArtistSnapshot("alpha", {
      cover: ["https://example.test/a.jpg"],
      postCount: { value: 12, exact: true },
      lastPostId: 40,
    });
    const file = await buildBackupFile({
      includeBackground: false,
      includeFavorites: false,
    });
    expect(file.storage.artists[0]?.cover).toEqual(["https://example.test/a.jpg"]);
    expect(file.storage.artists[0]?.postCount).toEqual({ value: 12, exact: true });

    // An older file knows the tag only: what is known here must stay.
    file.storage = { ...file.storage, artists: [{ tag: "alpha" }, { tag: "beta" }] };
    const result = await importBackupJson(serializeBackupFile(file), IMPORT_MODE_MERGE);

    expect(result.ok).toBe(true);
    const alpha = load().artists.find((entry) => entry.tag === "alpha");
    expect(alpha?.cover).toEqual(["https://example.test/a.jpg"]);
    expect(alpha?.postCount).toEqual({ value: 12, exact: true });
    expect(load().artists.map((entry) => entry.tag).sort()).toEqual(["alpha", "beta"]);
  });

  it("merge keeps existing artists and unions favs; settings come from file", async () => {
    addArtist("alpha");
    addCollection("Local", [{ tag: "dog", type: "include" }]);
    memory.set(FAVS_STORAGE_KEY, { version: 1, ids: [1] });
    clearFavsCache();

    const incoming = await buildBackupFile({
      includeBackground: false,
      includeFavorites: true,
    });
    incoming.storage = {
      ...incoming.storage,
      artists: [{ tag: "beta" }],
      collections: [
        {
          id: "from-file",
          name: "File search",
          tags: [{ tag: "bird", type: "include" }],
        },
      ],
      settings: {
        gridFavButtons: false,
        updatesGroupSize: 3,
      },
    };
    incoming.favs = { version: 1, ids: [2, 3] };

    const beforeArtists = load().artists.map((entry) => entry.tag);
    expect(beforeArtists).toEqual(["alpha"]);

    const result = await importBackupJson(
      serializeBackupFile(incoming),
      IMPORT_MODE_MERGE,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const tags = load().artists.map((entry) => entry.tag).sort();
    expect(tags).toEqual(["alpha", "beta"]);
    expect(load().collections.map((entry) => entry.name).sort()).toEqual([
      "File search",
      "Local",
    ]);
    expect(Array.from(loadFavSet()).sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(load().settings?.gridFavButtons).toBe(false);
    expect(load().settings?.updatesGroupSize).toBe(3);
  });

  it("merge keeps the posts of a custom collection from both sides, with the file's name and order", async () => {
    const thumb = (id: number): string => `https://rule34.xxx/thumbnails/1/thumbnail_${String(id)}.jpg`;
    const made = createPlaylist("In the file");
    addPostToCollection(made.id, 1, thumb(1));
    addPostToCollection(made.id, 2, thumb(2));
    const data = load();
    const target = data.collections[0];
    if (target === undefined) {
      throw new Error("no collection");
    }
    target.shuffledOrder = [2, 1];
    save(data);
    const file = serializeBackupFile(
      await buildBackupFile({ includeBackground: false, includeFavorites: false }),
    );

    // After the backup: a post is added, one is removed, and the name is changed.
    const later = load();
    const here = later.collections[0];
    if (here === undefined) {
      throw new Error("no collection");
    }
    here.name = "Here";
    here.postIds = [2, 3];
    here.shuffledOrder = null;
    here.thumbs = { "3": thumb(3) };
    save(later);

    expect((await importBackupJson(file, IMPORT_MODE_MERGE)).ok).toBe(true);
    clearStorageCache();
    const merged = load().collections;
    expect(merged).toHaveLength(1);
    expect(merged[0]?.name).toBe("In the file");
    expect(merged[0]?.postIds).toEqual([1, 2, 3]);
    expect(getCollectionOrder(made.id)).toEqual([2, 1, 3]);
    expect(merged[0]?.thumbs).toEqual({ "1": thumb(1), "2": thumb(2), "3": thumb(3) });

    // The same file again adds nothing; Replace takes the file as it is.
    await importBackupJson(file, IMPORT_MODE_MERGE);
    clearStorageCache();
    expect(load().collections[0]?.postIds).toEqual([1, 2, 3]);
    await importBackupJson(file, IMPORT_MODE_REPLACE);
    clearStorageCache();
    expect(load().collections[0]?.postIds).toEqual([1, 2]);
  });

  it("merge takes a saved search from the file as it is", async () => {
    const saved = { id: "d", name: "Cats", tags: [], kind: "search" as const, query: "cat" };
    const blank = createDefaultStorage();
    save({ ...blank, collections: [saved] });
    const file = serializeBackupFile(
      await buildBackupFile({ includeBackground: false, includeFavorites: false }),
    );
    save({ ...blank, collections: [{ ...saved, query: "dog" }] });
    await importBackupJson(file, IMPORT_MODE_MERGE);
    clearStorageCache();
    const merged = load().collections[0];
    expect(merged?.query).toBe("cat");
    expect(merged?.postIds).toBeUndefined();
  });

  it("corrupt file changes nothing", async () => {
    addArtist("keep_me");
    memory.set(FAVS_STORAGE_KEY, { version: 1, ids: [99] });
    clearFavsCache();
    const storageBefore = structuredClone(memory.get(STORAGE_KEY));
    const favsBefore = structuredClone(memory.get(FAVS_STORAGE_KEY));

    const result = await importBackupJson("{not-json", IMPORT_MODE_REPLACE);
    expect(result.ok).toBe(false);
    expect(memory.get(STORAGE_KEY)).toEqual(storageBefore);
    expect(memory.get(FAVS_STORAGE_KEY)).toEqual(favsBefore);
    expect(load().artists.map((entry) => entry.tag)).toEqual(["keep_me"]);
    expect(Array.from(loadFavSet())).toEqual([99]);

    const badShape = await importBackupJson(
      JSON.stringify({ format: "nope", version: 1 }),
      IMPORT_MODE_MERGE,
    );
    expect(badShape.ok).toBe(false);
    expect(load().artists.map((entry) => entry.tag)).toEqual(["keep_me"]);
  });

  it("includeBackground exports IDB background (migrating leftover GM)", async () => {
    await saveBackground("data:image/png;base64,abc");
    const withBg = await buildBackupFile({
      includeBackground: true,
      includeFavorites: false,
    });
    expect(withBg.background).toBe("data:image/png;base64,abc");
    const withoutBg = await buildBackupFile({
      includeBackground: false,
      includeFavorites: false,
    });
    expect(withoutBg.background).toBeUndefined();
  });

  it("includeBackground migrates GM APPEARANCE_BACKGROUND_KEY via loadBackground", async () => {
    memory.set(APPEARANCE_BACKGROUND_KEY, "data:image/png;base64,from-gm");
    const withBg = await buildBackupFile({
      includeBackground: true,
      includeFavorites: false,
    });
    expect(withBg.background).toBe("data:image/png;base64,from-gm");
    expect(memory.get(APPEARANCE_BACKGROUND_KEY)).toBe("");
  });

  it("replace import writes background into IDB and clears GM leftover", async () => {
    memory.set(APPEARANCE_BACKGROUND_KEY, "data:image/png;base64,old-gm");
    const file = await buildBackupFile({
      includeBackground: false,
      includeFavorites: false,
    });
    file.background = "data:image/png;base64,from-backup";

    const result = await importBackupJson(
      serializeBackupFile(file),
      IMPORT_MODE_REPLACE,
    );
    expect(result.ok).toBe(true);

    const reexported = await buildBackupFile({
      includeBackground: true,
      includeFavorites: false,
    });
    expect(reexported.background).toBe("data:image/png;base64,from-backup");
    expect(memory.get(APPEARANCE_BACKGROUND_KEY)).toBe("");
  });

  it("imports the data also when the background cannot be kept, and says so", async () => {
    const file = await buildBackupFile({ includeBackground: false, includeFavorites: false });
    file.background = "data:image/png;base64,from-backup";
    vi.stubGlobal("indexedDB", {
      open: (): never => {
        throw new Error("no space");
      },
    });
    const result = await importBackupJson(serializeBackupFile(file), IMPORT_MODE_REPLACE);
    expect(result).toMatchObject({ ok: true, summary: { backgroundError: "no space" } });
  });

  it("exports collection thumbs, shuffledOrder, and dynamic query", async () => {
    const posts = createPlaylist("Later");
    addPostToCollection(posts.id, 42, "https://wimg.rule34.xxx/thumbnails/1/thumbnail_ab.jpg?42");
    addCollection("Cats", [{ tag: "cat", type: "include" }]);

    const file = await buildBackupFile({
      includeBackground: false,
      includeFavorites: false,
    });
    const exportedPosts = file.storage.collections.find((entry) => entry.id === posts.id);
    expect(exportedPosts?.postIds).toEqual([42]);
    expect(exportedPosts?.thumbs).toEqual({
      "42": "https://wimg.rule34.xxx/thumbnails/1/thumbnail_ab.jpg?42",
    });
    expect(exportedPosts?.shuffledOrder).toBeNull();
    const serialized = serializeBackupFile(file);
    expect(serialized).toContain("\"thumbs\"");
    expect(serialized).toContain("\"shuffledOrder\"");
  });

  it("imports a backup written before thumbs, shuffledOrder, and query existed", async () => {
    const legacy = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: "2026-01-01T00:00:00.000Z",
      storage: {
        version: 1,
        collections: [
          {
            id: "legacy-search",
            name: "Cats",
            tags: [{ tag: "cat", type: "include" }],
          },
          {
            id: "legacy-posts",
            name: "Later",
            tags: [],
            kind: "posts",
            postIds: [4, 5],
          },
        ],
        artists: [],
        marks: {},
      },
    };

    const result = await importBackupJson(
      JSON.stringify(legacy),
      IMPORT_MODE_REPLACE,
    );
    expect(result.ok).toBe(true);
    const collections = load().collections;
    expect(collections.find((entry) => entry.id === "legacy-search")).toEqual({
      id: "legacy-search",
      name: "Cats",
      tags: [{ tag: "cat", type: "include" }],
    });
    expect(collections.find((entry) => entry.id === "legacy-posts")).toEqual({
      id: "legacy-posts",
      name: "Later",
      tags: [],
      kind: "posts",
      postIds: [4, 5],
      thumbs: {},
      shuffledOrder: null,
    });
  });

  it("takes from a file neither the run of the sync, nor a background that is an address", async () => {
    const file = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: "2026-11-19T00:00:00.000Z",
      storage: {
        ...createDefaultStorage(),
        settings: {
          ...createDefaultStorage().settings,
          appearance: {
            theme: "custom",
            custom: { base: "dark", backgroundImage: "https://evil.example/p.png" },
          },
        },
      },
      favs: {
        version: createDefaultFavs().version,
        ids: [7],
        sync: { nextPid: 0, lastPid: 0, startedAt: "x", running: true, mode: "full", userId: 99 },
      },
    };
    for (const mode of [IMPORT_MODE_MERGE, IMPORT_MODE_REPLACE]) {
      const result = await importBackupJson(JSON.stringify(file), mode);
      expect(result.ok, mode).toBe(true);
      expect(loadFavSet().has(7), mode).toBe(true);
      // The next page would have walked all the favorites by itself.
      expect(JSON.stringify(memory.get(FAVS_STORAGE_KEY)), mode).not.toContain("running");
      expect(load().settings?.appearance?.custom, mode).toEqual({ base: "dark" });
    }

    // A picture on the site, or the picture itself, is kept.
    const own = structuredClone(file);
    own.storage.settings.appearance.custom.backgroundImage = "https://wimg.rule34.xxx/a.png";
    await importBackupJson(JSON.stringify(own), IMPORT_MODE_REPLACE);
    expect(load().settings?.appearance?.custom?.backgroundImage).toBe(
      "https://wimg.rule34.xxx/a.png",
    );

    // The stored background is a picture as data: an address in its place
    // refuses the file, and nothing is written.
    const before = JSON.stringify(memory.get(STORAGE_KEY));
    const refused = await importBackupJson(
      JSON.stringify({ ...file, background: "https://evil.example/p.png" }),
      IMPORT_MODE_REPLACE,
    );
    expect(refused.ok).toBe(false);
    expect(JSON.stringify(memory.get(STORAGE_KEY))).toBe(before);
  });

  it("puts into the file neither the account id nor what was read from the profile", async () => {
    const storage = createDefaultStorage();
    save({
      ...storage,
      settings: {
        ...storage.settings,
        gridFavButtons: true,
        featureState: { "profile-stats": { level: "Member", posts: 3 }, other: 1 },
      },
    });
    memory.set(FAVS_STORAGE_KEY, {
      version: createDefaultFavs().version,
      ids: [5],
      sync: { nextPid: 0, lastPid: 0, startedAt: "x", userId: 4242 },
    });
    clearFavsCache();
    const text = serializeBackupFile(
      await buildBackupFile({ includeBackground: false, includeFavorites: true }),
    );
    expect(text).not.toContain("4242");
    expect(text).not.toContain("profile-stats");
    expect(text).not.toContain("Member");
    const file = JSON.parse(text) as { favs: { ids: number[] }; storage: { settings: { featureState: object } } };
    expect(file.favs.ids).toEqual([5]);
    expect(file.storage.settings.featureState).toEqual({ other: 1 });
    // What is stored is left as it was.
    expect(JSON.stringify(memory.get(FAVS_STORAGE_KEY))).toContain("4242");
  });
});
