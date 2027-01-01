# Milk dispatch, buyers and sales

Current reference for `/milk/dispatch` (the week), `/milk/dispatch/session` (one session), `/milk/buyers` and buyer statements. [Shared rules](shared-rules.md) define provenance and retry boundaries.

## Destinations and dispatch states

A destination represents where milk goes, including billable buyers and non-sale household/staff use. Activity dates and standing status determine expected answers. Staff destinations name a person, are non-billable, and are unique per staff member; they must not collapse into one aggregate staff row.

| State | Meaning |
|---|---|
| No row | Dispatch answer is missing |
| `taken` | Recorded positive litres; billable dispatch carries its agreed rate |
| `none` | Explicit no milk taken |

Standing destinations require an explicit answer in every session, or only in the one named by `standing_session` (`morning` or `evening`; null means both). In the other session they are offered with the occasional destinations and never required. The Buyers page sets this when a buyer is added and can change it later; the setting has no history, so a change also applies to how past sessions are counted. Occasional destinations do not create automatic zero rows. Preserving explicit `none` versus absent is essential to reconciliation coverage.

## Rates and money

### Two ways to enter dispatch

`/milk/dispatch/session` is one session and refuses to save while a regular buyer is unanswered. `/milk/dispatch`, the page every link opens, shows seven days and saves only the figures that changed, in one transaction, and MAY leave a regular buyer unanswered. Such a buyer has no row, so the session stays "Partly saved" on the session sheet and counted as open on Today and Check until answered. The rule differs only there (`allowUnanswered` in `saveDispatchSession`, never read from a request).

On the week sheet an empty cell is no answer, `n` is `none`, and clearing a saved cell removes its row. A correction overwrites the row, as on the session sheet. Nothing is expected before the first dispatch ever recorded. "Usual" is the middle of a buyer's last 14 figures in 60 days, per session; a figure over twice or under half of it, and at least 3 L away, is questioned and can still be saved. Reasons and "handed over by" are entered on the session sheet; the week sheet leaves saved ones alone.

### The free milk day

Once an Islamic month the whole day's milk is given away and nobody is charged. The day is ten days after the evening the new moon is announced in Pakistan. That evening cannot be computed, so [free-milk.ts](../../../server/src/registry/free-milk.ts) estimates it from the runtime's Umm al-Qura calendar, which can be a day out, and never uses the network.

- Today shows the day from three days before the first evening it can be until both of that day's sessions are recorded. It offers the evenings that have come: two after a month whose evening is saved (29 or 30 days on), otherwise three.
- A tap saves the evening in `registry_moon_announcements` and fixes the day. Another evening of the same month replaces it, and it can be taken back.
- On the session sheet, **Mark as free milk day** sets everyone expected except the house to `none` with one shared reason, and opens the non-billable `other` destination for the litres when there is exactly one. It fills in the sheet and saves nothing; Undo puts the rows back. It is offered on every date and leads the sheet on the day itself. The week sheet does not have it.

The date never changes a dispatch, a price or a balance: nobody is charged because the saved rows say `none`.

Agreements are effective-dated. A saved dispatch captures `price_minor` and `price_unit_litres`; editing later prices does not recalculate historical transactions. Non-billable destinations cannot carry a billable rate.

`amountMinor = Math.round(litres × priceMinor / unitLitres)`. Money is integer paisa; the lot size has no implicit one-litre default. Example: 12.5 L at Rs 7,000 / 40 L costs Rs 2,187.50. Amounts are derived from saved facts and rounded once at the measurement-to-money boundary.

Buyer balance is the sum of billable dispatch amounts less payment amounts. Cash/bank payments are positive; adjustments are signed and require explanatory notes. Opening balances use explicit adjustments rather than an invented transaction history. Corrections to an agreed opening adjustment should preserve the disagreement through a further adjustment.

The Buyers page and Today lead with the total owed: the sum of positive balances over every buyer, not only the rows on the page. Credit (a buyer who has paid ahead) is stated beside it and never taken off, because one buyer's advance does not settle another's debt. "Last paid" is the latest cash or bank payment; opening balances and other adjustments do not count, and "never" means no payment is recorded.

## Workflows and corrections

Dispatch uses one draft across local pages with whole-session validation/save. Buyer maintenance can open in a separate tab without discarding that draft. Statements retain rates, source context and payment history; browsing requires no recording session. Browser printing expands all loaded deliveries, payments and agreed rates, includes monthly totals, repeats buyer identity and column context, and excludes navigation/payment-entry controls. Screen pagination is restored after printing. Use A4 portrait at 100% scale; Safari output was checked with 35 deliveries and 30 payments. See [acceptance status](../ui/acceptance-status.md) for evidence and print limitations.

Correcting a saved session keeps the price each row was sold at, on the page and in the record. To give one row the price now agreed, save it as `none` and enter it again. A saved occasional buyer marked as not having come is sent in `removed` and taken off in the same save; a standing buyer cannot be removed that way, because its answer is required.

Older effective dispatch/payment rows can be corrected or removed under domain rules; they do not yet have a generic immutable revision trail. Process-local request replay differs from Feed/Health durability. Do not extend one domain's guarantee to another.

## Reconciliation

Measured production minus recorded dispatch is a signed difference, not proof of loss, waste, theft or stock. Separate sold and non-sale litres; preserve missing/partial production and standing-dispatch coverage. [Analytics](analytics.md) owns qualified dashboard calculations. Staff allowance versus collection belongs to [payroll](payroll.md), not an automatic buyer bill.

## Interfaces and limits

Sources: [destinations.ts](../../../server/src/registry/destinations.ts), [dispatch.ts](../../../server/src/registry/dispatch.ts), [dispatch-week.ts](../../../server/src/registry/dispatch-week.ts), [ledger.ts](../../../server/src/registry/ledger.ts), [money.ts](../../../server/src/registry/money.ts) and [routes.ts](../../../server/src/registry/routes.ts). Sales assistant reads are documented in [tools](../integrations/assistant-tools.md).

No structured tank carryover or automatic loss inference is established. Revision-history work remains in [OPEN](../../OPEN.md). The [sales record](../../records/REGISTRY_SALES.md) preserves migration DDL, original decisions and delivery evidence.
