# Animals and calving

Current reference for animal identity, effective lifecycle events and derived herd state. [Shared rules](shared-rules.md) define time, provenance and retry boundaries.

## Model and invariants

`registry_animals` holds identity; `registry_animal_events` holds source history. Status, parentage and lactations are projections rebuilt from effective events. Superseded events remain available for provenance. Serial allocation is durable and independent of editable tag/name text.

Animal events are append-only. Per-connection SQLite configuration and triggers participate in that guarantee; opening a new connection must preserve the required settings. Corrections append superseding facts rather than rewriting original history. Identity corrections follow their separate domain path: *Correct details* on the animal's page (`correctAnimal`) changes the name, tag, post, sex, arrival or birth date in one step. Dates are corrected by superseding events, a calf's sex is corrected on its dam's calving too, and a note event keeps the old values. A calf's birth date is still corrected through its dam's calving.

Every animal has exactly one origin event. It is `acquired` for an animal that came from elsewhere (`addAcquiredAnimal`; the arrival date may be a guessed year and the seller may be blank). It is `birth` for an animal born on the farm, and that birth is written in one of two ways. Normally a dam's calving writes it. For an adult born on the farm whose mother nobody remembers, `addFarmBornAnimal` writes it with `dam_id: null` and no calving. The birth date is required, and an estimated year is acceptable. Parentage then holds a dam edge of certainty `unknown` with no parent, which keeps invariant 7 true without inventing a dam. Such an animal calves, dries off and is milked like any other. It cannot yet be linked to a calving remembered later ([OPEN-061](../../OPEN.md#open-061)), so enter the mother and her calving instead whenever she is known, even roughly.

Calving is a transaction: the dam's calving, calf identity or eligible existing calf link, birth history, parentage and projections must agree atomically. A stillborn calf still has an identity and birth event and the calving still contributes to parity/lactation history. The link picker exposes ineligible candidates with reasons; server validation rechecks eligibility at save time.

Changing a calving date uses the coupled correction operation so the dam and calf histories cannot diverge. Existing milk measurements retain animal/date identity rather than a fragile lactation projection ID. Event ordering is canonical, not dependent on insertion order.

## Time and display

Birth, acquisition and historical events retain exact/month/year precision and estimation. Display truncates to recorded precision instead of presenting synthetic January/first-day dates as known facts. Calving intervals qualify approximate history separately; do not pool measured and uncertain intervals into an unqualified mean.

The current projection uses an 18-month provisional calf threshold; other life-stage transitions are event-driven. Calving validation includes the domain gestation floor and duplicate-entry protections, and the two calving-window warnings ([Breeding](breeding.md#calving-warnings)). Supported overrides must preserve their reason/provenance; the gestation floor is not silently bypassed by presentation code.

## Workflows

Add animal asks where the animal came from: *Bought in* takes an arrival date (required), an optional seller and an optional birth date; *Born here, mother not known* takes a required birth date and posts to `POST /animals/born-here`; *Born here, mother is on the farm* writes nothing: it hides the fields, explains that the mother's calving creates the animal (add the mother first if she is not recorded, then record her calving and choose a new calf, or link one already entered as bought in), and links to the calving form. Switching between them clears the dates typed under the other. Herd search and filters lead to animal identity and history. Animal detail combines identity and readable effective event history while retaining correction/source access. Calving entry queries eligible calves rather than asking the operator to guess whether an identity exists. Precision-aware before/after summaries support correction review.

Reads work without a recording session; writes retain recorder/source and target safeguards. Drafts, refusals and recovery follow [application interactions](../ui/application-interactions.md). Health and feed participation link to their independent domain records. [Life reports](health.md) combine recorded facts without inferring profitability or medical conclusions.

## Interfaces and source

- [entry.ts](../../../server/src/registry/entry.ts): identity operations (`addAcquiredAnimal`, `addFarmBornAnimal`, life events).
- [correct-animal.ts](../../../server/src/registry/correct-animal.ts): corrections to an animal's own details.
- [calving.ts](../../../server/src/registry/calving.ts): calving transaction and validation.
- [project.ts](../../../server/src/registry/project.ts): effective-history projection.
- [routes.ts](../../../server/src/registry/routes.ts): HTTP requests, validation and error mapping.
- [CLI guide](../../guides/registry-cli.md): explicit add/event/calving/correction/rebuild commands.

The API returns superseded history where needed and structured errors rather than hiding invalid candidates or fabricating missing values. [Check](../ui/application-interactions.md#check) and source invariant tests distinguish hard violations from incomplete history.

## Limits and evidence

Real backfill and the five-animal operator trial are not declared complete. No current database contents are inferred from old empty-registry checks. Original decisions, event taxonomy and migration DDL are preserved in [the registry record](../../records/REGISTRY.md); current schema/types remain executable authority for field-level constraints.
