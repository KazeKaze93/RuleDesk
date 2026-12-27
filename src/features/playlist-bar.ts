import { Fragment, h, render } from "preact";
import type { JSX } from "preact";
import { useState } from "preact/hooks";

import {
  SEARCH_PARAM_PID,
  SEARCH_PARAM_TAGS,
  UI_TEXT,
} from "../config/constants";
import { log } from "../log";
import {
  buildPlaylistQueries,
  buildSearchUrl,
  isUnfilteredQuery,
  parsePlaylistQuery,
  parseTags,
  queriesMatchIgnoringSortRandom,
  queryHasSortRandom,
  serialize,
  withSortRandom,
  withoutSortRandom,
} from "../search/query";
import {
  dynamicCollectionMarkHash,
  RDW_HASH_COLLECTIONS,
  readDynamicCollectionMark,
} from "../pages/constants";
import { readFirstThumbUrls, readNewestPostId, readResultCount } from "../site/result-page";
import { SITE_SELECTORS } from "../site/selectors";
import { isPlaylist, type Collection } from "../storage/schema";
import {
  deleteCollection,
  DYNAMIC_COVER_SIZE,
  getPlaylistChunkSize,
  isRenameTaken,
  listPlaylists,
  load,
  renameCollection,
  setDynamicCover,
  setDynamicNewest,
  setDynamicPostCount,
  updateDynamicQuery,
} from "../storage/store";
import { COLLECTION_PICKER_TEXT } from "../ui/collection-picker";
import { Button, Dialog, TextField, type DialogFieldValues } from "../ui/kit";
import { QueryField } from "../ui/query-field";
import { featureBodyClass, type Feature, type FeatureContext } from "./types";

const FEATURE_ID = "playlist-bar";
const FEATURE_LABEL = "Collection header";
const FEATURE_PAGES = ["list"] as const;

const ROOT_ID = "rdw-playlist-bar";
const ROOT_CLASS = "rdw-playlist-bar";
const TITLE_CLASS = "rdw-playlist-bar-title";
const NAME_CLASS = "rdw-playlist-bar-name";
const BACK_CLASS = "rdw-playlist-bar-back";
const KIND_CLASS = "rdw-playlist-bar-kind";
const TEXT_BACK = "\u2190 Collections";
const TEXT_KIND = "Saved search";
const COUNT_CLASS = "rdw-playlist-bar-count";
const PARTS_CLASS = "rdw-playlist-bar-parts";
const PART_LABEL_CLASS = "rdw-playlist-bar-part-label";
const PART_LINK_CLASS = "rdw-playlist-bar-part-link";
const CAPTION_CLASS = "rdw-playlist-bar-caption";

const DYNAMIC_ROOT_ID = "rdw-dynamic-collection-bar";
const ACTIONS_CLASS = "rdw-dynamic-collection-actions";
const RENAME_ERROR_CLASS = "rdw-dynamic-collection-error";
/** The form of the kit's fields dialog, for the one that also shows an error. */
const DIALOG_FORM_CLASS = "rdw-dialog__fields";
const DIALOG_ACTIONS_CLASS = "rdw-dialog__actions";

const TEXT_POSTS_SUFFIX = " posts";
const TEXT_PART_PREFIX = "Part ";
const TEXT_PART_OF = " of ";
const TEXT_CAPTION = "Posts are ordered by the site (newest first).";
const TEXT_PREV = "Previous";
const TEXT_NEXT = "Next";
const TEXT_SHUFFLE = "Shuffle";
const TEXT_ORIGINAL_ORDER = "Original order";
const TEXT_EDIT_QUERY = "Edit query";
const TEXT_QUERY_LABEL = "Query";

const DIALOG_NONE = "none";
const DIALOG_EDIT_QUERY = "edit-query";
const DIALOG_RENAME = "rename";
const DIALOG_DELETE = "delete";
const DIALOG_VARIANT_FIELDS = "fields" as const;
const DIALOG_VARIANT_CONFIRM = "confirm" as const;
const DIALOG_TONE_DANGER = "danger" as const;
const DIALOG_ONLY_QUERY = "query" as const;
const BAR_BUTTON_VARIANT = "secondary" as const;
const DIALOG_SAVE_VARIANT = "primary" as const;
const BAR_DELETE_VARIANT = "danger-quiet" as const;
const BAR_BUTTON_SIZE = "s" as const;
/** Same heading size and button gap as the custom collection page. */
const NAME_FONT_PX = 18;
const ACTIONS_GAP_PX = 8;

