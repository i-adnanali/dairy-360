# Dairy 360 Angular frontend

Current frontend: Angular 22, standalone components, signals and zoneless change
detection. It includes the animal, breeding, health, milk, feed and labour registry, the analytics dashboard, and the assistant.

Run the commands below from the **repository root**, using the Node version in
[`.nvmrc`](../.nvmrc). Install dependencies once with `npm ci`.

## Run locally

```bash
npm run harness:app   # in-memory fixture registry + Angular, no API key needed
```

Open `http://localhost:6420/`. To use the persistent server and agent instead,
follow [local development](../docs/guides/development.md); `npm run dev:angular` starts that
pair. The fixture harness does not provide agent responses.

## Build and verify

```bash
npm run build:angular
npm test -w web-angular -- --watch=false
npm run check:docs
npm run check:templates
npm run check:contrast
```

Build output is `web-angular/dist/web-angular/browser`. The contrast gate fails on unexpected failures and unreviewed disabled-text consumers. Dated results and the owner-approved skipped checks are linked from [acceptance status](../docs/reference/ui/acceptance-status.md). This token/consumer check is not full accessibility certification.
No `ng e2e` target is configured. Browser capture tooling and its limits are
covered in [testing guide](../docs/guides/testing.md).

## Read next

- [Design system](../docs/reference/ui/design-system.md): palette, selection states, certainty and the shell.
- [Application interactions](../docs/reference/ui/application-interactions.md): navigation, recording, drafts, keys and recovery.
- [Screenshot gallery](../docs/images/current/README.md): current captures and how to refresh them.
- [Acceptance status](../docs/reference/ui/acceptance-status.md): latest recorded results and explicitly skipped platform checks.
- [Feed implementation](../docs/reference/registry/feed.md): daily entry, purchases, crops and corrections.
- [Frontend architecture](../docs/architecture/frontend.md): state, rendering and shared primitives.

Health entry and due work live at `/animals/health` within Herd. Animal profiles
link to `/animals/:id/report` for the life report and vaccination card. Report
sections use local pagination (25/50/100 rows); JSON export and browser print include all loaded
records. Use A4 portrait at 100% scale for the verified print configuration. Buyer statements also expand all loaded rows for printing and restore screen pagination afterward. See [Health implementation](../docs/reference/registry/health.md).

The standard harness seeds these health screens as well: due work, visits, doses,
round outcomes, follow-up results and vaccination-card history are ready to browse.

## Breeding and its demo herd

Run `npm run harness:breeding` from the repository root, then open
`http://localhost:6420/animals/breeding`. It serves eleven synthetic females,
BD-0001 to BD-0011, one in each breeding state, from memory on 6400 with Angular
on 6420; writes are discarded on exit. Breeding has no switch: every harness
herd and the persistent server serve it. The herd was built for 13 November 2026
and the page counts from today, so day counts move with the calendar. Services,
heats, checks, "nothing seen" and losses are entered from an animal's Breeding tab
or the Breeding page, and corrected from the Timeline. See
[Breeding](../docs/reference/registry/breeding.md).

## Analytics dashboard and demo data

Run `npm run harness:analytics` from the repository root, then open
`http://localhost:6420/analytics`. This starts an isolated in-memory backend on
6400 and Angular on 6420; stop `dev` or `harness:app` first because they share
those ports. No API key is needed, and fixture writes are discarded on exit.

The dedicated scenario has 30 milked dams plus 30 calves, two milk destinations,
three completed calendar months and the current month through farm today.
It exercises comparisons, 25-row pagination, missing and pending sessions,
unmeasured and not-milked answers, explicit zero yield, home use, and positive
and negative production-minus-dispatch differences. The CLI prints scenario dates.
The regular `harness:app` remains the broader animal/feed/health/labour walkthrough.

See [analytics specification](../docs/reference/registry/analytics.md) for formulas, coverage, API contracts,
implementation limits and the scenario review checklist. Analytics and main lists
use server pagination; composite histories and editable session sheets page their
already-loaded data. Analytics exports and scheduled reporting are future work.
