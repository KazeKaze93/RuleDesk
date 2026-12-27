/**
 * One thing at a time across the tabs of the browser. The browser itself keeps
 * the lock (`navigator.locks`) and gives it up when the tab is closed or leaves
 * the page, so there is nothing to refresh: a time written to the storage goes
 * stale while a tab waits a minute, or while the browser slows a hidden one.
 *
 * Every browser the script runs in has it. Where it is missing (jsdom) the
 * lock holds within the tab only.
 */

const heldHere = new Set<string>();

export type LockedRun<T> =
  | { readonly free: true; readonly value: T }
  | { readonly free: false };

/** Runs `run` unless this lock is held, here or in another tab; does not wait for it. */
export async function runIfFree<T>(name: string, run: () => Promise<T>): Promise<LockedRun<T>> {
  if (heldHere.has(name)) {
    return { free: false };
  }
  heldHere.add(name);
  try {
    if (!("locks" in navigator)) {
      return { free: true, value: await run() };
    }
    let outcome: LockedRun<T> = { free: false };
    await navigator.locks.request(name, { ifAvailable: true }, async (lock) => {
      if (lock !== null) {
        outcome = { free: true, value: await run() };
      }
    });
    return outcome;
  } finally {
    heldHere.delete(name);
  }
}

/** Runs `run` once no other tab is inside the same lock. For short steps only: the others wait. */
export async function runInTurn(name: string, run: () => void): Promise<void> {
  if (!("locks" in navigator)) {
    run();
    return;
  }
  await navigator.locks.request(name, () => {
    run();
  });
}
