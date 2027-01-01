# Feed

Current reference combining confirmed farm practice and delivered behavior. [Shared rules](shared-rules.md) apply.

## Confirmed farm practice

- The owner grows seasonal fodder on owned agricultural land, allocating a couple of acres according to need. Shortfalls are covered by nearby purchases.
- Fresh fodder is cut daily, judged sufficient for the day, and is not weighed.
- Silage is used intermittently, bought by weight and priced per 40 kg. Home-made silage is a future possibility, not current practice.
- Wanda and khall are usually given to milking animals. Amounts are judged personally, not routinely weighed.
- Khall is bought by weight, priced per 40 kg. It is placed in a designated container and fed dry or sometimes mixed with water. That container is not a calibrated weight unit.
- Other additions include ginger, green chilli, spices and ghee, sometimes targeted to pregnant animals. Record the operator's stated purpose without claiming medical/nutritional efficacy or recommending doses.
- One daily feeding summary is enough initially. No morning/evening split is required.
- Part of a fodder crop is sometimes sold standing, by the kanal, at one rate for the whole season. Buyers pay in parts over the season.
- Recipients of fresh fodder and silage have not been exhaustively established. Do not silently assume every animal receives them.

## Workflows

Feed has Overview, Days, Crops, Purchases and Catalogue views; Record feeding is its primary action, and Today's Feeding tile opens the day's account. Add a crop already cutting with unknown dates or acreage; record separately incurred expenses on its detail page. Finish/archive through Correct without fabricating a cutting-end date. Do not duplicate payroll salaries as crop expenses.

### Fodder sales

A crop's page has a Sales section, for a crop in any state including finished or archived. A sale is one buyer's deal for the season: buyer and kanals, with an optional rate per kanal, agreed date (exact or approximate) and notes. A payment has an exact date, an amount above zero and a method (cash or bank). A buyer may have more than one sale on a crop.

- Due is kanals times rate, rounded once to whole paisa. Correcting the rate or area applies to the whole season.
- A sale with no agreed rate says so. Its kanals and payments count; it is left out of every amount due, and the number left out is stated. A rate of zero is refused.
- One buyer's credit never reduces what another owes.
- An acre is 8 kanals. Kept is the crop's kanals less those sold, and is not shown when the acreage is unknown. Selling more than the crop has is pointed out, never refused, because acreage is often approximate.
- What is left is sales due less the crop's own recorded expenses. Payroll wages are not included.
- A sale with payments cannot be removed until its payments are. A sale cannot move to another crop, nor a payment to another sale.

This money is separate from milk: it is in no buyer's milk balance, not in Today's total owed and not in Analytics. Somebody who buys both has two balances.

Purchases retain original quantities and pricing agreements. Unknown quantity is null, not zero. A 400 kg purchase at Rs 2,000 per 40 kg costs Rs 20,000 plus separately entered charges; a known-total trolley needs no weight. Only explicit mass units (g, kg, tonne) convert; custom units must match. Costs are incurred acquisition/expense amounts, not payments or consumed-feed costs.

A delivery date is an exact day or, where the day is forgotten, a month ("Nov 2026"). A month is stored as its 1st with `on_precision: "month"` in the record's JSON; an exact day carries no `on_precision`, so older purchases are unchanged and no migration is needed. A bare year is refused. Every screen shows the month, never the 1st. A month-only purchase can be linked to any feeding day from the start of its month. The purchase list shows it wherever its month touches the chosen dates.

Today links to its selected date's single summary. Explicit fresh/additional answers distinguish recorded, partially recorded and unrecorded days. Add feed lines and source links deliberately; nothing is pre-asserted. Confirm a date-specific milking/herd list or selected animal list, or leave recipients unspecified. Saved recipient snapshots survive later animal-history corrections. Unmeasured feeding and operator-stated preparation/purpose are supported without recommendations.

An untouched, unrecorded day can be started from another recorded day (`feed-day-copy.ts`): the 14 nearest days with feed lines are offered, earlier ones first. What was fed is copied (items, quantities, sources, preparation, purpose, line notes). What was observed is not: the supply assessment, day notes and source reference are left to answer. Groups are resolved again for the new date and need confirming, and a source that day cannot have had is dropped and named. It is a client-side draft; nothing is saved until the day is reviewed and saved, and the server keeps no link between the two days.

Reviewing a day stops at the first unanswered field, moves there and says what it needs (`feed-day-check.ts`); the server stays the authority. A date typed in the Day box opens on Enter or on leaving the box, a date picked from the calendar at once, and a day still to come is refused. Refusals name fields as the forms do, and a refusal inside a feed line gives its number.

A nested purchase commits independently, preserves the daily draft and must be explicitly linked if fed. Cancelling the daily draft retains that purchase. Recording setup uses the existing Session, target gate, FormState and WriteLog. Refresh discards unsaved drafts, as elsewhere in the application.

## Persistence and corrections

Migration 8 adds ten `registry_feed_*` tables, with no seed data and no alterations to older tables. Stable identities, revisions, unique daily dates, item/crop/purchase/animal foreign keys and ordered child rows are relational. Validated scalar effective records are stored in JSON alongside those indexed relationships. Daily JSON also contains the complete account so revisions can reconstruct it; Check verifies agreement with relational lines, sources and recipients.

