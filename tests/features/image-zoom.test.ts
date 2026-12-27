import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { VIEWER_ID, closeImageViewer, openImageViewer } from "../../src/features/image-zoom";

/** The least scale of the viewer is 1 for a picture with no size, so the size is given. */
const PICTURE_WIDTH = 4000;
const PICTURE_HEIGHT = 3000;
const MAIN_BUTTON = 1;

/** True while the root has the pointer: the browser then sends it all pointer and click events. */
let captured = false;

function viewerRoot(): HTMLElement {
  const root = document.getElementById(VIEWER_ID);
  if (root === null) {
    throw new Error("the viewer is not open");
  }
  return root;
}

function picture(): HTMLImageElement {
  const image = viewerRoot().querySelector("img");
  if (image === null) {
    throw new Error("no picture");
  }
  return image;
}

function send(type: string, target: Element, x: number = 0, buttons: number = 0): void {
  const to = captured ? viewerRoot() : target;
  to.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, buttons, clientX: x }));
}

/** A press and a release; the click that follows keeps the target the capture gave it. */
function click(target: Element): void {
  send("pointerdown", target, 0, MAIN_BUTTON);
  send("pointerup", target);
  send("click", target);
  captured = false;
}

function doubleClick(target: Element): void {
  click(target);
  send("pointerdown", target, 0, MAIN_BUTTON);
  send("pointerup", target);
  send("dblclick", target);
  captured = false;
}

beforeEach(() => {
  captured = false;
  Object.defineProperty(HTMLElement.prototype, "setPointerCapture", {
    configurable: true,
    value: () => {
      captured = true;
    },
  });
  openImageViewer("https://wimg.rule34.xxx/images/1/a.png", null);
  Object.defineProperty(picture(), "naturalWidth", { value: PICTURE_WIDTH });
  Object.defineProperty(picture(), "naturalHeight", { value: PICTURE_HEIGHT });
  picture().dispatchEvent(new Event("load"));
});

afterEach(() => {
  closeImageViewer();
  Reflect.deleteProperty(HTMLElement.prototype, "setPointerCapture");
  document.onkeydown = null;
  document.body.replaceChildren();
});

describe("image viewer: the pointer", () => {
  it("stays open on a click on the picture and closes on one beside it", () => {
    click(picture());
    expect(document.getElementById(VIEWER_ID)).not.toBeNull();
    const stage = picture().parentElement;
    if (stage === null) {
      throw new Error("no stage");
    }
    click(stage);
    expect(document.getElementById(VIEWER_ID)).toBeNull();
  });

  it("shows the actual size on a double click, and the whole picture on the next", () => {
    const fitted = picture().style.transform;
    doubleClick(picture());
    expect(picture().style.transform).toContain("scale(1)");
    doubleClick(picture());
    expect(picture().style.transform).toBe(fitted);
  });

  it("is dragged from beside the picture without closing", () => {
    const root = viewerRoot();
    send("pointerdown", root, 0, MAIN_BUTTON);
    send("pointermove", root, 60, MAIN_BUTTON);
    expect(captured).toBe(true);
    send("pointerup", root, 60);
    captured = false;
    expect(document.getElementById(VIEWER_ID)).toBe(root);
    expect(picture().style.transform).toContain("translate(60px");
  });

  it("does not follow a pointer let go outside the window", () => {
    const before = picture().style.transform;
    send("pointerdown", picture(), 0, MAIN_BUTTON);
    send("pointermove", picture(), 200);
    expect(picture().style.transform).toBe(before);
  });
});

describe("image viewer: the keys of the site", () => {
  it("keeps Left and Right from the site until it is closed", () => {
    const site = vi.fn();
    document.onkeydown = site;
    const arrow = (target: Element): void => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    };
    arrow(viewerRoot());
    arrow(document.body);
    expect(site).not.toHaveBeenCalled();
    closeImageViewer();
    arrow(document.body);
    expect(site).toHaveBeenCalledTimes(1);
  });
});
