# Analytics

Current reference for owner production and dispatch analytics. Metric definitions are shared by all views; rendering a chart alone is not validation.

## Periods, comparisons and filters

- Day: selected date; default today. Week: Monday–Sunday containing the selected
  date. Month: calendar month containing the selected date. Previous/next controls
  and a date picker are available; Next stops at the period that holds today. A
  typed date is taken on Enter or on leaving the field, a picked one at once. Monday is the implemented default; farm confirmation remains open.
- All occurrence-date bounds are inclusive farm-local dates. Never use entry
  timestamps to assign production or dispatch to a review period.
- Session filter: all, morning, evening. Do not compare morning to evening as a
  performance change; intervals between milkings may differ.
- The period that holds today displays “in progress.” A later period says it has
  not started and shows no figures. Future dates/sessions are not missing.
  Without configured milking deadlines, today's absent sessions are “not yet
  recorded,” not overdue. Historical absent expected sessions are missing, from
  the first milking ever recorded; before it, none is expected.
- Daily chart: AM/PM breakdown. Weekly/monthly charts: daily buckets, preserving
  gaps. Totals may sum both sessions; changes compare like sessions.
- Completed periods compare to the whole of the immediately preceding equivalent
  calendar period. Every change is between daily averages because month lengths
  differ; totals are never compared. Current week/month headline comparisons use completed days only against
  the same elapsed number of days in the preceding period (capped by its length,
  with actual ranges displayed). Today has no automatic daily percentage until
  both sessions are accounted for; individual completed sessions may compare to
  the same session yesterday.
- Withhold a percentage when either comparison range has unresolved production
  coverage, or the baseline is zero. Display the reason; never return infinity.
- Animal search/filter applies to production detail only. Reconciliation remains
  whole-farm: pooled dispatch cannot be attributed to individual animals. Label
  this scope difference and keep animal controls outside reconciliation.
- A session filter also holds for a picked day: the day's figures are that
  session's, and the page names it.
- Day, Week and Month open around the day picked on the chart, and Week and Month
  keep it picked. Choosing a session keeps it too. In the day view the pick is a
  session, so either choice clears it.
- Save view, period, date, session, search, sort and page in URL query parameters.
- Links carry what was being looked at: a feed opens its own purchases between the
  dates its cost covers, wages their payroll month, and a buyer's page starts at the
  month on view. Back returns to the same place, with the days table as it was.

## Milk out and sales

These come from dispatch alone. They need no animal and no measured milking, so they lead the page.

| Metric | Definition | Presentation and limits |
|---|---|---|
| Milk out | Sold + non-sale litres | Not production: milk nobody recorded taking is not in it. |
| Sales | Sum of each sold row at the price saved with it | Missing, never a smaller sum, when any sold litres have no price. Recorded value, not money received. |
| Average price | Sales / sold litres | Per litre, for reading only; statements keep the agreed 40 L rate. |
| Share sold | Sold / milk out | Changes are in percentage points. |
| Litres a day | Milk out on finished days / those days | Days with a record; today is left out until every regular buyer has an answer. |

- A comparison uses daily averages: a finished period against the whole one before, an unfinished one against the same number of its days.
  It is withheld, with the reason in words, when either range has no records or a regular buyer's answer is missing.
- **Who took the milk** lists every destination, buyers by sales and then unsold milk. A picked day narrows it and drops the comparison.
- **Month by month** covers up to twelve calendar months, from the first with milk or a cost recorded to the current one. It follows the session filter, not the chosen period.
- **Unusual days** repeats what was recorded: reasons for taking none, and milk to occasional destinations with its note. Nothing is inferred.
- Measured production, difference and the animal table show only when a milking in the period was measured. Otherwise one line says what was recorded.
- A day is complete when every expected milking and regular buyer has an answer. “Milked, not measured” is an answer.

## Money owed by month

Up to twelve calendar months, from the first with a sale, a payment or an adjustment to the current one. [analytics-money.ts](../../../server/src/registry/analytics-money.ts) adds up the buyers' own statements, so the last row agrees with the total owed on Buyers and Today. Fodder money is not in it.

