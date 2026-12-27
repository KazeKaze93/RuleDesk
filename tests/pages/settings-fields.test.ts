import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PLAYLIST_CHUNK_SIZE_ID, UPDATES_GROUP_SIZE_ID } from "../../src/pages/constants";
import { settingsSectionHash } from "../../src/pages/settings-focus";
import { createSettingsPage } from "../../src/pages/settings-page";
import {
  clearStorageCache,
  getPlaylistChunkSize,
  getUpdatesGroupSize,
} from "../../src/storage/store";
import { flushEffects } from "../kit/render";

let page: HTMLElement;

beforeEach(async () => {
  clearStorageCache();
  const memory = new Map<string, unknown>();
  vi.stubGlobal("GM_getValue", (key: string, fallback?: unknown): unknown =>
    memory.has(key) ? memory.get(key) : fallback,
  );
  vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
    memory.set(key, value);
  });
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  window.history.replaceState(null, "", `/index.php${settingsSectionHash("video")}`);
  act(() => {
    page = createSettingsPage();
    document.body.append(page);
  });
  await flushEffects();
});

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  window.history.replaceState(null, "", "/index.php");
  vi.unstubAllGlobals();
});

function field(id: string): HTMLInputElement {
  const input = document.getElementById(id);
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`no field ${id}`);
  }
  return input;
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flushEffects();
}

async function leave(input: HTMLInputElement): Promise<void> {
  act(() => {
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  await flushEffects();
}

describe("number fields of the settings", () => {
  it("can be emptied and typed anew", async () => {
    const input = field(PLAYLIST_CHUNK_SIZE_ID);
    expect(input.value).toBe("40");
    await type(input, "4");
    await type(input, "");
    expect(input.value).toBe("");
    await type(input, "25");
    expect(getPlaylistChunkSize()).toBe(25);
    await leave(input);
    expect(input.value).toBe("25");
  });

  it("show the default when left empty", async () => {
    const input = field(PLAYLIST_CHUNK_SIZE_ID);
    await type(input, "7");
    await type(input, "");
    await leave(input);
    expect(input.value).toBe("40");
    expect(getPlaylistChunkSize()).toBe(40);
  });

  it("show what is stored once left, when more was typed than is taken", async () => {
    const input = field(UPDATES_GROUP_SIZE_ID);
    await type(input, "4000");
    expect(getUpdatesGroupSize()).toBe(400);
    await leave(input);
    expect(input.value).toBe("400");
  });

  it("take a number the storage would refuse", async () => {
    const input = field(PLAYLIST_CHUNK_SIZE_ID);
    await type(input, "0.5");
    expect(getPlaylistChunkSize()).toBe(40);
    await type(input, "99999999999999999");
    expect(getPlaylistChunkSize()).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe("the list of sections", () => {
  it("scrolls to the section already chosen when it is pressed again", () => {
    const scrolled = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value(this: HTMLElement): void {
        scrolled(this.getAttribute("data-settings-section"));
      },
    });
    const link = page.querySelector(`a[href="${settingsSectionHash("video")}"]`);
    act(() => {
      link?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(scrolled.mock.calls).toEqual([["video"]]);
  });
});
