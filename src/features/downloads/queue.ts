import * as z from "zod/mini";

import { log } from "../../log";
import {
  collectPostFiles,
  type DownloadSource,
  type PostFile,
} from "../../site/api";
import { buildFileName, downloadFile, downloadFolder } from "../../site/download";
import { runIfFree } from "../../site/tab-lock";
import { readFileMask } from "../../storage/download-name";
import { getApiCredentials } from "../../storage/api-credentials";

/**
 * The download queue. One job at a time: first the files of the job are found
 * through the API, then they are saved one after another.
 *
 * The job is stored, from its lookup on, so it survives a page change: the
 * site reloads the page on every navigation, and the tab that was downloading
 * picks the job up again by itself. A stored job in another tab, or after the
 * browser was closed, waits paused until Resume is pressed.
 *
 * There is one job in the browser, and one tab at work on it: that tab holds a
 * lock. Before each step it looks whether the stored job is still its own, so
 * Cancel in another tab stops it too.
 */

export const DOWNLOADS_JOB_KEY = "ruledesk-web.downloads";
export const DOWNLOADS_POSITION_KEY = "ruledesk-web.downloads.position";
/** Set in the tab that runs the queue, so only that tab resumes by itself. */
const RUNNING_TAB_KEY = "ruledesk-web.downloads.running";
const RUNNING_TAB_VALUE = "1";

/** Pause between two files. */
export const FILE_INTERVAL_MS = 400;
/** Wait before the one retry of a failed file. */
export const RETRY_DELAY_MS = 5000;

const NO_FILES_MESSAGE =
  "The API returned no files for this. Deleted posts have none.";
const NO_KEY_MESSAGE = "there is no API key in the settings";

const FileSchema = z.object({
  postId: z.int(),
  url: z.string(),
  rating: z.optional(z.string()),
  score: z.optional(z.number()),
  width: z.optional(z.number()),
  height: z.optional(z.number()),
  owner: z.optional(z.string()),
});

const SourceSchema = z.union([
  z.object({ kind: z.literal("query"), tags: z.string() }),
  z.object({ kind: z.literal("ids"), ids: z.array(z.int()) }),
]);

const JobSchema = z.object({
  // Absent in a job stored before 0.75.9.
  id: z.optional(z.string()),
  label: z.string(),
  folder: z.string(),
  // Absent in a job stored by an older version, and in one that is not a selection.
  selected: z.optional(z.int()),
  files: z.array(FileSchema),
  /** While the files are still being looked up: what for, and how far the lookup is. */
  lookup: z.optional(z.object({ source: SourceSchema, next: z.int() })),
});

const PositionSchema = z.object({
  /** Whose position it is: tells a tab that its job was cancelled or replaced in another one. */
  id: z.optional(z.string()),
  next: z.int(),
  failed: z.array(z.int()),
  /** Why the job waits, when it does; empty after Pause. */
  reason: z.optional(z.string()),
});

type Job = z.infer<typeof JobSchema>;

export type DownloadPhase =
  | "idle"
  | "collecting"
  | "running"
  | "paused"
  | "done"
  | "error";

export type DownloadState = {
  readonly phase: DownloadPhase;
  readonly label: string;
  /** How many posts were picked by hand, when the job is a selection; null for a whole search or collection. */
  readonly selected: number | null;
  /** How many posts are looked up while collecting, when that is known beforehand; null for a search. */
  readonly expected: number | null;
  /** Files found so far while collecting; all files of the job afterwards. */
  readonly total: number;
  readonly done: number;
  readonly failed: number;
  /** Why the job stopped, when `phase` is "error"; why it waits, when it was not the user who paused it. */
  readonly message: string;
  /** True when a paused job was still looking its files up: `total` is what was found so far. */
  readonly lookingUp?: boolean;
};

/**
 * The pause of a stored job found in a tab that was not the one downloading
 * it. A tab opened after the browser was closed is such a tab too, and the two
 * cannot be told apart, so the words cover both.
 */
export const PAUSED_ELSEWHERE = "started in another tab or session";
/** The job shown is at work in another tab at this moment. */
export const RUNNING_ELSEWHERE = "Running in another tab";
/** Said to a job that was not started. */
export const BUSY_ELSEWHERE =
  "Another tab is downloading now. Start this again when it has finished.";

/** What a job is to the user: everything a source names, or posts picked by hand. */
export type DownloadScope = "all" | "selection";
const DEFAULT_SCOPE: DownloadScope = "all";

/** Held by the tab at work, from the lookup to the last file; free while the job is paused. */
const WORK_LOCK = "ruledesk-web.downloads";
/** A page just left gives its lock up a moment after the next one starts. */
export const LOCK_RETRY_MS = 1000;
/** How often what the lookup has found is written down: a page change loses no more than this. */
export const LOOKUP_SAVE_MS = 10_000;
const EVENT_VISIBILITY = "visibilitychange";

