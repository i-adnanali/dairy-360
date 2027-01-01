# Application interaction contracts

Current reference for behavior shared across domains. Individual fields, calculations and write APIs belong to the [domain references](../registry/README.md); how states look belongs to the [design system](design-system.md).

## Navigation

The shell groups Today, Milk (Milking, Dispatch, Buyers), Herd (Animals, Calvings, Health, Breeding), Feed (Overview, Days, Crops, Purchases, Catalogue), Labour (People, Payroll), Analytics, Monitor and Check. Desktop navigation, the phone Menu and the command palette (`Cmd/Ctrl+K`) expose the same hierarchy from [navigation.ts](../../../web-angular/src/app/registry/navigation.ts). The section bar appears only for sections with views. An address under a section with no view of its own (an animal's page, one feeding day) marks its section's nearest view as current. Unknown routes show a recovery screen instead of silently changing location. Escape closes the phone menu and returns focus to its trigger. The first Tab stop is "Skip to content".

On a same-page navigation that only changes the query (a filter, a period, a session), focus stays where it was; a new page moves focus to its heading.

## Today and the session board

Today (`/`) is one list, ranked by consequence, then what buyers owe. Each row reads tag, subject, detail, action, and opens the place it is resolved.

1. Red: milk that must not be sold; sessions of the last 30 days nobody entered; today's late sessions; overdue health and breeding tasks; urgent camera events.
2. Amber: sessions waiting for part of their answers; the session lit **Now** (or **Next**; on another day, **Not recorded**); approvals; work due today; notable camera events; last month's payroll.
3. Quiet: this month's payroll, and **Enter the herd** when no animal is recorded.

Sessions that wait for the same late buyers are one row under the buyers' names, opening the oldest. At most five rows of earlier sessions are listed; the rest are counted and link to Check. The all-clear appears only when nothing red or amber is left, earlier sessions included. The four set-up steps replace the list only on a farm with no records at all.

The **free milk day** follows the list while it is near, and leads the page on the day itself. See [sales](../registry/sales.md#the-free-milk-day).

**Owed to you** gives the total over every buyer, then the eight who owe most with the date of their last payment. It shows only for today, because a balance is what is owed now. Side cards (seven days of milk, last night's camera events, herd by stage) appear only when they have something to say; the milk card reads production, or milk sent out on a farm that does not weigh each animal, and links to Analytics.

The session board in the header shows today's sessions as answered over expected. In the evening half, an open morning milking or dispatch becomes **Late** and also appears on Today. One open session is lit **Now**; feeding is never late. The chip for the sheet you have open reads **Viewing**, only when it is today's exact sheet ([session-board.ts](../../../web-angular/src/app/registry/session-board/session-board.ts) `selectedSlotKey`).

## Browsing, recording and target safeguards

Reads never require recording. To save, the operator starts recording from the header: who is typing (a previously used name or a new one) and where the records come from (Direct entry, Daily herd sheet, Cycle card, Recall, Import; never defaulted). The gate also states the storage target in words. Recording carries on across reloads and tabs of the same browser. It ends when it is stopped from the header in any tab, when a new farm day starts, or when the server holds a different database from the one confirmed; a tab with unsaved entries keeps the recording they were typed under until they are saved or discarded. Opening the gate keeps the current draft, and starting to record keeps it too, so a form filled in beforehand can then be saved. Changing the person or source of an active recording asks before discarding unsaved entries; so does starting again after the database changed under a recording. A pending or unresolved save blocks both. The recorder is not automatically the witness, prescriber, administrator or milker, and provenance is evidence about a record, not authentication.

The storage chip distinguishes the disposable harness, the persistent registry and an unknown target; styling alone is not a storage guarantee.

## URL state and recovery

Date, session, filter, period and page state belongs in the URL where the screen supports it, and Back restores it. Milk session and date steps replace the URL rather than adding history. Filter, sort or page-size changes reset paging. Analytics drilldowns keep the selected period and session. Check and Analytics restore their scroll position when you come back from a linked page ([return-place.ts](../../../web-angular/src/app/registry/return-place.ts)). `/feed/purchases` takes `?item=`, `&from=` and `&to=`; `/milk/buyers/:id` takes `?month=` and starts at that month.

## Forms and drafts

Native controls keep persistent labels, associated help and errors, and keyboard behavior. Refusals keep entered values. Identifier fields (animal, person, buyer, sire) are type-or-pick suggestion lists so spellings stay consistent. Dates are typed as known (`6 Jul 2023`, `jul 2023`, `2023`, plus a guess box for an estimate); precision is read from what was typed, shown back, and cannot be raised without typing more ([date-parse.ts](../../../web-angular/src/app/registry/date-parse.ts)). Numbered choice groups accept their digit or first letter. `Cmd/Ctrl+Enter` saves from a field when the form is ready.

Session sheets (milking, dispatch, payroll) keep one model across locally paged rows; completeness, validation and save cover the whole session. On the milking sheet, Enter moves to the next animal, `m` records not measured and `n` not milked; bare keys never fire from other text fields. The footer names who is still unanswered and offers "Go to the first"; Save stays disabled with its reason until nothing blocks it. Unsaved sheets show "Not saved yet". A saved dispatch changed on screen stops saying "Saved": it counts the changes not saved, and for a single changed figure shows the old and new litres. Submitting a form from the keyboard while recording is off opens the recording question and keeps what was typed. Navigation guards state what unsaved edits would be lost; drafts do not survive a reload.

Dispatch is a week sheet: a grid of buyers by session. `?on=` picks the week and `&session=` puts the caret in that session's first open cell, so the session board, Today, Check and Analytics land where the answer goes. Enter goes down one session past people who only come sometimes and ends at Save; the arrows reach every cell; Cmd/Ctrl+Enter saves. The bar under it says what is unsaved, questions unusual figures, and otherwise counts what is still to come. Totals and "Owes now" include what is typed. It opens on the newest day where the week is wider than the screen, and the buyer column stays put. Changing the week with unsaved figures asks first. "One session" opens the session sheet (`/milk/dispatch/session`) on the session the caret was in, for reasons, "handed over by" and the milk balance; "Whole week" comes back.

A nested Feed purchase saves independently of the feeding draft. Buyer maintenance opens in a separate tab while the dispatch draft stays.

## Writes, conflicts and completion

Pending or uncertain writes lock conflicting changes, and retries preserve endpoint, payload and key; domain guarantees differ as documented in [shared registry rules](../registry/shared-rules.md). Feed and Health expected revisions reject stale edits and offer explicit review of the saved version. Success receipts require server confirmation. Milking can continue to Dispatch with the same date and session.

## Check

`/check` orders findings by consequence: **Needs an answer** (sessions missing answers and finished sessions never entered, each linking to its sheet; past days with no feeding record, from the first one ever recorded, each linking to its day; the all-clear names the days it covers and never vouches for today or for a record that could not be read), **Contradictions in the records** (invariant violations, each with an owner-language heading, the server sentence, a link built from the violation's structured `target`, and the code under Technical details), **People: worth a look** (neutral), then **Reading the records** (date precision by source, calving intervals, milking sessions answered, where the milk went). Recheck keeps the previous results dimmed and `aria-busy`, and hides any clean verdict until the new result arrives.

## Tables, keyboard and assistant

Only overflowing regions receive a named keyboard stop. Tabs and segmented choices take one Tab stop and move with the arrow keys, Home and End. Menus and dialogs restore focus. The assistant opens beside any page or at `/chat`, toggles with `Cmd/Ctrl+/`, shares one conversation across presentations, and keeps technical tool detail behind disclosures. It reads registry records; proposed writes wait for approval and never target registry records. See [frontend architecture](../../architecture/frontend.md).

## Acceptance scope

[Acceptance status](acceptance-status.md) records what has been verified and which checks were skipped by decision. Historical reasons for these contracts are in the [entry UX](../../records/REGISTRY_ENTRY_UX.md) and [payroll](../../records/REGISTRY_PAYROLL.md) records.
