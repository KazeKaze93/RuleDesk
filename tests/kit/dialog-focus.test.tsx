import { useState } from "preact/hooks";
import type { JSX } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";

import { Dialog, OverlayInPlace, Segmented } from "../../src/ui/kit";
import {
  cleanupKit,
  cleanupKitShadow,
  fireClick,
  flushEffects,
  renderKit,
  renderKitInShadow,
  type KitShadowMount,
} from "./render";

const undo: (() => void)[] = [];

afterEach(() => {
  for (const step of undo.splice(0)) {
    step();
  }
});

function press(target: Element, key: string, shiftKey: boolean = false): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    shiftKey,
    bubbles: true,
    composed: true,
    cancelable: true,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function FieldsDialog(): JSX.Element {
  const [open, setOpen] = useState(true);
  const [fields, setFields] = useState({ name: "", query: "" });
  return (
    <Dialog
      variant="fields"
      open={open}
      // A new function on each render, as the callers make it.
      onClose={() => {
        setOpen(false);
      }}
      title="Save"
      fields={fields}
      onFieldsChange={setFields}
      onSubmit={() => undefined}
      submitLabel="Save"
      cancelLabel="Cancel"
    />
  );
}

function ButtonsDialog(): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <OverlayInPlace.Provider value={true}>
      <button
        id="opener"
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        open
      </button>
      <Dialog
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title="Title"
      >
        <Segmented
          options={[
            { value: "a", label: "A" },
            { value: "b", label: "B" },
          ]}
          value="b"
          onChange={() => undefined}
        />
        <button id="middle" type="button">
          middle
        </button>
        <button id="last" type="button">
          last
        </button>
      </Dialog>
    </OverlayInPlace.Provider>
  );
}

function byId(mounted: KitShadowMount, id: string): HTMLElement {
  const found = mounted.shadow.getElementById(id);
  if (found === null) {
    throw new Error(`no #${id}`);
  }
  return found;
}

function panelOf(root: ParentNode): HTMLElement {
  const panel = root.querySelector('[role="dialog"]');
  if (!(panel instanceof HTMLElement)) {
    throw new Error("no dialog");
  }
  return panel;
}

async function openInShadow(): Promise<KitShadowMount> {
  const mounted = renderKitInShadow(<ButtonsDialog />);
  undo.push(() => {
    cleanupKitShadow(mounted);
  });
  byId(mounted, "opener").focus();
  fireClick(byId(mounted, "opener"));
  await flushEffects();
  return mounted;
}

describe("focus in a dialog", () => {
  it("stays in the field being typed in, and Escape still closes", async () => {
    const host = renderKit(<FieldsDialog />);
    undo.push(() => {
      cleanupKit(host);
    });
    await flushEffects();
    const query = document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')[1];
    if (query === undefined) {
      throw new Error("no query field");
    }
    query.focus();
    act(() => {
      query.value = "c";
      query.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flushEffects();
    expect(document.activeElement).toBe(query);
    press(query, "Escape");
    await flushEffects();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("goes round inside a dialog in a shadow root", async () => {
    const mounted = await openInShadow();
    const { shadow } = mounted;
    // The tab stop of a switch is its chosen option.
    const first = shadow.activeElement;
    expect(first?.textContent).toBe("B");

    byId(mounted, "last").focus();
    expect(press(byId(mounted, "last"), "Tab").defaultPrevented).toBe(true);
    expect(shadow.activeElement).toBe(first);

    expect(press(panelOf(shadow), "Tab", true).defaultPrevented).toBe(true);
    expect(shadow.activeElement?.id).toBe("last");

    // From the middle the browser moves it.
    byId(mounted, "middle").focus();
    expect(press(byId(mounted, "middle"), "Tab", true).defaultPrevented).toBe(false);
    expect(shadow.activeElement?.id).toBe("middle");
  });

  it("comes back into the dialog from the panel itself and from outside", async () => {
    const mounted = await openInShadow();
    const { shadow } = mounted;
    panelOf(shadow).focus();
    press(panelOf(shadow), "Tab", true);
    expect(shadow.activeElement?.id).toBe("last");

    byId(mounted, "opener").focus();
    press(byId(mounted, "opener"), "Tab");
    expect(shadow.activeElement?.textContent).toBe("B");
  });

  it("returns to what opened the dialog inside the shadow root", async () => {
    const mounted = await openInShadow();
    press(byId(mounted, "last"), "Escape");
    await flushEffects();
    expect(mounted.shadow.querySelector('[role="dialog"]')).toBeNull();
    expect(mounted.shadow.activeElement?.id).toBe("opener");
  });
});
