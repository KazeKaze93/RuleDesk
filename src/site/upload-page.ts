import { skinIsOn } from "../skin/skin-on";
import { getFeatureState, setFeatureState } from "../storage/store";
import { openSettingsAt } from "../pages/settings-focus";
import { addTagsToText, readFreshTagSets, usableTagSets } from "./upload-tag-sets";

/**
 * The site's Upload page, helped a little. The form and its fields stay the
 * site's, and so does sending it: nothing here touches what is uploaded.
 *
 * - The file field becomes a zone that says which file is chosen and shows a
 *   picture of it. The site's own field lies over the whole zone, so a click
 *   anywhere opens the file dialog and a file can be dropped on it.
 * - Under the tags a line says how many are missing, while there are fewer
 *   than the five the site asks for. A tag entered twice is taken out: this
 *   is the one place where the script changes what is sent, and only by
 *   dropping repeats.
 * - The long guidelines can be folded; the choice is remembered.
 * - Under the tags stand the user's own sets of tags, a button each: a press
 *   adds the tags of the set to the field. The sets are made in the settings.
 *
 * The page is recognised by its markup. The layout is in the skin.
 */

const FORM_SELECTOR = "div#upload-form";
const FILE_INPUT_ID = "fileUpload";
const TAGS_ID = "tags";

export const UPLOAD_DRAG_CLASS = "rdw-upload-drag";
export const UPLOAD_HAS_FILE_CLASS = "rdw-upload-has-file";
export const UPLOAD_FILE_NAME_CLASS = "rdw-upload-file-name";
export const UPLOAD_PREVIEW_CLASS = "rdw-upload-preview";
export const UPLOAD_HINT_CLASS = "rdw-upload-hint";
export const UPLOAD_REMOVE_CLASS = "rdw-upload-remove";
export const UPLOAD_PREVIEW_BOX_CLASS = "rdw-upload-preview-box";
export const UPLOAD_TAG_COUNT_CLASS = "rdw-upload-tag-count";
export const UPLOAD_TAG_COUNT_SHORT_CLASS = "rdw-upload-tag-count--short";
export const UPLOAD_GUIDE_TOGGLE_CLASS = "rdw-upload-guide-toggle";
export const UPLOAD_GUIDE_FOLDED_CLASS = "rdw-upload-guide-folded";
export const UPLOAD_GUIDE_STATE_ID = "upload-guide-folded";
export const UPLOAD_SETS_CLASS = "rdw-upload-sets";
export const UPLOAD_SET_CLASS = "rdw-upload-set";
export const UPLOAD_SETS_LABEL_CLASS = "rdw-upload-sets-label";
export const UPLOAD_SETS_EDIT_CLASS = "rdw-upload-sets-edit";
/** The section of the settings where the sets are made. */
export const SETTINGS_SECTION_UPLOAD = "upload";
const SETS_LABEL = "Tag sets:";
const SETS_EDIT_LABEL = "Edit sets";
const SETS_ADD_LABEL = "Add tag sets";
const SET_TITLE_PREFIX = "Adds: ";
/** Around a note the site leaves after the table of the form (the video upload). */
export const UPLOAD_NOTE_CLASS = "rdw-upload-note";

/** The site's own rule: "at least 5 tags". */
export const MIN_TAGS = 5;
const HINT_TEXT = "Drop a file here or click to choose one";
const REMOVE_LABEL = "Remove file";
const SHOW_GUIDE_LABEL = "Show the upload guidelines";
const HIDE_GUIDE_LABEL = "Hide the guidelines";
const BYTES_PER_KB = 1024;
const SIZE_UNITS = ["B", "KB", "MB", "GB"] as const;
const IMAGE_TYPE_PREFIX = "image/";
const TAG_SPLIT = /\s+/;
const EVENT_HASHCHANGE = "hashchange";
const EVENT_VISIBILITY = "visibilitychange";
const VISIBILITY_HIDDEN = "hidden";

/** "2.4 MB": a file size a person reads at a glance. */
export function formatFileSize(bytes: number): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= BYTES_PER_KB && unit < SIZE_UNITS.length - 1) {
    value /= BYTES_PER_KB;
    unit += 1;
  }
  const text = unit === 0 || value >= 100 ? String(Math.round(value)) : value.toFixed(1);
  return `${text} ${SIZE_UNITS[unit] ?? "B"}`;
}

/** How many different tags the text holds. */
export function countTags(text: string): number {
  return new Set(
    text
      .toLowerCase()
      .split(TAG_SPLIT)
      .filter((tag) => tag.length > 0),
  ).size;
}

/**
 * The tags with every repeat taken out: the first of each stays, in the order
 * typed, one space between them. Case does not make a tag another tag. A
 * space at the end is kept, so that typing can go on after it.
 */
export function dedupeTags(text: string): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const tag of text.split(TAG_SPLIT)) {
    const key = tag.toLowerCase();
    if (tag.length > 0 && !seen.has(key)) {
      seen.add(key);
      kept.push(tag);
    }
  }
  const joined = kept.join(" ");
  return kept.length > 0 && /\s$/.test(text) ? `${joined} ` : joined;
}

