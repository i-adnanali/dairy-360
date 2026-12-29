# Assistant tools

Current reference. [Assistant architecture](../../architecture/assistant.md) owns execution and [protocol](../../architecture/protocol.md) owns transport. Registry HTTP forms and assistant executors are separate mutation paths.

## Registry reads

Offered on every turn. Serial guards resolve registry identity, and precision/coverage remain visible in model digests.

| Tools | Scope |
|---|---|
| `list_registry_animals`, `get_registry_animal`, `get_calving_intervals` | Herd identity, effective history and qualified intervals |
| `get_registry_health`, `get_registry_health_board`, `get_registry_life_report` | Actual clinical records, tasks, withdrawal instructions and life snapshot |
| `list_buyers`, `get_buyer_balance`, `get_dispatches`, `get_milk_reconciliation` | Registry sales and dispatch reads |

These are read-only. `get_dispatches` lists at most 40 rows; its totals and `by_destination` cover every row in the range. There is no tool for feed or payroll: the prompt tells the assistant to say so and name the screen. Tool schemas must not expose domain override controls as a way for the model to bypass invariants. [Shared registry rules](../registry/shared-rules.md) explain provenance and domain replay differences.

## Executor contracts

[server/src/tools/schemas.ts](../../../server/src/tools/schemas.ts) lists every tool offered and opens no database. [server/src/tools/index.ts](../../../server/src/tools/index.ts) binds the executors to it. Schemas and executors: registry in [registryReads.ts](../../../server/src/tools/registryReads.ts), sales in [salesReads.ts](../../../server/src/tools/salesReads.ts), and camera in [farmSchemas.ts](../../../server/src/tools/farmSchemas.ts) with [farmReads.ts](../../../server/src/tools/farmReads.ts) and [farmWrites.ts](../../../server/src/tools/farmWrites.ts). Shared types: [shared/src/types.ts](../../../shared/src/types.ts).

## Plumbing contracts

[shared/src/types.ts](../../../shared/src/types.ts) owns `Approval`, `PendingWrite`, `ToolCallView`, `Dataset` and forwarded run props. Do not copy a partial interface here and treat it as an exhaustive type definition. Read executors return `modelDigest` and optionally a display `dataset`; write executors expose card-building and execution separately. [Protocol](../../architecture/protocol.md) owns event names and resume behavior.

## Camera reads

No tool currently returns a `dataset`; the client still supports one. Dates are farm-local `YYYY-MM-DD`, converted to UTC instant bounds via `FARM_TZ`:

| Tool | Input schema | `modelDigest` shape | Error codes |
|---|---|---|---|
| `get_farm_events` | `{ start, end, zone?, identity? }` (`start/end` required) | `{ start, end, farm_tz, count, byEventType, byCamera, flaggedCount, unclassifiedCount, tooMany, events: [...] }` (top-K = 50) | `missing_range`, `invalid_range` |
| `summarize_daily_activity` | `{ date }` (required) | `{ date, farm_tz, events_examined, newly_classified, severities: { routine, notable, urgent }, flagged: [...], cameras: [...], silence_threshold_minutes }` | `missing_date` |

`summarize_daily_activity` classifies the day's unexamined rows as a side effect, then reconciles. It returns structured findings only — no prose and no nested model call, because `runReads()` executes read tools **synchronously** and could not await one. Narration is instructed in `farmSection()` of [systemPrompt.ts](../../../server/src/agent/systemPrompt.ts).

Both tools leave out simulated events. Attendance is reported only to `verify:classify`, which replays the simulator: the only enrolled people are the simulator's, and naming them absent would invent staff.

## Write tool

Confirmation-gated. `buildCard()` shapes the `PendingWrite`; `execute()` performs the mutation and returns a small result that becomes the model's `tool_result` after approval.

- **`flag_anomaly`** - input `{ event_id, severity, reason }` all required (`severity` in notable | urgent). Manual override for something the automatic classification pass missed, or a correction to its severity. Last-write-wins: no flag history and no unflagging path in the current implementation. `execute` calls `setFarmEventFlag()` -> `{ updated, event_id, severity, reason }`.

> **The automatic classification path is not a write executor.** `classifyEvent()` calls the `setFarmEventFlag()` DB helper directly, with no card and no approval, because a pass over a day's camera rows must not prompt per row. `flag_anomaly` is the human-approved entry point onto the same `UPDATE`. Two entry points, one statement - see [FARM_MONITOR.md](farm-monitor.md) Decision 6.

The card uses `eventLabel(eventId)`, which renders the event as `event_type on camera (zone) at YYYY-MM-DD HH:MM` in **farm-local** time.

---

## Limits and history

Unknown IDs return structured errors. Model instructions treat tool output as data, not authority. Registry precision evals and live-model gates are in [testing](../../guides/testing.md). The [Cycle 9 record](../../records/REGISTRY_TOOLS.md) retains why writes were deferred; its old tool totals are historical.
