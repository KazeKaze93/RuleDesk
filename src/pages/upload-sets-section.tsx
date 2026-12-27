import type { JSX } from "preact";
import { useRef, useState } from "preact/hooks";

import {
  TAG_SET_NAME_MAX,
  TAG_SET_TAGS_MAX,
  readFreshTagSets,
  writeTagSets,
  type TagSet,
} from "../site/upload-tag-sets";
import { Button, IconButton, TextField } from "../ui/kit";
import { IconPlus, IconX } from "../ui/kit/icons";
import { QueryField } from "../ui/query-field";

/**
 * The sets of tags of the Upload page, in the settings: a name and the tags
 * of each. A change is kept as it is typed; there is nothing to save.
 */

const SECTION_CLASS = "rdw-upload-sets-settings";
const ROW_CLASS = "rdw-upload-sets-settings-row";
const NAME_CLASS = "rdw-upload-sets-settings-name";
const TAGS_CLASS = "rdw-upload-sets-settings-tags";
const HINT_CLASS = "rdw-upload-sets-settings-hint";
const ACTIONS_CLASS = "rdw-upload-sets-settings-actions";

const NAME_LABEL = "Name";
const TAGS_LABEL = "Tags";
const NAME_PLACEHOLDER = "My usual tags";
const TAGS_PLACEHOLDER = "tag_one tag_two";
const ADD_LABEL = "Add a set";
const REMOVE_PREFIX = "Remove the set ";
const REMOVE_UNNAMED = "Remove this set";
const EMPTY_HINT = "No sets yet.";
const HINT =
  "A set is a button on the Upload page: it adds its tags to the Tags field, and a tag that is there already is not added twice. Tags are separated by spaces.";
const NAME_WIDTH_PX = 200;
const ICON_PX = 14;

export const UPLOAD_SETS_SECTION_CSS = `
.${SECTION_CLASS} {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.${ROW_CLASS} {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}
.${ROW_CLASS} .${NAME_CLASS} {
  flex: none;
  width: ${String(NAME_WIDTH_PX)}px;
}
.${ROW_CLASS} .${TAGS_CLASS} {
  flex: 1 1 auto;
  min-width: 0;
}
.${SECTION_CLASS} .${HINT_CLASS} {
  margin: 0;
  color: var(--rdw-muted);
  font-size: 12px;
}
.${ACTIONS_CLASS} {
  display: flex;
}
`.trim();

/** A set in the list, with a number of its own while the section is open. */
type TagSetRow = TagSet & { readonly row: number };

/**
 * The sets in storage as rows. One that is in the list already keeps its row,
 * so that the field being typed in stays with its set when another tab has
 * added or removed one before it.
 */
function toRows(
  sets: readonly TagSet[],
  known: readonly TagSetRow[],
  nextRow: () => number,
): TagSetRow[] {
  const left = [...known];
  return sets.map((set) => {
    const at = left.findIndex((item) => item.name === set.name && item.tags === set.tags);
    const [same] = at < 0 ? [] : left.splice(at, 1);
    return { name: set.name, tags: set.tags, row: same?.row ?? nextRow() };
  });
}

export function UploadSetsSection(): JSX.Element {
  const lastRow = useRef(0);
  const nextRow = (): number => {
    lastRow.current += 1;
    return lastRow.current;
  };
  const [sets, setSets] = useState<readonly TagSetRow[]>(() =>
    toRows(readFreshTagSets(), [], nextRow),
  );
  // A change is made on what is stored now, not on what this page has read:
  // the sets made in another tab stay.
  const update = (change: (rows: readonly TagSetRow[]) => readonly TagSetRow[]): void => {
    const next = change(toRows(readFreshTagSets(), sets, nextRow));
    writeTagSets(next);
    setSets(next);
  };
  const edit = (set: TagSetRow, patch: Partial<TagSet>): void => {
    const edited = { ...set, ...patch };
    update((rows) =>
      rows.some((item) => item.row === set.row)
        ? rows.map((item) => (item.row === set.row ? edited : item))
        : // Changed or removed in another tab meanwhile: what is typed here is kept.
          [...rows, edited],
    );
  };

  return (
    <section className={`rdw-section ${SECTION_CLASS}`}>
      <style>{UPLOAD_SETS_SECTION_CSS}</style>
      {sets.length === 0 ? <p className={HINT_CLASS}>{EMPTY_HINT}</p> : null}
      {sets.map((set, index) => (
        <div key={set.row} className={ROW_CLASS}>
          <TextField
            className={NAME_CLASS}
            // The names of the columns stand over the first row only.
            {...(index === 0 ? { label: NAME_LABEL } : { "aria-label": NAME_LABEL })}
            value={set.name}
            placeholder={NAME_PLACEHOLDER}
            inputAttrs={{ maxLength: TAG_SET_NAME_MAX }}
            onChange={(name) => {
              edit(set, { name });
            }}
          />
          {/* The tag being typed is completed from the site's list, as in every
              other field of tags. */}
          <QueryField
            className={TAGS_CLASS}
            {...(index === 0 ? { label: TAGS_LABEL } : { "aria-label": TAGS_LABEL })}
            value={set.tags}
            placeholder={TAGS_PLACEHOLDER}
            onChange={(tags) => {
              edit(set, { tags: tags.slice(0, TAG_SET_TAGS_MAX) });
            }}
          />
          <IconButton
            label={set.name.trim().length > 0 ? `${REMOVE_PREFIX}${set.name.trim()}` : REMOVE_UNNAMED}
            onClick={() => {
              update((rows) => rows.filter((item) => item.row !== set.row));
            }}
          >
            <IconX size={ICON_PX} />
          </IconButton>
        </div>
      ))}
      <div className={ACTIONS_CLASS}>
        <Button
          variant="secondary"
          onClick={() => {
            update((rows) => [...rows, { name: "", tags: "", row: nextRow() }]);
          }}
        >
          <IconPlus size={ICON_PX} />
          {ADD_LABEL}
        </Button>
      </div>
      <p className={HINT_CLASS}>{HINT}</p>
    </section>
  );
}
