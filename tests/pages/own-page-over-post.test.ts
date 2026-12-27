import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { STORAGE_KEY } from "../../src/config/constants";
import { RDW_PAGE_ROOT_ID, RDW_ROUTE_COLLECTIONS, RDW_ROUTE_SETTINGS } from "../../src/pages/constants";
import { navigateToRdwRoute, startRdwPages } from "../../src/pages/router";
import { clearFavsCache } from "../../src/storage/favs";
import { clearStorageCache, createPlaylist, load } from "../../src/storage/store";
import { flushEffects } from "../kit/render";

const POST_URL = "/index.php?page=post&s=view&id=42";
/** Longer than the time a read of the storage is taken for fresh. */
const LATER_MS = 5000;
const TEST_TIMEOUT_MS = 20000;
const memory = new Map<string, unknown>();
let left: string[] = [];

beforeEach(() => {
  memory.clear();
  clearFavsCache();
  clearStorageCache();
  vi.stubGlobal("GM_getValue", (key: string, fallback?: unknown): unknown =>
    memory.has(key) ? structuredClone(memory.get(key)) : fallback,
  );
  vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
    memory.set(key, structuredClone(value));
  });
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  window.history.replaceState(null, "", POST_URL);
  document.body.innerHTML = '<div id="header"><ul id="navbar"></ul></div><div id="content"></div>';
  left = [];
  // The site's handler as docs/site.md has it (from Kaze, 18.11.2026).
  document.onkeydown = (event): void => {
    const { target } = event;
    if (target instanceof Element && /^(?:INPUT|TEXTAREA|VIDEO|BUTTON)$/.test(target.tagName)) {
      return;
    }
    if (!event.altKey && !event.ctrlKey && !event.metaKey && /^Arrow(?:Left|Right)$/.test(event.key)) {
      left.push(event.key);
    }
  };
});

afterEach(async () => {
  await leaveOwnPage();
  document.onkeydown = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function leaveOwnPage(): Promise<void> {
  window.history.replaceState(null, "", POST_URL);
  await act(async () => {
    window.dispatchEvent(new Event("hashchange"));
  });
}

function shadow(): ShadowRoot {
  const root = document.getElementById(RDW_PAGE_ROOT_ID)?.shadowRoot ?? null;
  if (root === null) {
    throw new Error("no page of the script");
  }
  return root;
}

function arrow(target: Element, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

describe("a page of the script opened over a post", () => {
  it("keeps Left and Right from the site, and leaves them to the field", async () => {
    await startRdwPages();
    await navigateToRdwRoute(RDW_ROUTE_SETTINGS);
    await flushEffects();
    const input = shadow().querySelector("input");
    if (input === null) {
      throw new Error("no field");
    }
    const inField = arrow(input, "ArrowLeft");
    arrow(document.body, "ArrowRight");
    expect(left).toEqual([]);
    // The caret moves by the default action.
    expect(inField.defaultPrevented).toBe(false);

    await leaveOwnPage();
    arrow(document.body, "ArrowRight");
    expect(left).toEqual(["ArrowRight"]);
  }, TEST_TIMEOUT_MS);

  it("still moves a switch of the script with the arrows", async () => {
    await startRdwPages();
    await navigateToRdwRoute(RDW_ROUTE_COLLECTIONS);
    await flushEffects();
    const chosen = shadow().querySelector('.rdw-seg__btn[aria-checked="true"]');
    if (chosen === null) {
      throw new Error("no switch");
    }
    arrow(chosen, "ArrowRight");
    await flushEffects();
    expect(chosen.getAttribute("aria-checked")).toBe("false");
    expect(left).toEqual([]);
  }, TEST_TIMEOUT_MS);

  it("shows on Collections what another tab has saved since", async () => {
    createPlaylist("Mine");
    await startRdwPages();
    await navigateToRdwRoute(RDW_ROUTE_COLLECTIONS);
    await flushEffects();
    expect(shadow().textContent).toContain("Mine");

    const other = structuredClone(load());
    const mine = other.collections[0];
    if (mine === undefined) {
      throw new Error("no collection");
    }
    other.collections.push({ ...mine, id: "other-tab", name: "From the other tab" });
    memory.set(STORAGE_KEY, other);
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + LATER_MS);

    // Its menu item pressed again, with no reload of the page.
    await navigateToRdwRoute(RDW_ROUTE_COLLECTIONS);
    await flushEffects();
    expect(shadow().textContent).toContain("From the other tab");
  }, TEST_TIMEOUT_MS);
});
