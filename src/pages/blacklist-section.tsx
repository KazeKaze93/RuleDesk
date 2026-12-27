import { useTagKindLookup } from "../ui/use-tag-kinds";
import { chipKindOfTag } from "../ui/tag-chip-kind";
import type { JSX } from "preact";
import { render as preactRender } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import {
  createAutocompleteQuerier,
  type AutocompleteSuggestion,
} from "../site/autocomplete";
import {
  BLACKLIST_SAVED,
  BLACKLIST_TOO_LONG,
  readSiteBlacklist,
  writeSiteBlacklist,
} from "../site/blacklist";
import { AutocompleteField, Button, Chip, SectionLabel } from "../ui/kit";

const SECTION_CLASS = "rdw-blacklist";
const CHIPS_CLASS = "rdw-blacklist-chips";
const ADD_ROW_CLASS = "rdw-blacklist-add-row";
const HINT_CLASS = "rdw-blacklist-hint";
const ERROR_CLASS = "rdw-blacklist-error";

const ADD_LABEL = "Add a tag";
const ADD_BUTTON = "Add";
const PERMANENT_HINT =
  "Stored in this browser's site cookie. The list in your account settings is not changed and may overwrite this one after you log in again.";
const TOO_LONG_MESSAGE =
  "Not saved: the list is too long. The site keeps it in a cookie, and a browser holds about 4 KB in one. Remove some tags to make room.";
const REFUSED_MESSAGE =
  "Not saved: the browser did not accept the site's cookie. Check that cookies are allowed for this site.";
const ADD_INPUT_ID = "rdw-blacklist-add";
const TAG_SPLIT_PATTERN = /[, ]+/;

/** Layout CSS for the blacklist section (chips come from kit Chip). */
export const BLACKLIST_SECTION_CSS = `
.${SECTION_CLASS} {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.${SECTION_CLASS} .${CHIPS_CLASS} {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.${SECTION_CLASS} .${ADD_ROW_CLASS} {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: flex-end;
}
.${SECTION_CLASS} .${ADD_ROW_CLASS} .rdw-field,
.${SECTION_CLASS} .${ADD_ROW_CLASS} .rdw-ac {
  flex: 1 1 12rem;
  margin: 0;
}
.${SECTION_CLASS} .${HINT_CLASS} {
  margin: 0;
  color: var(--rdw-muted);
  font-size: 12px;
}
.${SECTION_CLASS} .${ERROR_CLASS} {
  margin: 0;
  color: var(--rdw-danger);
  font-size: 12px;
}
`.trim();

function parseAddTokens(raw: string): string[] {
  const result: string[] = [];
  for (const part of raw.split(TAG_SPLIT_PATTERN)) {
    const trimmed = part.trim();
    if (trimmed.length === 0) {
      continue;
    }
    result.push(trimmed);
  }
  return result;
}

/** Writes the list; the words of why it was not saved, or "" when it was. */
function persistTags(tags: readonly string[]): string {
  const result = writeSiteBlacklist([...tags]);
  if (result === BLACKLIST_SAVED) {
    return "";
  }
  return result === BLACKLIST_TOO_LONG ? TOO_LONG_MESSAGE : REFUSED_MESSAGE;
}

export type BlacklistSectionProps = {
  readonly includeHeading?: boolean;
};

export function BlacklistSection(
  props: BlacklistSectionProps = {},
): JSX.Element {
  const includeHeading = props.includeHeading !== false;
  const [tags, setTags] = useState<string[]>(() => readSiteBlacklist());
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [suggestions, setSuggestions] = useState<
    readonly AutocompleteSuggestion[]
  >([]);
  const querierRef = useRef(createAutocompleteQuerier());
  // The dot of a tag not met on the site yet takes its colour once the site says its kind.
  useTagKindLookup(tags);

  useEffect(() => {
    const querier = querierRef.current;
    return () => {
      querier.cancel();
    };
  }, []);

  const addTokens = useCallback((): void => {
    const tokens = parseAddTokens(draft);
    if (tokens.length === 0) {
      return;
    }
    const failure = persistTags([...readSiteBlacklist(), ...tokens]);
    setTags(readSiteBlacklist());
    setError(failure);
    setSuggestions([]);
    querierRef.current.cancel();
    if (failure.length === 0) {
      setDraft("");
    }
  }, [draft]);

  return (
    <>
      <style>{BLACKLIST_SECTION_CSS}</style>
      <section className={`rdw-section ${SECTION_CLASS}`}>
        {includeHeading ? <SectionLabel>Blacklist</SectionLabel> : null}
        <form
          className={ADD_ROW_CLASS}
          onSubmit={(event) => {
            event.preventDefault();
            addTokens();
          }}
        >
          <AutocompleteField
            id={ADD_INPUT_ID}
            label={ADD_LABEL}
            value={draft}
            suggestions={suggestions}
            onChange={(value) => {
              setDraft(value);
              setError("");
              querierRef.current.query(value, setSuggestions);
            }}
            onSelect={() => {
              querierRef.current.cancel();
              setSuggestions([]);
            }}
          />
          <Button type="submit" variant="primary">
            {ADD_BUTTON}
          </Button>
        </form>
        {error.length > 0 ? (
          <p className={ERROR_CLASS} role="alert">
            {error}
          </p>
        ) : null}
        <ul className={CHIPS_CLASS}>
          {tags.map((tag) => (
            <li key={tag}>
              <Chip
                label={tag}
                variant="dot"
                kind={chipKindOfTag(tag)}
                onRemove={() => {
                  const next = readSiteBlacklist().filter(
                    (entry) => entry !== tag,
                  );
                  setError(persistTags(next));
                  setTags(readSiteBlacklist());
                }}
              />
            </li>
          ))}
        </ul>
        {/* The list is what one comes for; the note about the cookie is under it. */}
        <p className={HINT_CLASS}>{PERMANENT_HINT}</p>
      </section>
    </>
  );
}

/** Imperative mount for smoke tests and non-Preact callers. */
export function createBlacklistSection(): HTMLElement {
  const root = document.createElement("div");
  preactRender(<BlacklistSection />, root);
  return root;
}