/**
 * "0 of 5 tags", "3 of 5 tags"; nothing once there are enough: the line is a
 * reminder, not a counter.
 */
export function tagCountText(count: number): string {
  if (count >= MIN_TAGS) {
    return "";
  }
  return `${String(count)} of ${String(MIN_TAGS)} tags`;
}

function mountFileZone(input: HTMLInputElement): void {
  const zone = input.closest("td");
  if (zone === null || zone.querySelector(`.${UPLOAD_HINT_CLASS}`) !== null) {
    return;
  }
  const hint = document.createElement("span");
  hint.className = UPLOAD_HINT_CLASS;
  hint.textContent = HINT_TEXT;
  const name = document.createElement("span");
  name.className = UPLOAD_FILE_NAME_CLASS;
  name.setAttribute("role", "status");
  const preview = document.createElement("img");
  preview.className = UPLOAD_PREVIEW_CLASS;
  preview.alt = "";
  preview.hidden = true;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = UPLOAD_REMOVE_CLASS;
  // A cross in the corner of the picture; its name is for the tooltip and for screen readers.
  remove.setAttribute("aria-label", REMOVE_LABEL);
  remove.title = REMOVE_LABEL;
  remove.hidden = true;
  remove.addEventListener("click", () => {
    // The site's field is emptied the way a user would empty it, and told so.
    input.value = "";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  // The picture and its cross share a box, so that the cross sits in the
  // picture's corner whatever size the picture is.
  const box = document.createElement("span");
  box.className = UPLOAD_PREVIEW_BOX_CLASS;
  box.append(preview, remove);
  zone.append(box, hint, name);

  let previewUrl: string | null = null;
  const show = (): void => {
    const file = input.files?.[0];
    if (previewUrl !== null) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
    zone.classList.toggle(UPLOAD_HAS_FILE_CLASS, file !== undefined);
    remove.hidden = file === undefined;
    name.textContent = file === undefined ? "" : `${file.name} · ${formatFileSize(file.size)}`;
    if (file !== undefined && file.type.startsWith(IMAGE_TYPE_PREFIX)) {
      previewUrl = URL.createObjectURL(file);
      preview.src = previewUrl;
      preview.hidden = false;
    } else {
      preview.removeAttribute("src");
      preview.hidden = true;
    }
  };
  input.addEventListener("change", show);
  for (const type of ["dragenter", "dragover"] as const) {
    input.addEventListener(type, () => {
      zone.classList.add(UPLOAD_DRAG_CLASS);
    });
  }
  for (const type of ["dragleave", "drop"] as const) {
    input.addEventListener(type, () => {
      zone.classList.remove(UPLOAD_DRAG_CLASS);
    });
  }
  show();
}

function mountTagCount(tags: HTMLTextAreaElement): void {
  const cell = tags.closest("td");
  if (cell === null || cell.querySelector(`.${UPLOAD_TAG_COUNT_CLASS}`) !== null) {
    return;
  }
  const line = document.createElement("div");
  line.className = UPLOAD_TAG_COUNT_CLASS;
  line.setAttribute("role", "status");
  // After the box of the field, which also holds the site's suggestion list.
  (tags.parentElement?.parentElement === cell ? tags.parentElement : tags).after(line);
  // Too few tags is said in red only once the field was left or the form was
  // sent: on an untouched form it was an error shown before anything was done.
  let touched = false;
  const sync = (): void => {
    const count = countTags(tags.value);
    line.textContent = tagCountText(count);
    line.hidden = count >= MIN_TAGS;
    line.classList.toggle(UPLOAD_TAG_COUNT_SHORT_CLASS, touched && count < MIN_TAGS);
  };
  const touch = (): void => {
    touched = true;
    sync();
  };
  tags.addEventListener("blur", touch);
  cell.closest("form")?.addEventListener("submit", touch, true);
  // A tag entered twice is taken out when the field is left, when a suggestion
  // is picked and when the form is sent; not while typing, which would move
  // the caret under the user's hands.
  const dedupe = (): void => {
    const clean = dedupeTags(tags.value);
    if (clean !== tags.value) {
      tags.value = clean;
    }
  };
  for (const type of ["change", "blur", "awesomplete-selectcomplete"]) {
    tags.addEventListener(type, dedupe);
  }
  cell.closest("form")?.addEventListener("submit", dedupe, true);
  // The site's suggestions and "My Tags" write into the field without typing.
  for (const type of ["input", "change", "keyup", "blur", "awesomplete-selectcomplete"]) {
    tags.addEventListener(type, sync);
  }
  cell.closest("form")?.addEventListener("click", () => {
    window.setTimeout(sync, 0);
  });
  sync();
}

/**
 * The user's sets of tags under the Tags field. A press writes into the field
 * as typing would and tells the site's own checks and the count that it did.
 */
function mountTagSets(tags: HTMLTextAreaElement): void {
  const cell = tags.closest("td");
  if (cell === null || cell.querySelector(`.${UPLOAD_SETS_CLASS}`) !== null) {
    return;
  }
  const row = document.createElement("div");
  row.className = UPLOAD_SETS_CLASS;
  fillTagSets(row, tags);
  const count = cell.querySelector(`.${UPLOAD_TAG_COUNT_CLASS}`);
  const box = tags.parentElement?.parentElement === cell ? tags.parentElement : tags;
  (count ?? box).after(row);

  let drawn = JSON.stringify(usableTagSets());
  const redraw = (): void => {
    const now = JSON.stringify(usableTagSets());
    // The same sets are left alone: a button in focus stays in focus.
    if (now !== drawn) {
      drawn = now;
      fillTagSets(row, tags);
    }
  };
  // The settings open over this page and are left by a change of the hash.
  window.addEventListener(EVENT_HASHCHANGE, redraw);
  // They may also have been changed in another tab.
  document.addEventListener(EVENT_VISIBILITY, () => {
    if (document.visibilityState !== VISIBILITY_HIDDEN) {
      readFreshTagSets();
      redraw();
    }
  });
}

function fillTagSets(row: HTMLElement, tags: HTMLTextAreaElement): void {
  row.replaceChildren();
  const sets = usableTagSets();
  if (sets.length > 0) {
    const label = document.createElement("span");
    label.className = UPLOAD_SETS_LABEL_CLASS;
    label.textContent = SETS_LABEL;
    row.append(label);
  }
  for (const set of sets) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = UPLOAD_SET_CLASS;
    button.textContent = set.name.trim();
    button.title = `${SET_TITLE_PREFIX}${set.tags.trim()}`;
    button.addEventListener("click", () => {
      const next = addTagsToText(tags.value, set.tags);
      if (next === tags.value) {
        return;
      }
      tags.value = next;
      for (const type of ["input", "change"]) {
        tags.dispatchEvent(new Event(type, { bubbles: true }));
      }
    });
    row.append(button);
  }
  const edit = document.createElement("button");
  edit.type = "button";
  edit.className = UPLOAD_SETS_EDIT_CLASS;
  edit.textContent = sets.length > 0 ? SETS_EDIT_LABEL : SETS_ADD_LABEL;
  edit.addEventListener("click", () => {
    openSettingsAt(SETTINGS_SECTION_UPLOAD);
  });
  row.append(edit);
}

function mountGuideToggle(form: Element): void {
  const guide = form.querySelector("td > div:has(> h3)");
  const cell = guide?.parentElement ?? null;
  if (guide === null || guide === undefined || cell === null) {
    return;
  }
  if (cell.querySelector(`.${UPLOAD_GUIDE_TOGGLE_CLASS}`) !== null) {
    return;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = UPLOAD_GUIDE_TOGGLE_CLASS;
  const apply = (folded: boolean): void => {
    cell.classList.toggle(UPLOAD_GUIDE_FOLDED_CLASS, folded);
    button.textContent = folded ? SHOW_GUIDE_LABEL : HIDE_GUIDE_LABEL;
    button.setAttribute("aria-expanded", folded ? "false" : "true");
  };
  button.addEventListener("click", () => {
    const folded = !cell.classList.contains(UPLOAD_GUIDE_FOLDED_CLASS);
    setFeatureState(UPLOAD_GUIDE_STATE_ID, folded);
    apply(folded);
  });
  cell.prepend(button);
  apply(getFeatureState(UPLOAD_GUIDE_STATE_ID) === true);
}

/**
 * The video upload has a note after the table of the form, a bold heading and
 * the text that follows it, where the image upload has it in the row of the
 * button. Left there it stands under the card, outside it. The note is put
 * into the row of the button; the fields of the form are not touched.
 */
function mountTrailingNote(box: Element): void {
  // `box` is div#upload-form; the note is a child of the form inside it.
  const form = box.querySelector(":scope > form");
  if (form === null) {
    return;
  }
  const heading = form.querySelector(":scope > b");
  const cell = form.querySelector('tr:has(input[type="submit"]) > td');
  if (heading === null || cell === null || form.querySelector(`.${UPLOAD_NOTE_CLASS}`) !== null) {
    return;
  }
  const note = document.createElement("div");
  note.className = UPLOAD_NOTE_CLASS;
  let node: ChildNode | null = heading;
  while (node !== null && !(node instanceof HTMLScriptElement)) {
    const next: ChildNode | null = node.nextSibling;
    if (!(node instanceof HTMLBRElement)) {
      note.append(node);
    }
    node = next;
  }
  cell.append(note);
}

/** Does nothing on a page that is not the image upload form. */
export function mountUploadPage(): void {
  const form = document.querySelector(FORM_SELECTOR);
  const input = document.getElementById(FILE_INPUT_ID);
  const tags = document.getElementById(TAGS_ID);
  if (form === null || !(input instanceof HTMLInputElement) || !form.contains(input)) {
    return;
  }
  // The file zone and the fold of the guidelines are drawn by the skin;
  // without it the form stays the site's. Tags are counted and repeats
  // dropped in every theme.
  if (skinIsOn()) {
    mountFileZone(input);
    mountGuideToggle(form);
    mountTrailingNote(form);
  }
  if (tags instanceof HTMLTextAreaElement && form.contains(tags)) {
    mountTagCount(tags);
    mountTagSets(tags);
  }
}
