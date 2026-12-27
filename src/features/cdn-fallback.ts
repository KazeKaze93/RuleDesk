import { GIF_PLAYING_ATTRIBUTE, isGifUrl } from "./gif-post";
import type { Feature, FeatureContext } from "./types";

/**
 * When the image of a post fails to load, tries the same file on the site's
 * other image servers, one after another.
 *
 * The host list comes from the desktop RuleDesk, where it served API file
 * addresses. A retry happens only after a real load error, at most once per
 * host for each file, and only for an address on one of these hosts.
 *
 * A GIF that no server gives goes back to the still copy the site had put on
 * the page (gif-post.ts points the picture at the GIF).
 */

const FEATURE_ID = "cdn-fallback";
const FEATURE_LABEL = "Retry a failed post image on other servers";
const FEATURE_PAGES = ["post"] as const;

const POST_IMAGE_SELECTOR = "img#image";
const EVENT_ERROR = "error";

/** Image servers, in the order they are tried. */
export const CDN_IMAGE_HOSTS: readonly string[] = [
  "wimg.rule34.xxx",
  "img.rule34.xxx",
  "us.rule34.xxx",
  "api-cdn.rule34.xxx",
];

/**
 * The same address on the next server that was not tried yet, or null when
 * the address is not on a known server or every server was tried.
 */
export function nextCdnUrl(current: string, tried: ReadonlySet<string>): string | null {
  let url: URL;
  try {
    url = new URL(current, window.location.href);
  } catch {
    return null;
  }
  if (!CDN_IMAGE_HOSTS.includes(url.hostname)) {
    return null;
  }
  for (const host of CDN_IMAGE_HOSTS) {
    if (host === url.hostname || tried.has(host)) {
      continue;
    }
    url.hostname = host;
    return url.href;
  }
  return null;
}

/** The server and the file of an address; null when it is no address. */
function partsOf(address: string): { readonly host: string; readonly path: string } | null {
  try {
    const url = new URL(address, window.location.href);
    return { host: url.hostname, path: url.pathname };
  } catch {
    return null;
  }
}

function mountCdnFallback(_ctx: FeatureContext): void {
  const image = document.querySelector(POST_IMAGE_SELECTOR);
  if (!(image instanceof HTMLImageElement)) {
    return;
  }
  /** The servers tried, by file: the still copy and the GIF are two files. */
  const triedByPath = new Map<string, Set<string>>();
  const first = image.getAttribute("src") ?? "";
  let still = first.length > 0 && !isGifUrl(first) ? first : null;

  const tryNext = (): void => {
    const current = image.getAttribute("src") ?? "";
    const parts = partsOf(current);
    if (parts === null) {
      return;
    }
    const tried = triedByPath.get(parts.path) ?? new Set<string>();
    tried.add(parts.host);
    triedByPath.set(parts.path, tried);
    const next = nextCdnUrl(current, tried);
    if (next !== null) {
      if (!isGifUrl(next)) {
        still = next;
      }
      image.setAttribute("src", next);
    } else if (isGifUrl(current) && still !== null) {
      image.removeAttribute(GIF_PLAYING_ATTRIBUTE);
      image.setAttribute("src", still);
    }
  };
  image.addEventListener(EVENT_ERROR, tryNext);
  // It may have failed before the script came: that error is not told again.
  if (first.length > 0 && image.complete && image.naturalWidth === 0) {
    tryNext();
  }
}

export const cdnFallbackFeature: Feature = {
  id: FEATURE_ID,
  label: FEATURE_LABEL,
  pages: [...FEATURE_PAGES],
  defaultEnabled: true,
  css: "",
  mount: mountCdnFallback,
};