Migration 17 adds `registry_feed_sales` and `registry_feed_sale_payments` in the same shape, each pointing at its crop or its sale. Totals are derived on every read by `cropSales` in [feed-sales.ts](../../../server/src/registry/feed-sales.ts) and never stored.

Migration 18 rebuilds `registry_feed_sources`, keeping every row, so that a file created from an early draft of migration 8 also accepts purchased stock with no linked invoice as a source.

Every successful create/update/remove appends an immutable before/after revision with operation, recorder, source and server timestamp in the same transaction. Items/crops archive; expense, purchase, daily, sale and payment removal retains revisions. A referenced purchase cannot be removed or changed to a different item or a delivery after its linked feeding. Detail screens expose correction history; removed IDs remain readable through their `/revisions` endpoint and backup, without a one-click restore action. To restore, review the prior content and enter a new effective record.

History and conflict panels list only the fields that differ, in words and rupees (`feed-changes.ts`), with that revision's own recorder and source. The stored JSON is unchanged.

Whole-summary replacement and its revision are atomic. Expected revisions reject stale edits with HTTP 409. The daily conflict panel loads the occupied date alongside the preserved draft and requires explicit adoption. An occupied date is never overwritten.

All feed HTTP writes use the existing provenance/idempotency wrapper plus a durable feed request table. Successful keys bind to the path and body, including provenance; an identical retry returns the original response even after a router restart. Changed content with that key refuses. Failed attempts do not reserve a key. This deliberately strengthens feed replay handling without changing older domains' process-local replay semantics.

The registry backup table enumeration includes all twelve tables, including revisions and request bindings. Restore tests cover source and recipient foreign keys. `checkFeed` participates in the HTTP Check response and snapshot verification; missing days and unknown quantities/costs are valid, not corruption. The standalone `verify:registry` CLI also calls `verifyAll`, so feed integrity is checked there and during backup snapshot verification.

## Reporting choices and boundaries

Coverage starts by default at the first dated feed record of any kind (daily summary, purchase or crop expense), so costs from before the first recorded feeding are counted; the days in between read as not recorded. An explicit inclusive range is up to 3,660 days, and the default start is held to that. Own/purchased/mixed counts overlap, are labelled accordingly and count fresh fodder only: khal is always bought and says nothing about the fodder supply. Purchases in a range where none has a known price read as unknown, never as zero. A month-only purchase counts where its whole month (up to today) is in range; in part of a month it is left out of cost and quantity, and the overview says how many were (`month_only_left_out`). Crop expenses in the figures are for the range; each crop's own row is all time. Purchased material can be reported without an invoice link, so older bought stock remains recordable. Quantity totals stay grouped by original unit, with unmeasured purchase counts. Purchase costs use delivery dates; expense totals use expense dates. Unknown totals are excluded with a count.

The overview screen (`feed-overview`, with its rules in `feed-rows.ts`) has two parts. **Feeding** says in a sentence how the days went, names only the unusual days (short, surplus, unknown supply, no fresh fodder, partly recorded) and draws one square a day for up to the last twelve months. **What they eat** has one row for each feed: an own crop, or an item bought or from elsewhere. A feed both grown and bought is two rows. A crop's row holds only its expenses and an item's only its purchases, so no amount is in two rows. `quantities[]` carries each item and unit's `cost_minor`, `unknown_costs` and `latest` delivery, and each crop its `expense_in_range_minor` beside the all-time `expense_minor`. A crop with no expense reads "None entered", never Rs 0.00, and is named under the total.

Crop status is the latest recorded lifecycle, explicitly labelled rather than reconstructed as a historical as-of state. Crop expenses and distinct linked supply dates are lifetime totals, separately labelled from range totals. These are implementation choices where the spec allowed repository-specific defaults.

Authentication, tenancy, billing, stock balances/forecasting, nutrition recommendations, automatic feeding, feed assistant tools, one balance across milk and fodder, printed fodder statements, fodder sold by weight or by cutting, writing off part of a balance, payroll allocation and supplier payment ledgers remain out of scope. No real farm usability trial was performed. The existing five-animal trial remains open. Presentation roles follow the current [UI reference](../ui/design-system.md).

## Interfaces and presentation

Feed uses route-specific entry actions, grouped quantity/pricing/charges, crop search/lifecycle/reset and native overview disclosures. The daily summary, purchase and crop editors preserve model values, drafts, revisions and exact requests. Histories page loaded records locally; this does not reduce API payload size.

Sources: [feed.ts](../../../server/src/registry/feed.ts), [routes.ts](../../../server/src/registry/routes.ts), [schema.ts](../../../server/src/registry/schema.ts) and the Feed components under [registry/](../../../web-angular/src/app/registry). Fields and validation are defined by source types; do not implement the old proposal's tentative route/table shapes in place of the delivered model.

## Evidence and history

[Current acceptance](../ui/acceptance-status.md) separates source/tests from browser checks. Original requirements are preserved in [the Feed specification](../../records/FEED_SPEC.md), and the isolation incident plus original verification in [the delivery record](../../records/REGISTRY_FEED.md). The incident is retained as evidence, not omitted from history.
