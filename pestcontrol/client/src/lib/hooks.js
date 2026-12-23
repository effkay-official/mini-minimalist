import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api.js';

/**
 * Data-loading hooks.
 *
 * Small on purpose. The app has no cache library: every screen here is a list
 * that the office refreshes anyway, and adding TanStack Query would mean two
 * sources of truth for auth state. These hooks cover the two shapes the pages
 * actually need - "load once" and "load with filters" - plus a mutation helper
 * that centralises the error handling every form would otherwise repeat.
 */

/**
 * Runs `loader` on mount and whenever `deps` change.
 *
 * `loading` is DERIVED (has the result for the current key landed?) rather than
 * stored. A stored `loading` flag has to be set from inside the effect, which is
 * a synchronous setState during render-commit and causes an extra render pass per
 * request. Deriving it means the only setState calls happen after an await, in
 * the async callback, where they are ordinary.
 */
export function useApi(loader, deps = [], { skip = false } = {}) {
  const [reloadToken, setReloadToken] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [settledKey, setSettledKey] = useState(null);

  // Deps are primitives in practice (ids, page numbers, search terms), so
  // stringifying them is a cheap, stable identity for "these inputs changed".
  // Computed inline rather than memoised: it is a handful of small values and a
  // useMemo here would need a spread dependency list, which the linter rejects.
  const currentKey = `${JSON.stringify(deps)}|${reloadToken}`;

  const loading = !skip && settledKey !== currentKey;

  useEffect(() => {
    if (skip) return undefined;

    // Aborting on cleanup is also the stale-response guard: if deps change again
    // before this request lands, the old one is cancelled rather than racing the
    // new one to setState. Without this, a slow earlier search overwrites a
    // faster later one.
    const controller = new AbortController();

    (async () => {
      try {
        const result = await loader({ signal: controller.signal });
        if (controller.signal.aborted) return;
        setData(result);
        setError(null);
      } catch (caught) {
        if (controller.signal.aborted) return;
        setError(caught);
        setData(null);
      } finally {
        if (!controller.signal.aborted) setSettledKey(currentKey);
      }
    })();

    return () => controller.abort();
    // `loader` is intentionally excluded: pages pass an inline arrow, so it has a
    // new identity every render and including it would loop forever. `deps` is the
    // declared contract for when to reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey, skip]);

  const reload = useCallback(() => setReloadToken((n) => n + 1), []);

  return { data, error, loading, reload, setData };
}

/**
 * Wraps a mutating call: tracks pending state, surfaces the server's message, and
 * hands back the field-level map so a form can render errors under inputs.
 */
export function useMutation(mutate) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);

  const run = useCallback(
    async (...args) => {
      setPending(true);
      setError(null);
      try {
        const result = await mutate(...args);
        return { ok: true, data: result };
      } catch (caught) {
        setError(caught);
        return { ok: false, error: caught };
      } finally {
        setPending(false);
      }
    },
    [mutate],
  );

  return {
    run,
    pending,
    error,
    /** Server-sent field errors, for inline display. */
    get fieldErrors() {
      if (!error?.details || !Array.isArray(error.details)) return {};
      return error.details.reduce((acc, item) => {
        if (item?.field) acc[item.field] = item.message;
        return acc;
      }, {});
    },
  };
}

/** Debounces a fast-changing value, for search inputs. */
export function useDebounced(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** True once, then never again - used to skip the splash screen on revisits. */
export function useFirstLoad() {
  const first = useRef(true);
  useEffect(() => {
    first.current = false;
  }, []);
  return first;
}

/** Normalises anything thrown into a message safe to render. */
export function errorMessage(error) {
  if (!error) return null;
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Please try again.';
}
