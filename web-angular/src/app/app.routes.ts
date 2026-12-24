// The app's routes.
//
// ---------------------------------------------------------------------------
// URLs NAME THINGS; THE NAV GROUPS BY ACTIVITY. THEY ARE DIFFERENT JOBS.
// ---------------------------------------------------------------------------
// registry-shell.ts groups the nav as RECORD versus REVIEW, which is what you
// came here to do. This table groups by SUBJECT, which is what a link points
// at. A URL that encoded the mood you were in -- /record/milking -- would put
// the same subject in two places and mean nothing to anyone receiving it.
//
// The three prefixes are the three axes the design documents already argue for
// and are not invented here: the animal record (docs/records/REGISTRY.md), milk and its
// counterparties (docs/records/REGISTRY_SALES.md, "a different axis ... the first registry
// tables with no animal_id"), and the people the farm employs
// (docs/records/REGISTRY_PAYROLL.md §1, "a third axis"). Step 5's breeding events, feed and
// treatment land under /animals; quality pricing lands under /milk; absences
// land under /labour. That is the whole reason for the depth -- a flat space
// was fine at five screens and would need this restructure again at fifteen.
//
// ---------------------------------------------------------------------------
// WHY / IS NO LONGER /herd
// ---------------------------------------------------------------------------
// It used to redirect there, and the reason was written down: "this build
// exists to enter a herd, and the entry surface being one click deep would cost
// a click ~35 times in the first session." That was an argument about the
// BACKFILL, which OPEN.md records as still not having run -- and there are now
// three subsystems, so landing on one of them privileges it arbitrarily.
//
// `/` is now a screen that answers "what still needs recording?", which is the
// question somebody actually opens this app holding.
//
// ---------------------------------------------------------------------------
// ORDER IS LOAD-BEARING IN ONE PLACE
// ---------------------------------------------------------------------------
// `animals/new` MUST precede `animals/:id`, or the router matches the literal
// as an id and the add form becomes unreachable. `animals/calvings/new` has
// three segments so it cannot collide, but it is listed with the other literals
// rather than after the parameterised route, so the rule reads as one rule.

import type { Routes } from '@angular/router';
import { draftActivate, draftDeactivate } from './registry/draft-registry';
import { RegistryShell } from "./registry/registry-shell/registry-shell";
import { APP_NAME } from "./registry/page-title";

/** What each page is called in the browser tab and history ("Payroll · Dairy 360"). */
const TITLES: Record<string, string> = {
  '': 'Today', analytics: 'Milk analytics',
  animals: 'Animals', 'animals/new': 'Add animal', 'animals/calvings': 'Calvings', 'animals/calvings/new': 'Record calving',
  'animals/health': 'Animal health', 'animals/breeding': 'Breeding', 'animals/:id': 'Animal', 'animals/:id/report': 'Lifetime report',
  'milk/milking': 'Milking', 'milk/dispatch': 'Dispatch', 'milk/dispatch/session': 'Dispatch, one session', 'milk/buyers': 'Buyers', 'milk/buyers/:id': 'Buyer',
  feed: 'Feed', 'feed/crops': 'Fodder crops', 'feed/crops/:id': 'Fodder crop', 'feed/purchases': 'Feed purchases',
  'feed/purchases/:id': 'Feed purchase', 'feed/items': 'Feed catalogue', 'feed/daily': 'Feeding days', 'feed/daily/:on': 'Feeding day',
  'labour/payroll': 'Payroll', 'labour/people': 'People', 'labour/people/:id': 'Person',
  monitor: 'Farm monitor', check: 'Check the records', chat: 'Assistant', '**': 'Page not found',
};

