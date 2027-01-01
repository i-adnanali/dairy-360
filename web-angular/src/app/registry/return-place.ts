// Coming back keeps your place. The scroller is <main>, which the router's own
// scroll restoration does not cover, so a page reached with Back opened at its top.
import { afterNextRender, DestroyRef, inject, Injector } from '@angular/core';
import { Router } from '@angular/router';

/** What one page remembers between visits. Keep it beside the component, not in it. */
export interface Place {
  top: number;
}

/**
 * Remember how far down a page was, and return there after Back. `restore` is
 * for when the content is on screen; only its first call does anything.
 * MUST be called in an injection context.
 */
export function returnPlace(place: Place): { back: boolean; restore: () => void } {
  const injector = inject(Injector);
  const back = inject(Router).getCurrentNavigation()?.trigger === 'popstate';
  // Opened by a link: it starts at the top, and the old place is over.
  if (!back) place.top = 0;
  // Recorded as the reader scrolls: by the time a destroy hook runs, this
  // page's content is already gone and <main> has collapsed to the top.
  const main = document.querySelector('main');
  const onScroll = () => (place.top = main?.scrollTop ?? 0);
  main?.addEventListener('scroll', onScroll, { passive: true });
  inject(DestroyRef).onDestroy(() => main?.removeEventListener('scroll', onScroll));
  // The shell scrolls a new page to its top, which also counts as scrolling.
  let top = back ? place.top : 0;
  const restore = () => {
    if (!top) return;
    const to = top;
    top = 0;
    afterNextRender(() => document.querySelector('main')?.scrollTo({ top: to }), { injector });
  };
  return { back, restore };
}