type DynamicDialogKind =
  | typeof DIALOG_NONE
  | typeof DIALOG_EDIT_QUERY
  | typeof DIALOG_RENAME
  | typeof DIALOG_DELETE;

const WARN_MISSING_HOST =
  "playlist-bar: image-list not found; playlist bar not mounted";

const BODY_CLASS = featureBodyClass(FEATURE_ID);

const FEATURE_CSS = `
body.${BODY_CLASS} .${ROOT_CLASS} {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  max-width: 100%;
  margin: 0.5rem 0;
  color: var(--rdw-text);
  box-sizing: border-box;
}
body.${BODY_CLASS} .${TITLE_CLASS} {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.35rem 0.75rem;
  max-width: 100%;
  font: inherit;
  line-height: 1.3;
}
body.${BODY_CLASS} .${BACK_CLASS} {
  color: var(--rdw-muted);
  font-size: 12px;
  text-decoration: none;
}
body.${BODY_CLASS} .${BACK_CLASS}:hover {
  color: var(--rdw-text);
}
body.${BODY_CLASS} .${KIND_CLASS} {
  color: var(--rdw-muted);
  font-size: 12px;
}
body.${BODY_CLASS} .${NAME_CLASS} {
  font-size: ${String(NAME_FONT_PX)}px;
  font-weight: 700;
}
body.${BODY_CLASS} .${COUNT_CLASS} {
  opacity: 0.85;
}
body.${BODY_CLASS} .${PARTS_CLASS} {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem 0.75rem;
  max-width: 100%;
  font: inherit;
  line-height: 1.3;
}
body.${BODY_CLASS} .${PART_LABEL_CLASS} {
  flex: 0 0 auto;
}
body.${BODY_CLASS} a.${PART_LINK_CLASS} {
  color: inherit;
  text-decoration: underline;
}
body.${BODY_CLASS} a.${PART_LINK_CLASS}:focus-visible {
  outline: 2px solid var(--rdw-accent);
  outline-offset: 2px;
}
body.${BODY_CLASS} .${CAPTION_CLASS} {
  margin: 0;
  font: inherit;
  font-size: 0.875rem;
  line-height: 1.35;
  opacity: 0.8;
}
body.${BODY_CLASS} .${ACTIONS_CLASS} {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: ${String(ACTIONS_GAP_PX)}px;
  max-width: 100%;
}
body.${BODY_CLASS} .${RENAME_ERROR_CLASS} {
  margin: 0;
  color: var(--rdw-danger);
}
`.trim();

function readTagsParam(search: string): string {
  return new URLSearchParams(search).get(SEARCH_PARAM_TAGS) ?? "";
}