| Column | Definition | Presentation and limits |
|---|---|---|
| Owed at start, owed at end | Sum of the balances above zero, over every buyer | One who paid in advance is stated beside it and never taken off. The start of the first recorded month is unknown, not zero. |
| Sold | Billed milk of the month, both sessions | Partial when a price or a regular buyer's answer is missing. A sale with no price counts as nothing, and a line below says what is owed is then too low. |
| Received | Cash and bank payments by the day they came in | No payment shows as none recorded, never zero. An adjustment is named beside it, not added to it; the workbook's Received includes adjustments and says so. |

- It follows neither the session filter nor the chosen period: a payment belongs to no session, and often settles an earlier month.

## Costs

Recorded costs only; nothing is estimated and no profit is shown.

| Cost | Definition | Presentation and limits |
|---|---|---|
| Feed | Purchases by delivery day, including transport, one row per feed item | Counted when bought, not when fed. A purchase with no price is counted and left out of the sum. |
| Wages | Payroll periods, by the month they start in | Earned, not paid out. A day or week leaves out a period that reaches beyond it, and says so. |
| Crop costs | Crop expenses by day, one row per crop | Not set against fodder sales here. |

- A whole month says how many salaried people have no wage entered. Their absence is never a zero. None is owed for a month that has not started.
- A purchase known only by its month counts in that month, not in a day or week of it.
- Costs follow a picked day. They have no session, so beside one session's milk the month table drops its cost columns and the strip shows no cost figure. The cost list stays and says it covers both sessions.
- [analytics-costs.ts](../../../server/src/registry/analytics-costs.ts) owns the calculation for both the period and the month table.

## Metric dictionary

Let E be expected animal-session slots from effective lactation history, M measured
slots, U milked-but-unmeasured slots, N explicitly not-milked slots and X missing
slots, for the historical selected scope. Expected slots must be matched by animal,
date and session; unexpected rows cannot compensate for missing expected rows.
Report unexpected rows separately for review. Current pending slots are separately
labelled, as described above. No eligible population means not applicable, not 100%.

| Metric | Definition | Presentation and limits |
|---|---|---|
| Measured production | Sum effective measured `yield_litres` | Litres; lower bound if U or X exists. Empty measurements are not a measured zero. |
| Recording coverage | (M + U + N) / E | Show counts and percentage; explicit answers, not measurement completeness. |
| Measurement coverage | M / E | Show N, U and X alongside; N is an accounted exception, not an entry failure. |
| Production accounted for | U = 0 and X = 0, with all expected slots matched | N contributes zero production; distinguish this from every animal being measured. |
| Recorded milked animals | Distinct animals with M or U in scope | N is excluded; period counts are unique animals, not sums of daily counts. |
| Mean daily yield per measured animal | For animal-days with both required sessions measured: sum litres / count of these animal-days | Show eligible/excluded animal-day counts; omit this metric for a single-session filter. No extrapolation. |
| Animal production | Sum measured litres for selected animal and period | Include M/U/N/X and a link to history. No automatic “best/worst” label on partial histories. |
| Sold litres | Sum taken dispatch litres to billable destinations | Recorded volume, irrespective of payment date. |
| Non-sale litres | Sum taken dispatch litres to non-billable destinations | Break out household/staff using supported destination kinds; preserve other kinds explicitly. |
| Total dispatched | Sold + non-sale litres | Includes all recorded destinations; explicit `none` is zero, absent is unknown. |
| Unreconciled difference | Measured production − total dispatched | Signed litres. Positive means more measured than dispatched; negative means more dispatched than measured. Neither proves a loss. |
| Difference percentage | Difference / measured production × 100 | Only when production is accounted for, expected standing dispatches are recorded, production > 0, and no pending selected session. Otherwise null plus reason. |
| Standing dispatch coverage | Answered expected standing destination-session slots / expected slots | Enumerate empty sessions using destination activity rules. Does not prove occasional dispatches are complete. |

Do not call the difference waste, theft, efficiency or stock on hand. No tank
opening/closing balance, carryover, or structured discarded-milk accounting is
established here. Differences are record-review information, not automated alarms.
Even fully recorded standing dispatches cannot prove all occasional uses were logged.

Use canonical numeric precision throughout calculations, round once for display,
and reuse existing litre/money conventions. Effective corrected records are counted
once; revisions and superseded history are not additional production. Changes to
animal history may change historical expected rosters and must refresh coverage.
Unknown historical date bounds must remain qualified, not presented as exact.

