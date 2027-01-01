# Dairy 360

[![CI](https://github.com/i-adnanali/dairy-360/actions/workflows/ci.yml/badge.svg)](https://github.com/i-adnanali/dairy-360/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A local dairy-farm workspace for animal records, breeding and pregnancy, veterinary care, milk production and sales, feed, people and payroll, with an optional AI assistant that answers questions about the records.

Dairy 360 keeps uncertainty visible: approximate dates stay approximate, missing records stay distinct from zero, wages earned stay distinct from payments, and approval stays distinct from successful execution.

![Today: milk not for sale, sessions not entered, overdue work and camera events in one ranked list, with what buyers owe below and today's sessions in the header](docs/images/current/today-light.jpg)

*Today, from the production build with synthetic, memory-only records. [Gallery and capture details](docs/images/current/README.md).*

[Quick start](#quick-start) · [Features](#features) · [Screenshots](#screenshots) · [Development](#development) · [Documentation](#documentation) · [Status and limitations](#status-and-limitations)

## Quick start

Requires Git, npm and **Node 22.22.3**, pinned in [`.nvmrc`](.nvmrc). Install once at the repository root.

```bash
git clone https://github.com/i-adnanali/dairy-360.git
cd dairy-360
nvm install
nvm use
npm ci
npm run harness:app
```

Open **http://localhost:6420**. This starts Angular and a synthetic registry backend on port 6400. No API key or farm database is needed; anything saved disappears when the harness stops. Press Ctrl+C to stop.

The harness serves every registry workflow but not assistant responses. For a larger analytics scenario, stop it and run `npm run harness:analytics`, then open `/analytics`. For breeding, run `npm run harness:breeding` and open **Herd › Breeding**: eleven synthetic females, one in each breeding state. All three commands share ports with the persistent app, so run one at a time.

### Persistent app and AI assistant

```bash
npm run build:shared
cp .env.example server/.env
# Edit server/.env: set ANTHROPIC_API_KEY for the assistant.
# Leave LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY empty unless configured.
npm run dev:angular
```

The persistent server uses `server/dairy.db`. The assistant answers from the registry's own records and from camera events. It cannot enter or change farm records; those are made on the screens. The one change it can propose, for your approval, is a flag on a camera event.

Read [setup and data boundaries](docs/guides/development.md) before using persistent data. Browsing needs nothing; saving needs a recording session that names who is typing and where the records come from. A root `.env` is needed only for optional camera Compose configuration. Langfuse is optional.

## Features

| Area | Capabilities |
|---|---|
| Today | One list ranked by consequence: milk not for sale, sessions nobody entered, overdue work and urgent camera events first, then unfinished sessions, work due today and payroll; what each buyer owes and last paid; today's milking, dispatch and feeding in the header on every page |
| Herd | Herd search and stage filters, calvings, event timelines, precision-aware corrections and provenance, lifetime reports |
| Breeding | Services (AI or bull), heats, pregnancy checks, "nothing seen" and losses for every current female; a reproductive state and calving window worked out on read, never stored; heat-watch, check, dry-off and calving tasks on Today; a Breeding page with To do, Cases and Herd figures; corrections from the animal's Timeline and a backfill command for past cases |
| Health | Visits, doses, vaccination rounds, tasks, cases, plans and withdrawal instructions, on To do, Records and Medicines & plans tabs |
| Milk | Per-animal milking sheets answered by keyboard; a dispatch week sheet of buyers by session, for sale and home use, where late litres can be filled in days afterwards; a one-session dispatch sheet for reasons and the milk balance; effective-dated rates, buyer balances and payments |
| Feed | Daily feeding accounts, crop lifecycles and expenses, purchases in original units and a feed catalogue |
| Labour | People, employment stints, salaried and daily wages, payments and signed adjustments |
| Analytics | Milk out, sales, average price and share sold by day, week and month, with the change from the period before, who took the milk, feed, wage and crop costs, what buyers owed month by month, and measured production with coverage once animals are milked; a month, or everything, as an Excel file |
| Monitor | Camera events by window, flagged urgent or notable, with re-grading through the assistant on approval |
| Check | What needs an answer first, contradictions in the records with links to fix them, people notes, and how complete and certain the records are |
| Assistant | Streaming answers over the records, charts, expandable details and explicit approval and result receipts |

Every screen uses one visual language: an underline for where you are, a filled segment for what is chosen, amber only for "needs your answer" or "due now", red for overdue, not entered or not for sale, and figures written to show how they were known. See the [design system](docs/reference/ui/design-system.md).

## Screenshots

Production build, synthetic records, desktop 1440×1000 and phone-width browser 390×844 (not native-device acceptance). Long pages continue below the viewport.

<details>
<summary>Milking sheet while recording</summary>

![The evening milking sheet: answered rows, a milk withdrawal shown inside its row, and three amber rows still to answer above a footer that names them](docs/images/current/milking-light.jpg)

</details>

<details>
<summary>Check the records</summary>

![Check: sessions that need an answer, each linking to its sheet, and no contradictions in the records](docs/images/current/check-light.jpg)

</details>

<details>
<summary>Weekly analytics, dark theme</summary>

![Weekly milk analytics with partial figures, coverage and a still-to-record list](docs/images/current/analytics-dark.jpg)

</details>

<details>
<summary>Today and Health at phone width</summary>

<img src="docs/images/current/today-mobile-dark.jpg" alt="Today at phone width in the dark theme" width="300" /> <img src="docs/images/current/health-mobile-light.jpg" alt="Health To do tab at phone width" width="300" />

</details>

[All screenshots](docs/images/current/README.md)

## Architecture

```text
dairy-360/
├── web-angular/  Angular 22, standalone components, signals, Tailwind, Chart.js
├── server/       Express, TypeScript, SQLite, agent loop and registry APIs
├── shared/       Shared domain and transport types
├── scripts/      Local harness, verification and capture utilities
└── docs/         Guides, references, architecture and dated records
```

The Angular app uses `/api/registry` for operational records and `/api/agent/run` for AG-UI streaming over SSE. The optional assistant reads real registry records through one set of tools. Read tools run automatically; proposed writes pause for approval. Model-facing digests remain separate from chart datasets.

Camera-event ingestion and classification and self-hosted Langfuse tracing are optional integrations. See [architecture](docs/architecture/system.md), [agent internals](docs/architecture/assistant.md) and [integration operations](docs/guides/camera-operations.md).

## Development

Run from the repository root after `nvm use` and `npm ci`:

```bash
npm run build:shared
npm run typecheck
npm test -w server
npm test -w web-angular -- --watch=false
npm run check:docs
npm run check:templates
npm run check:contrast
npm run build:angular
```

The frontend build is written to `web-angular/dist/web-angular/browser`. To serve it against a running memory harness on 6400, run `npm run harness:serve` and open http://localhost:6430.

Unit suites need no API key or farm database. Live-model regression tests are separate, need credentials and spend API tokens; a skipped live run is not a pass. See [testing](docs/guides/testing.md), and [acceptance status](docs/reference/ui/acceptance-status.md) for the latest recorded results.

## Documentation

| Need | Guide |
|---|---|
| Documentation map | [Docs index](docs/README.md) |
| Setup, troubleshooting, CLI and backups | [Development](docs/guides/development.md), [CLI](docs/guides/registry-cli.md), [backup/restore](docs/guides/backup-restore.md) |
| How the UI looks and behaves | [Design system](docs/reference/ui/design-system.md), [interaction contracts](docs/reference/ui/application-interactions.md) |
| Animals and corrections | [Registry](docs/reference/registry/animals.md) |
| Breeding and pregnancy | [Breeding](docs/reference/registry/breeding.md), [decisions](docs/records/REGISTRY_BREEDING.md) |
| Milk recording and sales | [Milking](docs/reference/registry/milking.md), [sales](docs/reference/registry/sales.md) |
| Feed, health and labour | [Feed](docs/reference/registry/feed.md), [health](docs/reference/registry/health.md), [payroll](docs/reference/registry/payroll.md) |
| Metrics and uncertainty | [Analytics specification](docs/reference/registry/analytics.md) |
| Optional integrations | [Camera operations](docs/guides/camera-operations.md), [tracing](docs/guides/observability.md) |
| Remaining work | [Open items](docs/OPEN.md), [acceptance status](docs/reference/ui/acceptance-status.md) |

## Status and limitations

This is a local, single-user application without authentication or multi-user tenancy, and it is not production-hardened. The server therefore listens on this computer only (`127.0.0.1`; `HOST` overrides it) and answers browser requests only from pages served on this computer. Registry HTTP retry protections do not provide cross-request replay protection for assistant demo writes. Real use has started with milk sales. No real animals have been entered yet, so herd, milking, health, breeding and feed have been exercised only on synthetic records, and live assistant acceptance has not been run. A breeding event can be corrected but not retracted ([OPEN-064](docs/OPEN.md#open-064)). Some platform checks were skipped by decision rather than passed; [acceptance status](docs/reference/ui/acceptance-status.md) lists them.

## Contributing

Open an issue with a reproducible problem or proposed scope, then submit a focused pull request. Use synthetic data, keep domain uncertainty and write protections, run the checks above, and update the owning reference page. Never commit database files, uploads, credentials or real farm records. See [development conventions](docs/guides/development.md) and the [design system](docs/reference/ui/design-system.md).

## License

[MIT](LICENSE) © 2026 Adnan Ali.