export const routes: Routes = [
  {
    path: '',
    component: RegistryShell,
    canActivateChild: [draftActivate],
    children: [
      {
        path: 'analytics',
        loadComponent: () => import("./registry/analytics-page/analytics-page").then((m) => m.AnalyticsPage),
      },
      {
        path: '',
        pathMatch: 'full' as const,
        loadComponent: () => import("./registry/today-board/today-board").then((m) => m.TodayBoard),
      },

      {
        path: 'animals/health',
        canDeactivate: [draftDeactivate],
        runGuardsAndResolvers: 'always',
        loadComponent: () => import("./registry/health-page/health-page").then((m) => m.HealthPage),
      },
      {
        // BEFORE `animals/:id`, or `breeding` would be read as an animal id.
        path: 'animals/breeding',
        canDeactivate: [draftDeactivate],
        loadComponent: () => import("./registry/breeding-page/breeding-page").then((m) => m.BreedingPage),
      },
      {
        path: 'animals/:id/report',
        loadComponent: () => import("./registry/life-report/life-report").then((m) => m.LifeReport),
      },

      // --- the animal record -------------------------------------------------
      {
        // BEFORE `animals/:id`. See the header.
        path: 'animals/new',
        // NOTHING TO BROWSE HERE: the screen is a form, so arriving without a
        // recording session should ask for one immediately rather than render a
        // form whose submit is a prompt. See registry-shell.ts.
        data: { writes: true, writesWhat: 'a new animal' },
        loadComponent: () => import("./registry/animal-form/animal-form").then((m) => m.AnimalForm),
      },
      {
        path: 'animals/calvings/new',
        data: { writes: true, writesWhat: 'a calving' },
        loadComponent: () => import("./registry/calving-form/calving-form").then((m) => m.CalvingForm),
      },
      {
        path: 'animals',
        loadComponent: () => import("./registry/herd-list/herd-list").then((m) => m.HerdList),
      },
      {
        path: 'animals/calvings',
        loadComponent: () => import("./registry/calvings-list/calvings-list").then((m) => m.CalvingsList),
      },
      {
        // `:id` is bound to AnimalDetailView.id by withComponentInputBinding().
        path: 'animals/:id',
        loadComponent: () => import("./registry/animal-detail/animal-detail").then((m) => m.AnimalDetailView),
      },

      // --- milk: production, disposition, and who it goes to ------------------
      //
      // Milking and dispatch sit under ONE prefix deliberately. They are the
      // same motion by the same person minutes apart, they reconcile against
      // each other, and docs/records/REGISTRY_SALES.md §15 asks whether they should become
      // one screen. Splitting them across two prefixes -- production under
      // /animals because registry_milkings has an animal_id, disposition under
      // /buyers because registry_dispatches has a destination_id -- would file
      // them by their foreign key rather than by what they are.
      {
        path: 'milk/milking',
        canDeactivate: [draftDeactivate],
        runGuardsAndResolvers: 'always',
        loadComponent: () => import("./registry/milking-roster/milking-roster").then((m) => m.MilkingRosterScreen),
      },
      {
        path: 'milk/dispatch',
        loadComponent: () => import("./registry/dispatch-week/dispatch-week").then((m) => m.DispatchWeekScreen),
      },
      {
        // One session at a time: reasons, who handed the milk over, the milk balance.
        path: 'milk/dispatch/session',
        loadComponent: () => import("./registry/dispatch-sheet/dispatch-sheet").then((m) => m.DispatchSheetScreen),
      },
      {
        path: 'milk/buyers',
        loadComponent: () => import("./registry/destinations-list/destinations-list").then((m) => m.DestinationsList),
      },
      {
        // `:id` is bound to DestinationDetail.id by withComponentInputBinding().
        path: 'milk/buyers/:id',
        loadComponent: () =>
          import("./registry/destination-detail/destination-detail").then((m) => m.DestinationDetail),
      },

      {
        path: 'feed',
        data: { feedMode: 'overview' },
        loadComponent: () => import("./registry/feed-page/feed-page").then((m) => m.FeedPage),
      },
      {
        path: 'feed/crops',
        data: { feedMode: 'crops' },
        loadComponent: () => import("./registry/feed-page/feed-page").then((m) => m.FeedPage),
      },
      {
        path: 'feed/crops/:id',
        data: { feedMode: 'crops' },
        loadComponent: () => import("./registry/feed-page/feed-page").then((m) => m.FeedPage),
      },
      {
        path: 'feed/purchases',
        data: { feedMode: 'purchases' },
        loadComponent: () => import("./registry/feed-page/feed-page").then((m) => m.FeedPage),
      },
      {
        path: 'feed/purchases/:id',
        data: { feedMode: 'purchases' },
        loadComponent: () => import("./registry/feed-page/feed-page").then((m) => m.FeedPage),
      },
      {
        // The feed catalogue was a toggle on every Feed page whose forms opened at
        // the foot of whatever page you were on. It is reference data: its own view.
        path: 'feed/items',
        data: { feedMode: 'items' },
        loadComponent: () => import("./registry/feed-page/feed-page").then((m) => m.FeedPage),
      },
      {
        path: 'feed/daily',
        data: { feedMode: 'daily' },
        loadComponent: () => import("./registry/feed-page/feed-page").then((m) => m.FeedPage),
      },
      {
        path: 'feed/daily/:on',
        loadComponent: () => import("./registry/feed-daily/feed-daily").then((m) => m.FeedDailyScreen),
      },

      // --- labour -------------------------------------------------------------
      {
        path: 'labour/payroll',
        loadComponent: () => import("./registry/payroll-run/payroll-run").then((m) => m.PayrollRunScreen),
      },
      {
        path: 'labour/people',
        loadComponent: () => import("./registry/people-list/people-list").then((m) => m.PeopleList),
      },
      {
        // `:id` is bound to PersonDetail.id by withComponentInputBinding().
        path: 'labour/people/:id',
        loadComponent: () => import("./registry/person-detail/person-detail").then((m) => m.PersonDetail),
      },

      // --- cross-cutting ------------------------------------------------------
      //
      // /check verifies all three axes, so it belongs to none of them and stays
      // at the top level.
      {
        path: 'monitor',
        loadComponent: () => import("./registry/farm-monitor/farm-monitor").then((m) => m.FarmMonitor),
      },
      {
        path: 'check',
        loadComponent: () =>
          import("./registry/verification-panel/verification-panel").then((m) => m.VerificationPanel),
      },

      // -----------------------------------------------------------------------
      // THE ASSISTANT, MOVED IN FROM THE TOP LEVEL. Phase 6a, docs/records/UI_SYSTEM.md §9.2.
      // -----------------------------------------------------------------------
      // This was a SIBLING of the shell rather than a child of it, which is why
      // the panel rendered with no banner, no session bar and no nav -- and why
      // it needed its own copy of the theme toggle to be usable in dark mode at
      // all. It was not a design decision; it was where a ported React route
      // landed.
      //
      // Moving it in is a one-line change and NOT sufficient on its own. The
      // panel's root is `mx-auto flex h-full max-w-3xl flex-col` with a
      // `flex-1 overflow-y-auto` region and a pinned composer, and a component
      // host is `display: inline` by default -- so as a plain child of <main>
      // its `h-full` resolves against `auto` and the whole chain collapses.
      // styles.css carries the `display: block; height: 100%` that holds it up,
      // and templates.spec.ts now guards the list it belongs to.
      {
        path: 'chat',
        loadComponent: () => import("./components/chat-panel/chat-panel").then((m) => m.ChatPanel),
      },
      { path: '**', loadComponent: () => import("./registry/not-found/not-found").then(m => m.NotFound) },
    ].map((route) => ({
      ...route,
      title: TITLES[route.path ?? ''] ?? APP_NAME,
      canDeactivate: [draftDeactivate],
      runGuardsAndResolvers: 'always' as const,
    })),
  },
];
