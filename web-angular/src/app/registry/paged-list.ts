import { effect, inject, signal } from '@angular/core';
import type { Page } from '@dairy/shared';
import { RegistryApi } from './api';
import { urlParams } from './url-state';
/** One request identity prevents stale page responses replacing newer navigation. */
/** `extra`: page-specific filters carried in the URL with the rest (e.g. the herd's `group`). */
/** `P`: a page that carries more than its rows (e.g. the total owed). */
export function pagedList<T, P extends Page<T> = Page<T>>(kind: string, sort = 'identifier', extra: Record<string, string> = {}) {
  const api = inject(RegistryApi),
    url = urlParams({
      page: '1',
      pageSize: '25',
      search: '',
      sort,
      direction: sort === 'date' ? 'desc' : 'asc',
      ...extra,
    });
  const result = signal<P | null>(null),
    error = signal<string | null>(null),
    loading = signal(false),
    revision = signal(0);
  let request = 0;
  effect((onCleanup) => {
    const query = url.value();
    revision();
    const id = ++request;
    onCleanup(() => ++request);
    loading.set(true);
    error.set(null);
    void api
      .list<T>(kind, query)
      .then((r) => {
        if (id !== request) return;
        loading.set(false);
        result.set(r as P);
        if (r.page !== Number(query.page)) url.set({ page: '' + r.page });
      })
      .catch((e) => {
        if (id === request) error.set(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (id === request) loading.set(false);
      });
  });
  return { url, result, error, loading, refresh: () => revision.update((n) => n + 1) };
}
