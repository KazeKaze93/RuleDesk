import { EXCLUDE_PREFIX } from "../config/constants";

const META_SEPARATOR = ":";

/**
 * The names of the site's metatags. Only these make a token a filter: a colon
 * alone does not, tags such as `re:zero` have it too.
 */
const META_NAMES: ReadonlySet<string> = new Set([
  "sort",
  "user",
  "md5",
  "rating",
  "parent",
  "width",
  "height",
  "score",
  "aspectratio",
  "aspectratiof",
  "sourcedomains",
  "source",
  "id",
]);

/** `sort:random`, `score:>=10`, `-rating:safe`: a filter of the search, not a tag. */
export function isMetatag(token: string): boolean {
  const bare = token.startsWith(EXCLUDE_PREFIX) ? token.slice(EXCLUDE_PREFIX.length) : token;
  const at = bare.indexOf(META_SEPARATOR);
  return at > 0 && META_NAMES.has(bare.slice(0, at).toLowerCase());
}