const IDLE: DownloadState = {
  phase: "idle",
  label: "",
  selected: null,
  expected: null,
  total: 0,
  done: 0,
  failed: 0,
  message: "",
};

type Listener = (state: DownloadState) => void;

let state: DownloadState = IDLE;
let job: Job | null = null;
let next = 0;
let failed: number[] = [];
/** Bumped on every start, resume and cancel: the work of an older one stops. */
let runToken = 0;
/** The run whose files are being saved now. */
let savingToken: number | null = null;
/** Pause was pressed: the work stops after the file in flight. */
let pausing = false;
/** Lets the lock go without waiting for the file in flight (Cancel). */
let letGo: (() => void) | null = null;
let watching = false;
const listeners = new Set<Listener>();

function emit(nextState: DownloadState): void {
  state = nextState;
  for (const listener of listeners) {
    listener(state);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function markRunningTab(running: boolean): void {
  try {
    if (running) {
      window.sessionStorage.setItem(RUNNING_TAB_KEY, RUNNING_TAB_VALUE);
    } else {
      window.sessionStorage.removeItem(RUNNING_TAB_KEY);
    }
  } catch (error) {
    log.warn("downloads: session storage unavailable", error);
  }
}

function isRunningTab(): boolean {
  try {
    return window.sessionStorage.getItem(RUNNING_TAB_KEY) === RUNNING_TAB_VALUE;
  } catch {
    return false;
  }
}

function saveJob(): void {
  GM_setValue(DOWNLOADS_JOB_KEY, job);
}

function savePosition(reason?: string): void {
  GM_setValue(DOWNLOADS_POSITION_KEY, {
    ...(job?.id === undefined ? {} : { id: job.id }),
    next,
    failed,
    ...(reason === undefined ? {} : { reason }),
  });
}

function clearStored(): void {
  GM_setValue(DOWNLOADS_JOB_KEY, null);
  GM_setValue(DOWNLOADS_POSITION_KEY, null);
  markRunningTab(false);
}

/** False once the job was cancelled in another tab, or another one took its place. */
function isStillStored(): boolean {
  const position = PositionSchema.safeParse(GM_getValue(DOWNLOADS_POSITION_KEY));
  return position.success && position.data.id === job?.id;
}

function forgetJob(): void {
  job = null;
  next = 0;
  failed = [];
  pausing = false;
}

/** Takes the stored job as this tab's; returns why it waits, or null when there is no job. */
function takeStored(): { readonly reason: string } | null {
  const storedJob = JobSchema.safeParse(GM_getValue(DOWNLOADS_JOB_KEY));
  if (!storedJob.success) {
    return null;
  }
  const position = PositionSchema.safeParse(GM_getValue(DOWNLOADS_POSITION_KEY));
  const known = position.success && position.data.id === storedJob.data.id;
  job = storedJob.data;
  next = known ? Math.min(position.data.next, job.files.length) : 0;
  failed = known ? [...position.data.failed] : [];
  if (!known) {
    // A job left without its position: the tab at work looks for it.
    savePosition();
  }
  return { reason: (known ? position.data.reason : undefined) ?? PAUSED_ELSEWHERE };
}

function progress(phase: DownloadPhase, message = ""): DownloadState {
  const lookup = job?.lookup;
  return {
    phase,
    label: job?.label ?? state.label,
    selected: job === null ? state.selected : (job.selected ?? null),
    // A list of ids is looked up post by post, so its length is the total; a search has none.
    expected: lookup?.source.kind === "ids" ? lookup.source.ids.length : null,
    total: job?.files.length ?? state.total,
    done: next - failed.length,
    failed: failed.length,
    message,
    ...(lookup === undefined ? {} : { lookingUp: true }),
  };
}

/** Ends a job that found nothing to save, with the reason in the panel. */
function endWithError(message: string): void {
  const ended = progress("error", message);
  clearStored();
  forgetJob();
  emit({ ...IDLE, phase: "error", label: ended.label, selected: ended.selected, message });
}

/** Leaves the job where it is, to go on with Resume. */
function waitForUser(reason: string): void {
  if (!isStillStored()) {
    dropJob();
    return;
  }
  markRunningTab(false);
  savePosition(reason);
  emit(progress("paused", reason));
}

/** The job is gone from the storage, by another tab's hand. */
function dropJob(): void {
  runToken += 1;
  markRunningTab(false);
  forgetJob();
  emit(IDLE);
}

type Saved = "saved" | "failed" | "stopped";

/** Saves a file, with one retry, unless the run was paused or cancelled before it. */
async function saveOne(
  file: PostFile,
  folder: string,
  isStopped: () => boolean,
): Promise<Saved> {
  const name = `${folder}/${buildFileName(readFileMask(), file)}`;
  try {
    await downloadFile(file.url, name);
    return "saved";
  } catch (first) {
    log.warn("downloads: file failed, retrying once", file.postId, first);
  }
  await sleep(RETRY_DELAY_MS);
  if (isStopped()) {
    return "stopped";
  }
  try {
    await downloadFile(file.url, name);
    return "saved";
  } catch (second) {
    log.warn("downloads: file failed", file.postId, second);
    return "failed";
  }
}

/**
 * Finds the files of the job, going on from what was found before. What was
 * found is never thrown away: a request that fails leaves the job waiting for
 * Resume. False when there is nothing to save now.
 */
async function lookUp(current: Job, token: number): Promise<boolean> {
  const { lookup } = current;
  if (lookup === undefined) {
    return true;
  }
  const credentials = getApiCredentials();
  if (credentials === null) {
    waitForUser(NO_KEY_MESSAGE);
    return false;
  }
  emit(progress("collecting"));
  let writtenAt = Date.now();
  try {
    current.files = await collectPostFiles(lookup.source, {
      credentials,
      from: { files: current.files, next: lookup.next },
      onProgress: (_found, reached) => {
        if (token !== runToken) {
          return;
        }
        if (!isStillStored()) {
          dropJob();
          return;
        }
        current.files = [...reached.files];
        lookup.next = reached.next;
        if (Date.now() - writtenAt >= LOOKUP_SAVE_MS) {
          writtenAt = Date.now();
          saveJob();
        }
        emit(progress("collecting"));
      },
      isCancelled: () => token !== runToken,
    });
  } catch (error) {
    if (token !== runToken) {
      return false;
    }
    if (!isStillStored()) {
      dropJob();
      return false;
    }
    const reason = error instanceof Error ? error.message : String(error);
    log.warn("downloads: collecting failed", reason);
    if (current.files.length === 0) {
      endWithError(reason);
    } else {
      saveJob();
      waitForUser(reason);
    }
    return false;
  }
  if (token !== runToken) {
    return false;
  }
  if (!isStillStored()) {
    dropJob();
    return false;
  }
  if (current.files.length === 0) {
    endWithError(NO_FILES_MESSAGE);
    return false;
  }
  delete current.lookup;
  saveJob();
  savePosition();
  return true;
}

async function saveFiles(current: Job, token: number): Promise<void> {
  emit(progress("running"));
  while (next < current.files.length) {
    const file = current.files[next];
    if (file === undefined) {
      break;
    }
    const saved = await saveOne(file, current.folder, () => token !== runToken || pausing);
    if (token !== runToken) {
      return;
    }
    if (!isStillStored()) {
      dropJob();
      return;
    }
    if (saved === "stopped") {
      return;
    }
    if (saved === "failed") {
      failed.push(file.postId);
    }
    // Counted also when Pause was pressed meanwhile: it was saved, and Resume
    // would save it a second time.
    next += 1;
    savePosition(pausing ? "" : undefined);
    emit(progress(pausing ? "paused" : "running"));
    if (next < current.files.length) {
      if (!pausing) {
        await sleep(FILE_INTERVAL_MS);
      }
      if (token !== runToken || pausing) {
        return;
      }
    }
  }
  clearStored();
  emit(progress("done"));
  forgetJob();
}

/** The work on the job of this tab, under the lock, until it ends, waits or is cancelled. */
function work(token: number): Promise<void> {
  const current = job;
  if (current === null) {
    return Promise.resolve();
  }
  markRunningTab(true);
  const perform = async (): Promise<void> => {
    if (!(await lookUp(current, token))) {
      return;
    }
    savingToken = token;
    try {
      await saveFiles(current, token);
    } finally {
      if (savingToken === token) {
        savingToken = null;
      }
    }
  };
  // Cancel does not wait for a file in flight, which can take minutes.
  const cancelled = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  return Promise.race([perform(), cancelled]);
}

/** Runs under the lock of the downloads; false when another tab holds it. */
async function underLock(run: () => Promise<void>): Promise<boolean> {
  if ((await runIfFree(WORK_LOCK, run)).free) {
    return true;
  }
  await sleep(LOCK_RETRY_MS);
  return (await runIfFree(WORK_LOCK, run)).free;
}

export function getDownloadState(): DownloadState {
  return state;
}

export function subscribeDownloads(listener: Listener): () => void {
  listeners.add(listener);
  return (): void => {
    listeners.delete(listener);
  };
}

/** True while a job is being collected, saved, or waits paused. */
export function isDownloadBusy(): boolean {
  return (
    state.phase === "collecting" || state.phase === "running" || state.phase === "paused"
  );
}

/**
 * Starts a job: asks the API for the files, then saves them into
 * the job's folder (see `downloadFolder`). Does nothing while another job is busy or when no API
 * key is stored. A job of another tab is never replaced: one at work there is
 * named as the reason, one that waits is shown instead.
 */
export async function startDownload(
  label: string,
  source: DownloadSource,
  scope: DownloadScope = DEFAULT_SCOPE,
): Promise<void> {
  if (getApiCredentials() === null || isDownloadBusy()) {
    return;
  }
  runToken += 1;
  const token = runToken;
  forgetJob();
  const selected = scope === "selection" && source.kind === "ids" ? source.ids.length : null;
  const started: Job = {
    id: crypto.randomUUID(),
    label,
    folder: downloadFolder(label),
    files: [],
    ...(selected === null ? {} : { selected }),
    lookup: {
      source: source.kind === "ids" ? { kind: "ids", ids: [...source.ids] } : { ...source },
      next: 0,
    },
  };
  job = started;
  emit(progress("collecting"));
  const free = await underLock(async () => {
    if (token !== runToken) {
      return;
    }
    const waiting = takeStored();
    if (waiting !== null) {
      emit(progress("paused", waiting.reason));
      return;
    }
    job = started;
    saveJob();
    savePosition();
    await work(token);
  });
  if (!free && token === runToken) {
    forgetJob();
    emit({ ...IDLE, phase: "error", label, selected, message: BUSY_ELSEWHERE });
  }
}

/** Stops after the file in flight; the job stays stored. */
export function pauseDownload(): void {
  if (state.phase !== "running") {
    return;
  }
  pausing = true;
  waitForUser("");
}

/** Goes on with the stored job, from where any tab has left it. */
async function goOn(): Promise<void> {
  runToken += 1;
  const token = runToken;
  pausing = false;
  emit(progress(job?.lookup === undefined ? "running" : "collecting"));
  const free = await underLock(async () => {
    if (token !== runToken) {
      return;
    }
    if (pausing) {
      // Pause was pressed before the lock came.
      return;
    }
    if (takeStored() === null) {
      // Finished or cancelled in another tab.
      dropJob();
      return;
    }
    savePosition();
    await work(token);
  });
  if (!free && token === runToken) {
    markRunningTab(false);
    showStored(RUNNING_ELSEWHERE);
  }
}

/** Shows the stored job as it is now, waiting; closes the panel when there is none. */
function showStored(message?: string): void {
  const stored = takeStored();
  if (stored === null) {
    dropJob();
    return;
  }
  emit(progress("paused", message ?? stored.reason));
}

export function resumeDownload(): void {
  if (state.phase !== "paused" || job === null) {
    return;
  }
  if (savingToken === runToken) {
    // The file in flight when Pause was pressed is not saved yet: the same
    // run goes on after it.
    pausing = false;
    markRunningTab(true);
    savePosition();
    emit(progress("running"));
    return;
  }
  void goOn();
}

/** Drops the job, in whichever tab it is at work, or closes the finished one. Saved files stay. */
export function cancelDownload(): void {
  const stored = job !== null && isStillStored();
  runToken += 1;
  letGo?.();
  letGo = null;
  if (stored) {
    clearStored();
  }
  markRunningTab(false);
  forgetJob();
  emit(IDLE);
}

/** A waiting job may have gone on, or ended, in another tab: the panel says what is so now. */
async function refreshWaiting(): Promise<void> {
  const isWaiting = (): boolean =>
    state.phase === "paused" && job !== null && savingToken !== runToken;
  if (!isWaiting()) {
    return;
  }
  const token = runToken;
  const { free } = await runIfFree(WORK_LOCK, () => Promise.resolve());
  if (token === runToken && isWaiting()) {
    showStored(free ? undefined : RUNNING_ELSEWHERE);
  }
}

function onVisibility(): void {
  if (!document.hidden) {
    void refreshWaiting();
  }
}

/**
 * Call once per page load. Picks a stored job up: the tab that was running
 * it continues, any other tab shows it paused.
 */
export function restoreDownloads(): void {
  if (!watching) {
    watching = true;
    document.addEventListener(EVENT_VISIBILITY, onVisibility);
  }
  if (state.phase !== "idle") {
    return;
  }
  const stored = takeStored();
  if (stored === null) {
    return;
  }
  if (isRunningTab()) {
    void goOn();
    return;
  }
  // The panel says why it stands and what to press.
  emit(progress("paused", stored.reason));
  void refreshWaiting();
}

/** Forgets the in-memory job without touching storage (tests). */
export function resetDownloadsState(): void {
  runToken += 1;
  letGo?.();
  letGo = null;
  document.removeEventListener(EVENT_VISIBILITY, onVisibility);
  watching = false;
  forgetJob();
  state = IDLE;
  listeners.clear();
}
