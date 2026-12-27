import { vi } from "vitest";

/**
 * Two tabs of the site in one test. A tab is its own copy of the modules of
 * the script, with its own memory of what it has read; the storage of the
 * script manager and `localStorage` are one for all. What one tab writes over
 * the other is seen only this way: in one copy of the modules the memory is
 * always up to date.
 */

const stored = new Map<string, string>();

/** The browser's locks (`navigator.locks`), which jsdom has not: one set for all the tabs. */
function installLocks(): void {
  const held = new Map<string, Promise<unknown>>();
  const request = async (
    name: string,
    second: LockOptions | LockGrantedCallback<unknown>,
    third?: LockGrantedCallback<unknown>,
  ): Promise<unknown> => {
    const callback = typeof second === "function" ? second : third;
    const ifAvailable = typeof second !== "function" && second.ifAvailable === true;
    if (callback === undefined) {
      throw new Error("no callback");
    }
    if (ifAvailable && held.has(name)) {
      return callback(null);
    }
    while (held.has(name)) {
      await held.get(name);
    }
    const run = Promise.resolve(callback({ name, mode: "exclusive" }));
    held.set(name, run.catch(() => undefined));
    try {
      return await run;
    } finally {
      held.delete(name);
    }
  };
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
}

/** An empty script manager's storage. It gives copies, as a real one does. */
export function installSharedStorage(): void {
  stored.clear();
  window.localStorage.clear();
  installLocks();
  vi.stubGlobal("GM_getValue", (key: string, defaultValue?: unknown): unknown => {
    const value = stored.get(key);
    return value === undefined ? defaultValue : JSON.parse(value);
  });
  vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
    stored.set(key, JSON.stringify(value));
  });
}

/** Opens a tab: the modules are loaded anew and have read nothing yet. */
export async function openTab() {
  vi.resetModules();
  return {
    store: await import("../src/storage/store"),
    favs: await import("../src/storage/favs"),
    backup: await import("../src/storage/backup"),
    tagSets: await import("../src/site/upload-tag-sets"),
    menu: await import("../src/pages/menu"),
    pager: await import("../src/site/favorites-pager"),
    sync: await import("../src/site/favorites-sync"),
    syncRunner: await import("../src/site/favorites-sync-runner"),
    downloads: await import("../src/features/downloads/queue"),
  };
}

export type Tab = Awaited<ReturnType<typeof openTab>>;
