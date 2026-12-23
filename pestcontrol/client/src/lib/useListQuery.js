import { useCallback, useState } from 'react';
import { useApi } from './hooks.js';

/**
 * Paginated list state, shared by every list screen.
 *
 * Owns the three things every list needs and every list gets subtly wrong on its
 * own: the current page, the active filters, and the reset-to-page-1-when-filters-
 * change rule (without which filtering from page 3 shows an empty page).
 *
 * `fetcher` is called with the merged { page, limit, ...filters } params.
 *
 * `extraParams` carries values that change on a timer rather than on a click -
 * a debounced search box, chiefly. They are merged last and keyed like filters,
 * but they are deliberately NOT part of the filter state, so changing one does
 * not reset the page the way changing a filter button does.
 */
export function useListQuery(fetcher, { initialFilters = {}, limit = 20, extraParams = {} } = {}) {
  const [page, setPage] = useState(1);
  const [filters, setFiltersState] = useState(initialFilters);
  const [limitState, setLimit] = useState(limit);

  const { data, error, loading, reload, setData } = useApi(
    () => fetcher({ page, limit: limitState, ...filters, ...extraParams }),
    [page, limitState, JSON.stringify(filters), JSON.stringify(extraParams)],
  );

  /** Replace filters and go back to page 1 - page 4 of the old filter is meaningless. */
  const setFilters = useCallback((next) => {
    setFiltersState(next);
    setPage(1);
  }, []);

  /** Merge one filter, leaving the rest intact. */
  const setFilter = useCallback((key, value) => {
    setFiltersState((current) => {
      const next = { ...current };
      if (value === '' || value === undefined || value === null) delete next[key];
      else next[key] = value;
      return next;
    });
    setPage(1);
  }, []);

  const reset = useCallback(() => {
    setFiltersState(initialFilters);
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // `items` and `meta` come from the domain layer's { items, meta } contract.
  const items = data?.items ?? [];
  const meta = data?.meta ?? { page, limit: limitState, total: 0, totalPages: 0 };

  return {
    items,
    meta,
    page,
    limit: limitState,
    filters,
    loading,
    error,
    setPage,
    setLimit,
    setFilter,
    setFilters,
    reset,
    reload,
    setData,
  };
}
