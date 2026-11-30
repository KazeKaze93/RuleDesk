/**
 * The id of the user whose favorites the menu item "Favorites" opens, kept in
 * the site's localStorage so that the menu can be built before the first paint.
 *
 * The site's own "My Favorites" link carries the id, but not every page of the
 * site has that link (Comments has none: seen on the site, 21.11.2026). There
 * the item was put in only after the paint, from the id kept with the
 * favorites sync, and pushed the items after it to the right.
 *
 * The id is not read from the site's cookies. It is the one the script took
 * from the site's menu link, and keeps with the favorites sync as well. Never
 * from the address of a Favorites page: that may be another user's.
 */

import { FAVORITES_PAGE, SEARCH_PARAM_ID } from "../config/constants";
import { MY_FAVORITES_CONTAINER_ID } from "../pages/constants";
import { detectPageKind } from "../site/pages";

export const FAVORITES_USER_KEY = "ruledesk-web.favorites-user";
const POSITIVE_INT = /^[1-9]\d*$/;

/** The kept id as text, or null when none is kept or it is not a number. */
export function readFavoritesUser(): string | null {
  try {
    const raw = window.localStorage.getItem(FAVORITES_USER_KEY);
    return raw !== null && POSITIVE_INT.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function rememberFavoritesUser(userId: number): void {
  if (!Number.isInteger(userId) || userId <= 0) {
    return;
  }
  try {
    const text = String(userId);
    if (window.localStorage.getItem(FAVORITES_USER_KEY) !== text) {
      window.localStorage.setItem(FAVORITES_USER_KEY, text);
    }
  } catch {
    // No storage: the item comes after the paint, as before.
  }
}

/** The site's own "My Favorites" link in the menu; it carries the user's id. */
const MY_FAVORITES_LINK_SELECTOR = `li#${MY_FAVORITES_CONTAINER_ID} a[href*="page=${FAVORITES_PAGE}"]`;

function positiveIdText(value: string | null | undefined): string | null {
  return value !== null && value !== undefined && POSITIVE_INT.test(value) ? value : null;
}

/** The id in the site's own menu link, or null when the page has no such link. */
export function readFavoritesUserFromMenu(root: ParentNode = document): string | null {
  const href = root.querySelector(MY_FAVORITES_LINK_SELECTOR)?.getAttribute("href");
  if (href === null || href === undefined) {
    return null;
  }
  try {
    return positiveIdText(new URL(href, window.location.href).searchParams.get(SEARCH_PARAM_ID));
  } catch {
    return null;
  }
}

/**
 * True on the Favorites page of another user (`page=favorites&s=view&id=X`,
 * X not the user's own id). Everything the script draws or keeps on the
 * Favorites page comes from the user's own favorites, and is left out there:
 * the site's grid is shown as it is, and nothing of it is stored.
 *
 * The own id comes from the site's menu link, else from the one kept by the
 * menu code. When neither is known, a page with an id is taken as someone
 * else's: the script has nothing of its own to show then anyway. A favorites
 * address without an id is taken as the user's own.
 */
export function isForeignFavoritesPage(
  search: string = window.location.search,
  root: ParentNode = document,
): boolean {
  if (detectPageKind(search) !== "favorites") {
    return false;
  }
  const pageUser = positiveIdText(new URLSearchParams(search).get(SEARCH_PARAM_ID));
  if (pageUser === null) {
    return false;
  }
  const ownUser = readFavoritesUserFromMenu(root) ?? readFavoritesUser();
  return ownUser !== pageUser;
}