function idsEqualAsSet(left: readonly number[], right: readonly number[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  const set = new Set(left);
  if (set.size !== left.length) {
    return false;
  }
  for (const id of right) {
    if (!set.has(id)) {
      return false;
    }
  }
  return true;
}

function containsAllIds(
  postIds: readonly number[],
  queryIds: readonly number[],
): boolean {
  const set = new Set(postIds);
  for (const id of queryIds) {
    if (!set.has(id)) {
      return false;
    }
  }
  return true;
}

type PlaylistMatch = {
  playlist: Collection;
  partIndex: number;
  partQueries: string[];
};

function findPlaylistMatch(queryIds: number[]): PlaylistMatch | null {
  const chunkSize = getPlaylistChunkSize();
  const candidates: PlaylistMatch[] = [];

  for (const playlist of listPlaylists()) {
    const postIds = playlist.postIds ?? [];
    if (!containsAllIds(postIds, queryIds)) {
      continue;
    }
    const partQueries = buildPlaylistQueries(postIds, chunkSize);
    let partIndex = -1;
    for (let index = 0; index < partQueries.length; index += 1) {
      const chunkQuery = partQueries[index];
      if (chunkQuery === undefined) {
        continue;
      }
      const chunkIds = parsePlaylistQuery(chunkQuery);
      if (chunkIds !== null && idsEqualAsSet(queryIds, chunkIds)) {
        partIndex = index;
        break;
      }
    }
    candidates.push({ playlist, partIndex, partQueries });
  }

  if (candidates.length === 0) {
    return null;
  }

  const exact = candidates.find((entry) => entry.partIndex >= 0);
  return exact ?? candidates[0] ?? null;
}

function buildPlaylistSearchUrl(query: string): string {
  return buildSearchUrl(parseTags(query));
}

function removeExistingBar(root: ParentNode): void {
  const existing =
    root instanceof Document
      ? root.getElementById(ROOT_ID)
      : root.querySelector(`#${ROOT_ID}`);
  if (existing !== null) {
    existing.remove();
  }
}

function findImageList(root: ParentNode): Element | null {
  return root.querySelector(SITE_SELECTORS.imageList);
}

function findFallbackHost(root: ParentNode): Element | null {
  return (
    root.querySelector(SITE_SELECTORS.postListContent) ??
    root.querySelector(SITE_SELECTORS.contentRoot)
  );
}

function insertBar(host: Element, bar: HTMLElement, before: Element | null): void {
  if (before !== null && before.parentElement === host) {
    host.insertBefore(bar, before);
    return;
  }
  if (before !== null) {
    before.parentElement?.insertBefore(bar, before);
    return;
  }
  host.insertBefore(bar, host.firstChild);
}

function formatPostCount(count: number): string {
  return `${String(count)}${TEXT_POSTS_SUFFIX}`;
}

function formatPartLabel(partIndex: number, total: number): string {
  return `${TEXT_PART_PREFIX}${String(partIndex + 1)}${TEXT_PART_OF}${String(total)}`;
}

function appendNeighborLink(
  parent: Element,
  label: string,
  query: string | undefined,
): void {
  if (query === undefined) {
    return;
  }
  const link = document.createElement("a");
  link.className = PART_LINK_CLASS;
  link.href = buildPlaylistSearchUrl(query);
  link.textContent = label;
  parent.append(link);
}

function buildPartsRow(match: PlaylistMatch): HTMLDivElement | null {
  const { partIndex, partQueries } = match;
  if (partQueries.length === 0 || partIndex < 0) {
    return null;
  }

  const row = document.createElement("div");
  row.className = PARTS_CLASS;

  const label = document.createElement("span");
  label.className = PART_LABEL_CLASS;
  label.textContent = formatPartLabel(partIndex, partQueries.length);
  row.append(label);

  if (partQueries.length > 1) {
    appendNeighborLink(row, TEXT_PREV, partQueries[partIndex - 1]);
    appendNeighborLink(row, TEXT_NEXT, partQueries[partIndex + 1]);
  }

  return row;
}

function createBar(match: PlaylistMatch): HTMLDivElement {
  const bar = document.createElement("div");
  bar.id = ROOT_ID;
  bar.className = ROOT_CLASS;

  const title = document.createElement("div");
  title.className = TITLE_CLASS;

  const name = document.createElement("span");
  name.className = NAME_CLASS;
  name.textContent = match.playlist.name;

  const count = document.createElement("span");
  count.className = COUNT_CLASS;
  count.textContent = formatPostCount(match.playlist.postIds?.length ?? 0);

  title.append(name, count);
  bar.append(title);

  const parts = buildPartsRow(match);
  if (parts !== null) {
    bar.append(parts);
  }

  const caption = document.createElement("p");
  caption.className = CAPTION_CLASS;
  caption.textContent = TEXT_CAPTION;
  bar.append(caption);

  return bar;
}

function placeBar(bar: HTMLElement): boolean {
  const imageList = findImageList(document);
  if (imageList !== null) {
    const host = imageList.parentElement;
    if (host === null) {
      log.warn(WARN_MISSING_HOST);
      return false;
    }
    insertBar(host, bar, imageList);
    return true;
  }

  const fallback = findFallbackHost(document);
  if (fallback === null) {
    log.warn(WARN_MISSING_HOST);
    return false;
  }
  log.warn(WARN_MISSING_HOST);
  insertBar(fallback, bar, null);
  return true;
}

function storedDynamicQuery(collection: Collection): string {
  if (collection.query !== undefined) {
    return collection.query;
  }
  return serialize(collection.tags);
}

/** The saved search this results page shows, for remembering its cover. */
function findDynamicCollection(tagsParam: string): Collection | null {
  if (isUnfilteredQuery(tagsParam)) {
    return null;
  }
  for (const collection of load().collections) {
    if (isPlaylist(collection)) {
      continue;
    }
    const stored = storedDynamicQuery(collection);
    if (isUnfilteredQuery(stored)) {
      continue;
    }
    if (queriesMatchIgnoringSortRandom(tagsParam, stored)) {
      return collection;
    }
  }
  return null;
}

/**
 * The dynamic collection this page was opened for: the address carries its
 * mark (`#rdw-dc=<id>`, set by the collection's card) and the page shows its
 * query. An ordinary search that happens to equal a saved one has no mark.
 */
function findOpenedCollection(tagsParam: string): Collection | null {
  const markedId = readDynamicCollectionMark(window.location.hash);
  if (markedId === null) {
    return null;
  }
  for (const collection of load().collections) {
    if (collection.id !== markedId || isPlaylist(collection)) {
      continue;
    }
    const stored = storedDynamicQuery(collection);
    if (isUnfilteredQuery(stored)) {
      // A collection without a real query: opened so the query can be fixed.
      return isUnfilteredQuery(tagsParam) ? collection : null;
    }
    return queriesMatchIgnoringSortRandom(tagsParam, stored) ? collection : null;
  }
  return null;
}

const HASH_MARK = "#";

/** Other result pages of an opened collection keep its mark, and so its bar. */
function keepMarkOnPager(collectionId: string): void {
  const mark = dynamicCollectionMarkHash(collectionId);
  for (const link of document.querySelectorAll(SITE_SELECTORS.paginationPageLink)) {
    const href = link.getAttribute("href");
    if (href === null || href.includes(HASH_MARK)) {
      continue;
    }
    link.setAttribute("href", `${href}${mark}`);
  }
}

function removeDynamicBar(root: ParentNode): void {
  const existing =
    root instanceof Document
      ? root.getElementById(DYNAMIC_ROOT_ID)
      : root.querySelector(`#${DYNAMIC_ROOT_ID}`);
  if (!(existing instanceof HTMLElement)) {
    return;
  }
  render(null, existing);
  existing.remove();
}

function deleteConfirmMessage(collectionName: string): string {
  return `${UI_TEXT.confirmDelete} (${collectionName})`;
}

/** Opens another search of the same collection, keeping its mark. */
function navigateToQuery(query: string, collectionId: string): void {
  window.location.assign(
    `${buildSearchUrl(parseTags(query))}${dynamicCollectionMarkHash(collectionId)}`,
  );
}

type DynamicBarProps = {
  readonly collectionId: string;
  readonly initialName: string;
  readonly storedQuery: string;
  readonly pageQuery: string;
};

function DynamicCollectionBar(props: DynamicBarProps): JSX.Element {
  const [name, setName] = useState(props.initialName);
  const [query, setQuery] = useState(props.storedQuery);
  const [dialog, setDialog] = useState<DynamicDialogKind>(DIALOG_NONE);
  const [fields, setFields] = useState<DialogFieldValues>({
    name: props.initialName,
    query: props.storedQuery,
  });
  const [renameError, setRenameError] = useState("");
  const shuffled = queryHasSortRandom(props.pageQuery);

  function closeDialog(): void {
    setDialog(DIALOG_NONE);
  }

  function openFields(kind: typeof DIALOG_EDIT_QUERY | typeof DIALOG_RENAME): void {
    setFields({ name, query });
    setRenameError("");
    setDialog(kind);
  }

  function onShuffle(): void {
    if (shuffled) {
      window.location.reload();
      return;
    }
    navigateToQuery(withSortRandom(props.pageQuery), props.collectionId);
  }

  function onOriginalOrder(): void {
    navigateToQuery(withoutSortRandom(props.pageQuery), props.collectionId);
  }

  function onEditSubmit(): void {
    if (isUnfilteredQuery(fields.query)) {
      return;
    }
    const updated = updateDynamicQuery(props.collectionId, fields.query);
    if (updated === null) {
      return;
    }
    const nextQuery = updated.query ?? serialize(updated.tags);
    setQuery(nextQuery);
    navigateToQuery(nextQuery, props.collectionId);
  }

  function onRenameSubmit(): void {
    const trimmedName = fields.name.trim();
    if (trimmedName.length === 0) {
      return;
    }
    if (isRenameTaken(props.collectionId, trimmedName)) {
      setRenameError(COLLECTION_PICKER_TEXT.nameTaken);
      return;
    }
    const renamed = renameCollection(props.collectionId, trimmedName);
    if (renamed === null) {
      return;
    }
    setName(renamed.name);
    closeDialog();
  }

  function onConfirmDelete(): void {
    const removed = deleteCollection(props.collectionId);
    if (!removed) {
      closeDialog();
      return;
    }
    const root = document.getElementById(DYNAMIC_ROOT_ID);
    if (!(root instanceof HTMLElement)) {
      return;
    }
    root.remove();
    render(null, root);
  }

  return h(
    Fragment,
    null,
    h(
      "div",
      { className: TITLE_CLASS },
      h("a", { className: BACK_CLASS, href: RDW_HASH_COLLECTIONS }, TEXT_BACK),
      h("span", { className: NAME_CLASS }, name),
      h("span", { className: KIND_CLASS }, TEXT_KIND),
    ),
    h(
      "div",
      { className: ACTIONS_CLASS },
      h(
        Button,
        {
          variant: BAR_BUTTON_VARIANT,
          size: BAR_BUTTON_SIZE,
          onClick: onShuffle,
        },
        TEXT_SHUFFLE,
      ),
      shuffled
        ? h(
            Button,
            {
              variant: BAR_BUTTON_VARIANT,
              size: BAR_BUTTON_SIZE,
              onClick: onOriginalOrder,
            },
            TEXT_ORIGINAL_ORDER,
          )
        : null,
      h(
        Button,
        {
          variant: BAR_BUTTON_VARIANT,
          size: BAR_BUTTON_SIZE,
          onClick: () => {
            openFields(DIALOG_EDIT_QUERY);
          },
        },
        TEXT_EDIT_QUERY,
      ),
      h(
        Button,
        {
          variant: BAR_BUTTON_VARIANT,
          size: BAR_BUTTON_SIZE,
          onClick: () => {
            openFields(DIALOG_RENAME);
          },
        },
        UI_TEXT.rename,
      ),
      h(
        Button,
        {
          variant: BAR_DELETE_VARIANT,
          size: BAR_BUTTON_SIZE,
          onClick: () => {
            setDialog(DIALOG_DELETE);
          },
        },
        UI_TEXT.delete,
      ),
    ),
    dialog === DIALOG_RENAME
      ? h(
          Dialog,
          { open: true, title: UI_TEXT.rename, onClose: closeDialog },
          h(
            "form",
            {
              className: DIALOG_FORM_CLASS,
              onSubmit: (event: Event) => {
                event.preventDefault();
                onRenameSubmit();
              },
            },
            h(TextField, {
              label: UI_TEXT.nameLabel,
              value: fields.name,
              onChange: (value) => {
                setFields({ name: value, query: fields.query });
                setRenameError("");
              },
            }),
            renameError.length > 0
              ? h("p", { className: RENAME_ERROR_CLASS, role: "alert" }, renameError)
              : null,
            h(
              "div",
              { className: DIALOG_ACTIONS_CLASS },
              h(
                Button,
                {
                  type: "button",
                  variant: BAR_BUTTON_VARIANT,
                  size: BAR_BUTTON_SIZE,
                  onClick: closeDialog,
                },
                UI_TEXT.cancel,
              ),
              h(
                Button,
                { type: "submit", variant: DIALOG_SAVE_VARIANT, size: BAR_BUTTON_SIZE },
                UI_TEXT.save,
              ),
            ),
          ),
        )
      : null,
    dialog === DIALOG_EDIT_QUERY
      ? h(Dialog, {
          variant: DIALOG_VARIANT_FIELDS,
          open: true,
          title: TEXT_EDIT_QUERY,
          fields,
          onFieldsChange: setFields,
          onSubmit: onEditSubmit,
          onClose: closeDialog,
          submitLabel: UI_TEXT.save,
          cancelLabel: UI_TEXT.cancel,
          nameLabel: UI_TEXT.nameLabel,
          queryLabel: TEXT_QUERY_LABEL,
          only: DIALOG_ONLY_QUERY,
          renderQueryField: (field) => h(QueryField, field),
        })
      : null,
    dialog === DIALOG_DELETE
      ? h(Dialog, {
          variant: DIALOG_VARIANT_CONFIRM,
          open: true,
          title: UI_TEXT.delete,
          message: deleteConfirmMessage(name),
          confirmLabel: UI_TEXT.confirm,
          cancelLabel: UI_TEXT.cancel,
          confirmTone: DIALOG_TONE_DANGER,
          onConfirm: onConfirmDelete,
          onClose: closeDialog,
        })
      : null,
  );
}

const FIRST_PAGE_PID = "0";

function isFirstResultsPage(search: string): boolean {
  const pid = new URLSearchParams(search).get(SEARCH_PARAM_PID);
  return pid === null || pid.length === 0 || pid === FIRST_PAGE_PID;
}

/**
 * The card cover of a dynamic collection is whatever its first results page
 * showed last. Shuffled pages and later pages are skipped. No request is made.
 */
function rememberDynamicCover(
  collectionId: string,
  tagsParam: string,
  search: string,
): void {
  if (
    isUnfilteredQuery(tagsParam) ||
    queryHasSortRandom(tagsParam) ||
    !isFirstResultsPage(search)
  ) {
    return;
  }
  setDynamicCover(collectionId, readFirstThumbUrls(document, DYNAMIC_COVER_SIZE));
  const count = readResultCount(document, tagsParam);
  if (count !== null) {
    setDynamicPostCount(collectionId, count);
  }
  // Opening the search is seeing its newest posts: the "new" mark of the card goes.
  setDynamicNewest(collectionId, readNewestPostId(document), true);
}

function mountDynamicBar(tagsParam: string, search: string): void {
  const opened = findOpenedCollection(tagsParam);
  const shown = opened ?? findDynamicCollection(tagsParam);
  if (shown !== null) {
    // Cover and count are remembered on any visit to the saved search.
    rememberDynamicCover(shown.id, tagsParam, search);
  }
  // The bar itself belongs to a visit from Collections, not to a plain search.
  if (opened === null) {
    return;
  }
  const collection = opened;
  keepMarkOnPager(collection.id);
  const bar = document.createElement("div");
  bar.id = DYNAMIC_ROOT_ID;
  bar.className = ROOT_CLASS;
  if (!placeBar(bar)) {
    return;
  }
  render(
    h(DynamicCollectionBar, {
      collectionId: collection.id,
      initialName: collection.name,
      storedQuery: storedDynamicQuery(collection),
      pageQuery: tagsParam,
    }),
    bar,
  );
}

/**
 * Takes the cover and post count of a just-saved search from the results page
 * that already shows it. No request is made.
 */
export function rememberDynamicCoverFromPage(
  collectionId: string,
  search: string,
): void {
  rememberDynamicCover(collectionId, readTagsParam(search), search);
}

const EVENT_HASHCHANGE = "hashchange";
let hashBound = false;
/** The mark the bars were last drawn for; "" for none. */
let drawnMark = "";

/**
 * A card of Collections is a link to the search with the collection's mark in
 * the hash. When the page under Collections already shows that very search
 * (the search was saved a moment ago, and Collections was opened over it), the
 * link changes nothing but the hash: the browser loads nothing, and the page
 * that comes back into view was drawn without the bar. So the bar is drawn
 * again whenever the mark in the address changes.
 */
function bindHashRedraw(ctx: FeatureContext): void {
  if (hashBound) {
    return;
  }
  hashBound = true;
  window.addEventListener(EVENT_HASHCHANGE, () => {
    const mark = readDynamicCollectionMark(window.location.hash) ?? "";
    if (mark !== drawnMark) {
      mountPlaylistBar({ ...ctx, search: window.location.search });
    }
  });
}

function mountPlaylistBar(ctx: FeatureContext): void {
  bindHashRedraw(ctx);
  drawnMark = readDynamicCollectionMark(window.location.hash) ?? "";
  removeExistingBar(document);
  removeDynamicBar(document);

  const tagsParam = readTagsParam(ctx.search);
  const queryIds = parsePlaylistQuery(tagsParam);
  if (queryIds !== null) {
    const match = findPlaylistMatch(queryIds);
    if (match !== null) {
      placeBar(createBar(match));
    }
  }

  mountDynamicBar(tagsParam, ctx.search);
}

export const playlistBarFeature: Feature = {
  id: FEATURE_ID,
  label: FEATURE_LABEL,
  settingsCaption:
    "A bar over the grid of an opened dynamic collection: its name, Shuffle, Edit query, Rename and Delete.",
  pages: [...FEATURE_PAGES],
  defaultEnabled: true,
  css: FEATURE_CSS,
  mount: mountPlaylistBar,
};
