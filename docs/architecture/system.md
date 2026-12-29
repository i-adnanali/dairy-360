# System architecture

Current reference, reviewed against source at `43438b1` on 2 October 2026. This page explains application boundaries; detailed contracts live in the linked references.

Dairy 360 is a local operational registry with an optional assistant. Angular serves direct workflows for animals, breeding, health, milk, feed, labour and analytics. Express serves registry HTTP APIs and the separate assistant stream. SQLite holds persistent records. No authentication or multi-user tenancy is implemented. The server listens on `127.0.0.1` unless `HOST` says otherwise, and its CORS policy admits only localhost origins.

```mermaid
flowchart LR
  User[Operator] --> UI[Angular workspace]
  UI -->|/api/registry| Registry[Registry domain services]
  Registry --> DB[(SQLite)]
  UI -->|/api/agent/run SSE| Agent[Assistant loop]
  Agent --> Reads[Registry read tools]
  Reads --> Registry
  Agent -->|approved flag| Events
  Agent -. optional .-> Trace[Langfuse]
  Camera[Optional camera integrations] --> Events[Farm event ingestion and classification]
  Events --> DB
```

## Data boundaries

| Area | Authority | Mutation path |
|---|---|---|
| Registry | `registry_*` source records; derived animal projections | Explicit forms/HTTP or CLI with domain validation |
| Retired demo tables | `animals`, `milkings`, `feed_inventory`, `health_events`, `vendors`, `deliveries` | Only `npm run seed`; nothing in the app reads them |
| Farm monitoring | Normalized `farm_events` and classification | Optional ingestion, deterministic classification and approved flagging |
| Browser | Unsaved drafts, chat history and display state; the current recording (who, source, database name, farm day) in `localStorage` until it ends | Client state; never proof that a write succeeded |

The assistant reads the registry and camera events only. Simulated camera events are never given to it. It used to be offered the demo tables beside the registry and answered real questions from them, so no tool may read those tables again. Registry assistant tools are read-only. Never use real farm records in test fixtures.

Registry domain functions accept database handles. Synthetic harnesses use memory-only storage; persistent server startup uses `server/dairy.db`. The schema runner applies ordered migrations, taking a pre-migration backup when applicable. Animal projections can be rebuilt; observations, payments, revisions and source records cannot be reconstructed from projections.

## Runtime and interfaces

- [Frontend](frontend.md): Angular standalone components, signals, router and registry HTTP services; shared assistant state.
- [Assistant](assistant.md): real-record tools, read/write split, guardrails and model loop.
- [Protocol](protocol.md): AG-UI/SSE events, opaque history and approval resume.
- [Registry rules](../reference/registry/shared-rules.md): time, provenance, correction and retry boundaries.
- [Domain references](../reference/registry/README.md): calculations, workflows and limitations.
- [Integration references](../reference/integrations/README.md): optional camera events and classification.

Development ports and startup commands belong to [development](../guides/development.md). Configuration belongs to `server/.env`; root `.env` is for optional camera Compose configuration. Tracing is opt-in and absent credentials disable it.

## Non-negotiable distinctions

An unknown quantity is not zero. An approximate date is not an exact day. A planned treatment is not administration. Wages recorded are not wages paid. A feed purchase is not consumption. Assistant approval is authorization, not an execution receipt. Historical rates and recipient snapshots are retained with their saved records.

## Limits and evidence

The system has no production authentication/tenancy guarantee. Registry retry handling does not confer cross-request replay protection on the assistant's approved flag. Analytics reports qualified recorded facts, not inferred loss or clinical/nutritional advice. [Open work](../OPEN.md) and [acceptance status](../reference/ui/acceptance-status.md) distinguish implementation from demonstrated acceptance.

Original architecture discussions are retained in [the overview record](../records/PROJECT_OVERVIEW.md).