## APIs and consistency

`/api/registry/analytics/overview`, `/production` and `/reconciliation` use `view=day|week|month`, `on=YYYY-MM-DD` and `session=all|morning|evening`, plus applicable filters/paging. Responses include resolved scope, generation time, metric version, qualifications and unavailable reasons.

[analytics.ts](../../../server/src/registry/analytics.ts) separates database selection from calculation; [analytics-milk-out.ts](../../../server/src/registry/analytics-milk-out.ts) derives milk out, sales, buyers and months from the same buckets, so they cannot disagree; [shared analytics types](../../../shared/src/analytics.ts) own the response contract. The routes return a complete calculated snapshot with the requested detail orientation. Full-period metrics do not change when a detail date/filter/page changes. Related totals and details use consistent transaction-backed reads.

## Pagination

Analytics and herd/calving/buyer/people lists use server pagination: 1-based page, 25/50/100 page size, allowlisted sorting and a stable tie-breaker. Filtering precedes counts/paging; filter/sort/page-size changes reset the page. Empty results and removed final pages have explicit recovery. Invalid parameters produce readable errors.

Buyer statements, life-report sections, Feed histories, Health lists and Check details page already-loaded composite collections locally. Their payload sizes are unchanged and local section pages are not URL-backed. Milking/Dispatch paginate whole session drafts, preserving all-row completeness, validation and atomic save. Print/JSON life-report paths retain the full loaded selection, independently of visible page.

## Presentation and examples

The trend precedes comparison. Date/session inspection supports previous/next and URL selection, retains period context and links to source records. Qualifications stay beside values; charts have equivalent data tables. Null buckets are gaps. Failed refresh must be visibly distinguished from fresh data. Day/week/month and session scope remain clear on narrow layouts.

Two animals measured at 10 L in both sessions yield 40 L, four measured slots and two complete animal-days. Replacing one measurement with an explicit unmeasured answer yields 30 measured litres, complete answer coverage but incomplete measurement coverage. It must not become a fabricated zero or confident loss percentage.

Entirely absent historical sessions are enumerated from effective lactations, from the first milking recorded. Today's absent rows are pending. Approximate roster dates and unexpected rows limit confident comparisons. Current week/month comparisons exclude today and show exact ranges and eligible day counts.

## Month workbook

**Download month** in the header makes an Excel file of one month, or of everything since the first record. It is for the owner to keep, and it reuses the calculations above, so its figures match the screens.

- **Tabs, always these and in this order:** Summary, Months, Milk by day, Milk entries, Buyers, Wages, Payments, Feed and crops, Feeding days, Herd, Herd events, Milking, Health. An empty tab says "Nothing recorded".
- **Before the download** the dialog lists what is still open: unanswered sessions, missing prices, unrecorded or partial feeding days, missing wages, and buyers or staff with a balance and no payment since the month ended. None of it blocks the download, and Summary repeats it. A part payment counts as a payment here; the Buyers tab still shows what is owed.
- **Kinds with no record at all** in the month are listed apart from gaps: the app cannot know whether there was anything to record.
- **An empty cell means not recorded**, never zero. The current month is marked "so far". Herd is as of the day of the download.
- **Kept apart:** fodder money is never in the milk figures, and health costs are only on the Health tab. There is no profit figure and there are no formulas.
- **Approximate dates:** a record known only by its month is in that month and prints as "Oct 2026". One known only by its year is left out of a single month, with a note above the table, and is in "Everything".

The file holds names, wages and balances. The server neither stores nor caches it, and `*.xlsx` is ignored by git.

## Limits and evidence

No tank carryover, automatic loss/clinical alarm, unbounded public export or new materialized-total schema is introduced. Dedicated server paging for composite histories remains future work. The only export is the month workbook above; no view can export just what it shows. Measurement practice and real-farm adoption are not established by synthetic fixtures.

[Testing and analytics harness](../../guides/testing.md) owns commands. [Original analytics record](../../records/ANALYTICS_SPEC.md) retains performance measurements and delivery results. [Current UI evidence](../ui/acceptance-status.md) distinguishes exercised browser workflows from unperformed acceptance.
