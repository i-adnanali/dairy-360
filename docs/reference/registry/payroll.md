# People and payroll

Current reference for `/labour/people`, person statements and `/labour/payroll`. Navigation, Today and recording-session behavior are defined in [application interactions](../ui/application-interactions.md), not owned by payroll.

## Entities and terms

A person, an employment stint and a pay package are separate records. A person can return in another engagement; overlaps are reviewable without silently merging identities. Engagements distinguish permanent and daily work. Effective-dated terms define cash amount/period and in-kind benefit rows. A later agreement must not rewrite the past.

Milk, flour, accommodation and other benefits remain quantities/terms, not invented monetary values. There is no stored imputed value column. Recorder/witness names in older observations do not become foreign keys to employment identities.

## Wages and payments

Wage periods belong to engagements and store the actual recorded earned amount. Suggested amounts from terms are aids, not proof that wages were paid. Wage-period overlaps are invalid; an engagement overlap is a separate review concern. Bonuses use their supported kind and date contract.

A run is matched to saved wages by its first day. Saving it with a different last day would move the dates under an amount already agreed, so it is refused (`wage_period_dates_change`) unless the request carries `allow_period_change`; the page offers that as *Change the saved dates*.

Payments belong to a person, allowing one handover to settle multiple engagements. Balance is `sum(wage period amounts) − sum(payment amounts)` across that person's engagements. Positive means the farm owes the person. Cash/bank payments must be positive. Adjustments are signed with a note; deductions reduce the balance through an adjustment rather than a fictitious negative wage.

Money is integer minor units. Dates are exact operational dates; animal-history precision does not apply. Saved wage amounts are authoritative rather than recomputed from today's package. [money.ts](../../../server/src/registry/money.ts) owns suggestion arithmetic and rounding.

## Milk allowances

Each staff member's milk destination is non-billable and linked to that person. Dispatch records are the actual milk taken; the package states entitlement. Payroll reads those records without copying them. Comparison must distinguish an elapsed period from a full-month allowance.

Excess taken is not automatically charged as a buyer sale. Any agreed wage adjustment is explicit and documented. Do not infer a financial value for other in-kind benefits or silently net them against cash.

## Workflows and persistence

A pay package is entered on the person's page (`/labour/people/:id`), on the stint it belongs to. Opening a stint goes straight to it, and a payroll row with no package links to it. There are three actions:

- **Add pay package** records the first agreement. It starts on the first of the month, because a payroll run uses the package in force on its first day.
- **Change from a date** records a new agreement, such as a raise. The form starts as a copy of the package in force, and the old one stays on record.
- **Correct a mistake** rewrites the same agreement (`POST /terms/:id/correct`). Saved wages do not change.

Pay is monthly for a salaried stint and daily for a dihari. Zero pay is accepted. Wheat and flour share the stored kind `flour`; the note `wheat` tells them apart. A package can list that kind twice, once as a regular line and once as a yearly line, for example wheat every month and more at harvest. A benefit given once a year, such as grain at harvest, has period `year` and a `month` (migration 14); each requires the other. Milk cannot be yearly, because Payroll compares it with the milk taken. Payroll shows a yearly line as due when the run touches that month. It never changes the suggested wage.

Monthly pay and any daily or monthly benefit can name one month in which they are not given (`cash_except_month`, `except_month`, migration 15). Together with a yearly line this records an agreement such as pay and wheat for eleven months and harvest grain in the twelfth. A run whose first day is in that month suggests 0, lists what is not given, and expects no milk where the milk line is excepted. The wage is still recorded, as 0, and the labour report compares it with 0.

People lists prioritize identity, engagement and balance; person detail makes payment actions available before lengthy history. Payroll recording and payment are clearly separate actions. Session forms retain drafts and hidden-page validation, and refusals retain values.

Migrations 6–7 introduced the labour tables and staff-destination link. Older mutable wage/payment records do not have Feed/Health-style immutable revision history. Corrections/removals and process-local retry handling retain their existing domain boundaries. Source/witness fields are not identical on wage periods and payments; do not invent missing provenance columns.

## Interfaces and limits

Sources: [people.ts](../../../server/src/registry/people.ts), [payroll.ts](../../../server/src/registry/payroll.ts), [routes.ts](../../../server/src/registry/routes.ts), [schema.ts](../../../server/src/registry/schema.ts). Leave/absence policy remains deferred. Operator practice questions and acceptance are tracked in [OPEN](../../OPEN.md).

The [payroll record](../../records/REGISTRY_PAYROLL.md) preserves the detailed original model, migration DDL and worked reasoning. Its application-wide navigation sections are historical context; the current interaction reference owns that behavior.
