// Feed is an independent record domain. Every handle is injected; revisions and
// effective state commit together. JSON holds scalar fields, relationships have FKs.
import { randomUUID } from "node:crypto";
import { RegistryError } from "./errors";
import { assertDatePrecision } from "./events";
import { cropSales, saleDue } from "./feed-sales";
import { amountMinor } from "./money";
import { milkingRoster } from "./milking";
import { effectiveEvents } from "./project";
import { snapshot } from "./store";
import { addDays } from "./reproduction";
import { farmToday } from "./time";
import { SOURCE_FORMS, type DatePrecision } from "./types";
import type { Db } from "./schema";

export type FeedEntity =
  | "items"
  | "crops"
  | "expenses"
  | "purchases"
  | "daily"
  | "sales"
  | "sale_payments";
/** Every entity, a record's parent before the record itself. */
export const FEED_ENTITIES: readonly FeedEntity[] = [
  "items",
  "crops",
  "expenses",
  "purchases",
  "daily",
  "sales",
  "sale_payments",
];
export type FeedData = Record<string, unknown>;
export interface FeedRecord extends FeedData {
  id: string;
  revision: number;
}
export const FEED_CATEGORIES = [
  "fresh_fodder",
  "silage",
  "concentrate",
  "addition",
  "other",
];
const uid = () => `feed_${randomUUID()}`;
function fail(field: string, message: string): never {
  throw new RegistryError("invalid_payload", message, field);
}
function conflict(message: string): never {
  throw new RegistryError("feed_conflict", message, "revision");
}
/** What a stored field is called when a refusal names it: the words on the form. */
const FIELD_NAMES: Record<string, string> = {
  label: "name",
  item_id: "feed item",
  acreage: "acres",
  sowing_on: "sowing date",
  cutting_start_on: "cutting start date",
  cutting_end_on: "cutting end date",
  agreed_on: "agreed date",
  on: "date",
  from: "start date",
  to: "end date",
  sacks: "number of sacks",
  sack_kg: "weight of one sack",
  basis_quantity: "quantity the price is for, such as 40",
  basis_price_minor: "agreed price",
  basis_unit: "unit the price is for, such as kg",
  goods_minor: "goods total",
  transport_minor: "transport cost",
  other_minor: "other charges",
  amount_minor: "amount",
  rate_minor: "rate per kanal",
  kanals: "number of kanals",
  method: "payment method",
  fresh_status: "answer for fresh fodder",
  additional_status: "answer for additional feed",
  assessment: "fresh-fodder supply",
  source_form: "way this was recorded",
  recorded_by: "name of the person recording",
  observed_by: "name of the person who saw it",
};
const named = (k: string) => FIELD_NAMES[k] ?? k.replaceAll("_", " ");
/** One record of each kind, as a refusal calls it. */
const ENTITY_NAMES: Record<FeedEntity, string> = {
  items: "feed item",
  crops: "crop",
  expenses: "expense",
  purchases: "purchase",
  daily: "feeding day",
  sales: "sale",
  sale_payments: "payment",
};
export function object(value: unknown): FeedData {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("body", "Expected an object.");
  return value as FeedData;
}
function text(b: FeedData, k: string, required = false): string | null {
  const v = b[k];
  if (v == null || v === "") {
    if (required) fail(k, `${k.endsWith("_id") ? "Choose" : "Enter"} the ${named(k)}.`);
    return null;
  }
  if (typeof v !== "string" || v.length > 4000 || !v.trim())
    fail(k, `Enter the ${named(k)} in words, up to 4,000 characters.`);
  return v.trim();
}
function number(
  b: FeedData,
  k: string,
  required = false,
  money = false,
): number | null {
  const v = b[k];
  if (v == null || v === "") {
    if (required) fail(k, `Enter the ${named(k)}.`);
    return null;
  }
  if (
    typeof v !== "number" ||
    !Number.isFinite(v) ||
    (money ? !Number.isSafeInteger(v) || v < 0 : v <= 0)
  )
    fail(
      k,
      `The ${named(k)} must be ${money ? "zero or more, with at most two decimals" : "a number above zero"}.`,
    );
  return v;
}
function choice(b: FeedData, k: string, choices: string[]): string {
  const v = text(b, k);
  if (v === null || !choices.includes(v)) fail(k, `Choose the ${named(k)}.`);
  return v;
}
function bool(b: FeedData, k: string): boolean {
  if (typeof b[k] !== "boolean") fail(k, `Say yes or no for ${named(k)}.`);
  return b[k] as boolean;
}
export function feedDate(v: unknown, field = "on"): string {
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    !Number.isFinite(Date.parse(v)) ||
    new Date(v).toISOString().slice(0, 10) !== v
  )
    fail(
      field,
      `Enter the full ${named(field)}: day, month and year.`,
    );
  return v;
}
function list(v: unknown, field: string): unknown[] {
  if (!Array.isArray(v) || v.length > 500)
    fail(field, `The ${named(field)} can hold at most 500 entries.`);
  return v;
}
function provenance(b: FeedData): FeedData {
  return {
    source_form: choice(b, "source_form", [...SOURCE_FORMS]),
    recorded_by: text(b, "recorded_by", true),
    source_ref: text(b, "source_ref"),
    observed_by: text(b, "observed_by"),
  };
}
/**
 * When a purchase arrived: the day, or only its month, stored as the 1st with
 * `on_precision: "month"`. An exact day carries no precision, as every purchase
 * recorded before months were accepted. A bare year is refused: it would put the
 * cost in no particular month of the overview.
 */
function deliveryDate(b: FeedData): FeedData {
  const precision = text(b, "on_precision") ?? "day";
  if (!text(b, "on") || !["day", "month"].includes(precision))
    fail("on", "Enter the delivery date. If you do not know the day, enter the month, such as Nov 2026.");
  const on = feedDate(b.on);
  if (precision === "day") return { on };
  if (!on.endsWith("-01"))
    fail("on", "A delivery known only by its month cannot name a day. Enter the month, or the full date.");
  return { on, on_precision: "month" };
}
/**
 * A purchase counted in sacks: how many, and what each weighs. Both, or neither.
 * Neither leaves no trace in the record, as in every purchase before sacks were counted.
 */
function sackCount(b: FeedData): { sacks: number; sack_kg: number } | null {
  const sacks = number(b, "sacks"),
    sack_kg = number(b, "sack_kg");
  if (sacks === null && sack_kg === null) return null;
  return { sacks: sacks ?? number(b, "sacks", true)!, sack_kg: sack_kg ?? number(b, "sack_kg", true)! };
}
/** The first and last day a purchase can have arrived. It cannot have arrived after today. */
export function deliveryDays(p: FeedRecord, today: string): [string, string] {
  const on = String(p.on);
  if (p.on_precision !== "month") return [on, on];
  const end = new Date(Date.UTC(+on.slice(0, 4), +on.slice(5, 7), 0)).toISOString().slice(0, 10);
  return [on, end > today ? today : end];
}
/** `<key>_on` with `<key>_precision`, for each key: both, or neither. */
function datedFields(b: FeedData, keys: string[]): FeedData {
  const dates: FeedData = {};
  for (const k of keys) {
    const on = text(b, k + "_on"),
      precision = text(b, k + "_precision");
    if (on) {
      feedDate(on, k + "_on");
      assertDatePrecision({
        occurred_on: on,
        date_precision: precision as DatePrecision,
      });
    } else if (precision) fail(k + "_on", `Enter the ${named(k + "_on")}, or leave it empty.`);
    dates[k + "_on"] = on;
    dates[k + "_precision"] = precision;
  }
  return dates;
}
export function feedList(db: Db, entity: FeedEntity): FeedRecord[] {
  return (
    db
      .prepare(`SELECT data FROM registry_feed_${entity} ORDER BY rowid DESC`)
      .all() as { data: string }[]
  ).map((r) => JSON.parse(r.data) as FeedRecord);
}
export function feedGet(db: Db, entity: FeedEntity, id: string): FeedRecord {
  const r = db
    .prepare(`SELECT data FROM registry_feed_${entity} WHERE id=?`)
    .get(id) as { data: string } | undefined;
  if (!r)
    fail("id", `This ${ENTITY_NAMES[entity]} no longer exists. Reload its list.`);
  return JSON.parse(r.data) as FeedRecord;
}
export function feedDaily(db: Db, on: string): FeedRecord | null {
  feedDate(on);
  const r = db
    .prepare("SELECT data FROM registry_feed_daily WHERE on_date=?")
    .get(on) as { data: string } | undefined;
  return r ? (JSON.parse(r.data) as FeedRecord) : null;
}
export function feedRecipients(db: Db, on: string) {
  feedDate(on);
  const s = snapshot(db),
    events = effectiveEvents(s.events);
  const herd = s.animals
    .filter(
      (a) =>
        events.some(
          (e) =>
            e.animal_id === a.id &&
            ["birth", "acquired"].includes(e.type) &&
            e.occurred_on <= on,
        ) &&
        !events.some(
          (e) =>
            e.animal_id === a.id &&
            e.type === "departure" &&
            e.occurred_on <= on,
        ),
    )
    .map((a) => ({ id: a.id, name: a.name }));
  const milk = new Set(
    milkingRoster(db, { occurred_on: on, session: "morning" }).rows.map(
      (r) => r.animal_id,
    ),
  );
  return { on, herd, milking: herd.filter((a) => milk.has(a.id)) };
}
/** The record each entity hangs from, as its own indexed column. */
function parentColumn(entity: FeedEntity): string | null {
  return (
    (
      {
        expenses: "crop_id",
        purchases: "item_id",
        sales: "crop_id",
        sale_payments: "sale_id",
      } as Partial<Record<FeedEntity, string>>
    )[entity] ?? null
  );
}
/** A refusal inside a feed line says which line, whatever refused it. */
function onLine<T>(index: number, read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (!(e instanceof RegistryError)) throw e;
    const message = e.message.charAt(0).toLowerCase() + e.message.slice(1);
    throw new RegistryError(e.code, `Feed line ${index + 1}: ${message}`, e.field);
  }
}
function normalize(
  db: Db,
  entity: FeedEntity,
  b: FeedData,
  old: FeedRecord | null,
): FeedData {
  const base = { ...provenance(b), notes: text(b, "notes") };
  if (entity === "items") {
    const category = choice(b, "category", FEED_CATEGORIES);
    if (
      old &&
      category !== old.category &&
      db
        .prepare("SELECT 1 FROM registry_feed_lines WHERE item_id=? LIMIT 1")
        .get(old.id)
    )
      fail(
        "category",
        "This item has feeding history. Keep its category and create a separate item for a different kind.",
      );
    const sack_kg = number(b, "sack_kg");
    return {
      ...base,
      label: text(b, "label", true),
      category,
      archived: bool(b, "archived"),
      // Only said of an item sold in sacks of one weight; the purchase form starts from it.
      ...(sack_kg === null ? {} : { sack_kg }),
    };
  }
  if (entity === "crops") {
    return {
      ...base,
      ...datedFields(b, ["sowing", "cutting_start", "cutting_end"]),
      label: text(b, "label", true),
      plot: text(b, "plot"),
      acreage: number(b, "acreage"),
      status: choice(b, "status", ["growing", "cutting", "finished"]),
      archived: bool(b, "archived"),
    };
  }
  if (entity === "expenses") {
    const crop_id = text(b, "crop_id", true)!;
    feedGet(db, "crops", crop_id);
    return {
      ...base,
      crop_id,
      on: feedDate(b.on),
      category: choice(b, "category", [
        "seed",
        "fertilizer",
        "irrigation",
        "machinery_cutting",
        "separate_labour",
        "other",
      ]),
      amount_minor: number(b, "amount_minor", true, true),
    };
  }
  if (entity === "sales") {
    const crop_id = text(b, "crop_id", true)!;
    feedGet(db, "crops", crop_id);
    if (old && old.crop_id !== crop_id)
      fail("crop_id", "This sale belongs to another crop.");
    const kanals = number(b, "kanals", true)!,
      rate_minor = number(b, "rate_minor", false, true);
    if (rate_minor === 0)
      fail(
        "rate_minor",
        "Enter a rate above zero, or leave it blank until it is agreed.",
      );
    if (rate_minor !== null && !Number.isSafeInteger(saleDue(kanals, rate_minor)))
      fail("rate_minor", "The calculated amount is too large.");
    return {
      ...base,
      ...datedFields(b, ["agreed"]),
      crop_id,
      buyer: text(b, "buyer", true),
      kanals,
      rate_minor,
    };
  }
  if (entity === "sale_payments") {
    const sale_id = text(b, "sale_id", true)!;
    feedGet(db, "sales", sale_id);
    if (old && old.sale_id !== sale_id)
      fail("sale_id", "This payment belongs to another sale.");
    const amount_minor = number(b, "amount_minor", true, true);
    if (amount_minor === 0) fail("amount_minor", "Enter a payment above zero.");
    return {
      ...base,
      sale_id,
      on: feedDate(b.on),
      amount_minor,
      method: choice(b, "method", ["cash", "bank"]),
    };
  }
  if (entity === "purchases") {
    const item_id = text(b, "item_id", true)!;
    feedGet(db, "items", item_id);
    // The kilograms of a purchase counted in sacks follow the sacks, whatever else was sent.
    const sack = sackCount(b),
      quantity = sack ? Math.round(sack.sacks * sack.sack_kg * 1000) / 1000 : number(b, "quantity"),
      unit = sack ? "kg" : text(b, "unit");
    if (quantity !== null && !unit)
      fail(
        "unit",
        "Enter the unit for this quantity, such as kg, bag or trolley.",
      );
    const pricing = choice(b, "pricing", ["rate", "total", "unknown"]);
    let goods_minor: number | null = null,
      basis_quantity: number | null = null,
      basis_price_minor: number | null = null,
      basis_unit: string | null = null;
    if (pricing === "rate" && sack) {
      // The price was agreed for one sack.
      basis_quantity = sack.sack_kg;
      basis_price_minor = number(b, "basis_price_minor", true, true)!;
      basis_unit = "kg";
      goods_minor = amountMinor(sack.sacks, basis_price_minor, 1);
    } else if (pricing === "rate") {
      if (quantity === null)
        fail(
          "quantity",
          "To use an agreed rate, enter the quantity. If it was not weighed, choose a known total or an unknown cost.",
        );
      basis_quantity = number(b, "basis_quantity", true);
      basis_price_minor = number(b, "basis_price_minor", true, true);
      basis_unit = text(b, "basis_unit", true);
      const weights: Record<string,number> = {g:0.001,kg:1,tonne:1000};
      const quantityWeight=weights[unit!.toLowerCase()], basisWeight=weights[basis_unit!.toLowerCase()];
      if(unit!==basis_unit && !(quantityWeight && basisWeight)) fail('basis_unit','The quantity and the price must use the same unit. Only g, kg and tonne can be mixed.');
      goods_minor=amountMinor(quantity * (unit===basis_unit?1:quantityWeight/basisWeight),basis_price_minor!,basis_quantity!);
    } else if (pricing === "total")
      goods_minor = number(b, "goods_minor", true, true);
    const transport_minor = number(b, "transport_minor", false, true) ?? 0,
      other_minor = number(b, "other_minor", false, true) ?? 0;
    const total_minor =
      goods_minor === null ? null : goods_minor + transport_minor + other_minor;
    if (total_minor !== null && !Number.isSafeInteger(total_minor))
      fail("goods_minor", "The calculated amount is too large.");
    return {
      ...base,
      item_id,
      ...deliveryDate(b),
      supplier: text(b, "supplier"),
      ...sack,
      quantity,
      unit,
      pricing,
      basis_quantity,
      basis_price_minor,
      basis_unit,
      goods_minor,
      transport_minor,
      other_minor,
      total_minor,
    };
  }
  const on = feedDate(b.on);
  const fresh_status = choice(b, "fresh_status", ["given", "none", "unknown"]),
    additional_status = choice(b, "additional_status", [
      "given",
      "none",
      "unknown",
    ]);
  const assessment = choice(b, "assessment", [
    "enough",
    "short",
    "surplus",
    "unknown",
    "not_applicable",
  ]);
  if ((fresh_status === "none") !== (assessment === "not_applicable"))
    fail(
      "assessment",
      "Not applicable is only for a day when no fresh fodder was given, and such a day needs it.",
    );
  if (fresh_status === "unknown" && assessment !== "unknown")
    fail(
      "assessment",
      "If you do not know whether fresh fodder was given, choose Unknown for the supply too.",
    );
  const oldLines = (old?.lines ?? []) as FeedData[];
  const lines = list(b.lines, "lines").map((value, i) => onLine(i, () => {
    const l = object(value),
      item_id = text(l, "item_id", true)!,
      item = feedGet(db, "items", item_id);
    const quantity = number(l, "quantity"),
      unit = text(l, "unit");
    if (quantity !== null && !unit)
      fail(
        "unit",
        "Enter the unit for this quantity, or leave the quantity blank.",
      );
    const recipients = choice(l, "recipients", [
      "unspecified",
      "milking",
      "herd",
      "selected",
    ]);
    const animal_ids = list(l.animal_ids, "animal_ids").map((v) => {
      if (typeof v !== "string") fail("animal_ids", "Choose the animals from the list.");
      return v;
    });
    if (new Set(animal_ids).size !== animal_ids.length)
      fail("animal_ids", "The same animal is listed twice. Remove one.");
    if (recipients === "unspecified" && animal_ids.length)
      fail("animal_ids", "Animals are listed although who was fed is not known. Choose Chosen animals, or remove them.");
    if (recipients === "selected" && !animal_ids.length)
      fail("animal_ids", "Choose at least one animal, or choose Not known.");
    const previous = oldLines.find((x) => x.id === l.id);
    const preserved =
      previous &&
      old?.on === on &&
      previous.recipients === recipients &&
      JSON.stringify(previous.animal_ids) === JSON.stringify(animal_ids);
    if (!preserved && recipients !== "unspecified") {
      const candidates = feedRecipients(db, on);
      const eligible =
        recipients === "milking" ? candidates.milking : candidates.herd;
      if (animal_ids.some((id) => !eligible.some((a) => a.id === id)))
        fail(
          "animal_ids",
          "One of these animals was not in that group on this date. Go back to editing, use the animals on record now, and save again.",
        );
      if (recipients !== "selected" && eligible.length !== animal_ids.length)
        fail(
          "animal_ids",
          "The list is not the whole group on this date. Go back to editing and use the animals on record now, or choose Chosen animals.",
        );
      if (l.recipients_confirmed !== true)
        fail("animal_ids", "Confirm the displayed recipients before saving.");
    }
    const sources = list(l.sources, "sources").map((v) => {
      const src = object(v),
        kind = choice(src, "kind", [
          "crop",
          "purchase",
          "purchased",
          "other",
          "unknown",
        ]);
      const ref_id = text(src, "ref_id");
      if (kind === "crop") {
        if (item.category !== "fresh_fodder")
          fail("sources", "Only fresh fodder can come from an own crop.");
        feedGet(db, "crops", ref_id ?? "");
      }
      if (kind === "purchase") {
        const p = feedGet(db, "purchases", ref_id ?? "");
        if (p.item_id !== item_id)
          fail(
            "sources",
            "The linked purchase must be for the same feed item.",
          );
        if (String(p.on) > on)
          fail("sources", "That purchase was delivered after this day. Choose an earlier one.");
      }
      if (["purchased", "other", "unknown"].includes(kind) && ref_id)
        fail(
          "sources",
          "Only an own crop or a recorded purchase can be linked.",
        );
      return { kind, ref_id };
    });
    if (!sources.length)
      fail(
        "sources",
        "Choose where it came from. If you do not know, choose Unknown source.",
      );
    if (new Set(sources.map((s) => JSON.stringify(s))).size !== sources.length)
      fail("sources", "The same source is chosen twice. Remove one.");
    return {
      id: previous?.id ?? uid(),
      item_id,
      quantity,
      unit,
      recipients,
      animal_ids,
      recipients_confirmed: true,
      sources,
      preparation: choice(l, "preparation", [
        "dry",
        "water_mixed",
        "other",
        "unknown",
      ]),
      notes: text(l, "notes"),
      purpose: text(l, "purpose"),
    };
  }));
  if (new Set(lines.map((l) => l.id)).size !== lines.length)
    fail("lines", "The same feed line is listed twice. Remove one.");
  const fresh = lines.filter(
    (l) => feedGet(db, "items", l.item_id).category === "fresh_fodder",
  ).length;
  if ((fresh_status === "given") !== fresh > 0)
    fail(
      "fresh_status",
      fresh > 0
        ? "Fresh fodder is listed, but not marked as given. Change the answer or remove its line."
        : "Fresh fodder is marked as given, but no fresh fodder is listed. Add a feed line for it.",
    );
  if ((additional_status === "given") !== lines.length > fresh)
    fail(
      "additional_status",
      lines.length > fresh
        ? "Other feed is listed, but additional feed is not marked as given. Change the answer or remove its line."
        : "Additional feed is marked as given, but none is listed. Add a feed line for it.",
    );
  return {
    ...base,
    on,
    fresh_status,
    additional_status,
    assessment,
    completeness: [fresh_status, additional_status, assessment].includes(
      "unknown",
    )
      ? "partial"
      : "complete",
    lines,
  };
}
export function feedSave(
  db: Db,
  entity: FeedEntity,
  body: FeedData,
  id?: string,
): FeedRecord {
  return db
    .transaction(() => {
      const old = id ? feedGet(db, entity, id) : null;
      if (old ? body.revision !== old.revision : body.revision !== 0)
        conflict(
          "This record changed in another tab. Reload and review before saving; your draft has not been saved.",
        );
      if (entity === "daily") {
        const occupied = feedDaily(db, feedDate(body.on));
        if (occupied && occupied.id !== id)
          conflict(
            "A feeding summary already exists on that date. Open it to review; it will not be overwritten.",
          );
      }
      const data = normalize(db, entity, body, old);
      if (entity === "purchases" && old) {
        const links = db
          .prepare(
            "SELECT d.on_date FROM registry_feed_sources s JOIN registry_feed_lines l ON l.id=s.line_id JOIN registry_feed_daily d ON d.id=l.summary_id WHERE s.purchase_id=?",
          )
          .all(old.id) as { on_date: string }[];
        if (links.length && data.item_id !== old.item_id)
          fail(
            "item_id",
            "This purchase is linked to feeding history. Correct those sources before changing its item.",
          );
        if (links.some((l) => l.on_date < String(data.on)))
          fail(
            "on",
            "This purchase was already fed on an earlier day, so it cannot be dated after a linked feeding day. Correct that day first.",
          );
      }
      const record: FeedRecord = {
        ...data,
        id: old?.id ?? uid(),
        revision: (old?.revision ?? 0) + 1,
        recorded_at: new Date().toISOString(),
      };
      if (entity === "daily") {
        const occupied = feedDaily(db, String(record.on));
        if (occupied && occupied.id !== id)
          conflict(
            "A feeding summary already exists on that date. Open it to review; it will not be overwritten.",
          );
      }
      const parent = parentColumn(entity);
      const cols = parent
        ? { [parent]: record[parent] }
        : entity === "daily"
          ? { on_date: record.on }
          : {};
      const keys = ["id", "revision", "data", ...Object.keys(cols)],
        values = [
          record.id,
          record.revision,
          JSON.stringify(record),
          ...Object.values(cols),
        ];
      db.prepare(
        `INSERT INTO registry_feed_${entity} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")}) ON CONFLICT(id) DO UPDATE SET ${keys
          .slice(1)
          .map((k) => `${k}=excluded.${k}`)
          .join(",")}`,
      ).run(...values);
      if (entity === "daily") {
        db.prepare("DELETE FROM registry_feed_lines WHERE summary_id=?").run(
          record.id,
        );
        for (const [position, line] of (record.lines as FeedData[]).entries()) {
          db.prepare("INSERT INTO registry_feed_lines VALUES (?,?,?,?,?)").run(
            line.id,
            record.id,
            line.item_id,
            position,
            JSON.stringify(line),
          );
          for (const src of line.sources as FeedData[])
            db.prepare(
              "INSERT INTO registry_feed_sources VALUES (?,?,?,?,?)",
            ).run(
              uid(),
              line.id,
              src.kind,
              src.kind === "crop" ? src.ref_id : null,
              src.kind === "purchase" ? src.ref_id : null,
            );
          for (const animal of line.animal_ids as string[])
            db.prepare("INSERT INTO registry_feed_recipients VALUES (?,?)").run(
              line.id,
              animal,
            );
        }
      }
      audit(
        db,
        entity,
        record.id,
        record.revision,
        old ? "correct" : "create",
        old,
        record,
        body,
      );
      return record;
    })
    .immediate();
}
function audit(
  db: Db,
  entity: FeedEntity,
  id: string,
  revision: number,
  operation: string,
  before: FeedRecord | null,
  after: FeedRecord | null,
  by: FeedData,
) {
  db.prepare(
    "INSERT INTO registry_feed_revisions VALUES (?,?,?,?,?,?,?,?,?)",
  ).run(
    uid(),
    entity,
    id,
    revision,
    operation,
    before ? JSON.stringify(before) : null,
    after ? JSON.stringify(after) : null,
    JSON.stringify(provenance(by)),
    new Date().toISOString(),
  );
}
export function feedRemove(
  db: Db,
  entity: FeedEntity,
  id: string,
  b: FeedData,
) {
  return db
    .transaction(() => {
      const old = feedGet(db, entity, id);
      provenance(b);
      if (b.revision !== old.revision)
        conflict("This record changed. Reload and review before removal.");
      if (entity === "items" || entity === "crops")
        fail("id", "This cannot be deleted. Archive it instead.");
      if (
        entity === "purchases" &&
        db
          .prepare("SELECT 1 FROM registry_feed_sources WHERE purchase_id=?")
          .get(id)
      )
        fail(
          "id",
          "This purchase is linked to feeding history. Correct the feeding sources first, or retain and correct this purchase.",
        );
      if (
        entity === "sales" &&
        db
          .prepare("SELECT 1 FROM registry_feed_sale_payments WHERE sale_id=?")
          .get(id)
      )
        fail(
          "id",
          "This sale has payments. Remove its payments first, or correct the sale.",
        );
      audit(db, entity, id, old.revision + 1, "remove", old, null, b);
      db.prepare(`DELETE FROM registry_feed_${entity} WHERE id=?`).run(id);
      return { removed: id };
    })
    .immediate();
}
const MAX_RANGE_DAYS = 3660;
/**
 * Where a range starts when nobody chose a start: the first dated feed record of
 * any kind. Starting at the first feeding day left out the seed and khal paid for
 * before anybody recorded a feeding. Held to the longest range the reads accept,
 * so one mistyped year cannot stop the overview opening.
 */
export function feedFirstDay(db: Db, to: string): string {
  feedDate(to, "to");
  const earliest = new Date(Date.parse(to) - (MAX_RANGE_DAYS - 1) * 86400000)
    .toISOString()
    .slice(0, 10);
  const first = (["daily", "purchases", "expenses"] as const)
    .flatMap((entity) => feedList(db, entity).map((r) => String(r.on)))
    .reduce((a, b) => (b < a ? b : a), to);
  return first < earliest ? earliest : first;
}
/** Past days nobody recorded feeding for, as Check lists them. */
export interface FeedingReport {
  /** The first day feeding was ever recorded for. Nothing is owed before it. */
  first_on: string | null;
  /** The last finished day: today is not late while it can still be recorded. */
  through: string;
  missing: number;
  /** Newest first, capped; `missing` counts them all. */
  unrecorded: string[];
}
const LISTED_DAYS = 14;
/** A partly recorded day is not missing: somebody has answered for it. */
export function feedingReport(db: Db, through: string): FeedingReport {
  const recorded = new Set(
    (db.prepare("SELECT on_date FROM registry_feed_daily ORDER BY on_date").all() as { on_date: string }[]).map((r) => r.on_date),
  );
  const first_on = [...recorded][0] ?? null,
    days: string[] = [];
  if (first_on !== null)
    for (let on = through; on >= first_on; on = addDays(on, -1)) if (!recorded.has(on)) days.push(on);
  return { first_on, through, missing: days.length, unrecorded: days.slice(0, LISTED_DAYS) };
}
export function feedHistory(db: Db, from: string, to: string) {
  feedDate(from, "from");
  feedDate(to, "to");
  const n = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
  if (n < 1 || n > MAX_RANGE_DAYS) fail("to", "The end date must be on or after the start date, and at most ten years later.");
  const byDate = new Map(feedList(db, "daily").map((r) => [r.on, r]));
  return Array.from({ length: n }, (_, i) => {
    const on = new Date(Date.parse(from) + i * 86400000)
      .toISOString()
      .slice(0, 10);
    return { on, summary: byDate.get(on) ?? null };
  });
}
export function feedOverview(db: Db, from: string, to: string, today = farmToday()) {
  const days = feedHistory(db, from, to),
    accounts = days.flatMap((d) => (d.summary ? [d.summary] : []));
  // A purchase known only by its month counts where the whole month is in range.
  // In part of it, it may have come on either side: it is left out, and said so.
  const near = feedList(db, "purchases").filter((p) => {
      const [first, last] = deliveryDays(p, today);
      return first <= to && last >= from;
    }),
    purchases = near.filter((p) => {
      const [first, last] = deliveryDays(p, today);
      return first >= from && last <= to;
    }),
    expenses = feedList(db, "expenses").filter(
      (p) => String(p.on) >= from && String(p.on) <= to,
    );
  const quantities: {
    item_id: string;
    unit: string;
    quantity: number;
    unmeasured: number;
    cost_minor: number;
    unknown_costs: number;
    /** By delivery, not by when it was typed in. */
    latest: { on: string; on_precision: string | null; quantity: number | null };
  }[] = [];
  for (const p of purchases) {
    const latest = {
      on: String(p.on),
      on_precision: (p.on_precision as string | undefined) ?? null,
      quantity: p.quantity === null ? null : Number(p.quantity),
    };
    let group = quantities.find(
      (g) => g.item_id === p.item_id && g.unit === (p.unit ?? "unspecified"),
    );
    if (!group) {
      group = {
        item_id: String(p.item_id),
        unit: String(p.unit ?? "unspecified"),
        quantity: 0,
        unmeasured: 0,
        cost_minor: 0,
        unknown_costs: 0,
        latest,
      };
      quantities.push(group);
    }
    if (p.quantity === null) group.unmeasured++;
    else group.quantity += Number(p.quantity);
    if (p.total_minor === null) group.unknown_costs++;
    else group.cost_minor += Number(p.total_minor);
    if (latest.on > group.latest.on) group.latest = latest;
  }
  // Fresh fodder only: these stand under "Fresh-fodder supply", and khal is
  // bought every time without the fodder ever running short.
  const fresh = new Set(
    feedList(db, "items")
      .filter((i) => i.category === "fresh_fodder")
      .map((i) => i.id),
  );
  const sourceDays = (kind: string) =>
    accounts.filter((a) =>
      (a.lines as FeedData[]).some((l) => fresh.has(String(l.item_id)) &&
        (l.sources as FeedData[]).some(
          (s) =>
            s.kind === kind || (kind === "purchase" && s.kind === "purchased"),
        ),
      ),
    );
  const own = sourceDays("crop"),
    bought = sourceDays("purchase");
  return {
    from,
    to,
    days,
    recorded: accounts.filter((a) => a.completeness === "complete").length,
    partial: accounts.filter((a) => a.completeness === "partial").length,
    unrecorded: days.length - accounts.length,
    assessments: Object.fromEntries(
      ["enough", "short", "surplus", "unknown", "not_applicable"].map((k) => [
        k,
        accounts.filter((a) => a.assessment === k).map((a) => a.on),
      ]),
    ),
    own_days: own.length,
    purchased_days: bought.length,
    mixed_days: own.filter((a) => bought.some((b) => b.id === a.id)).length,
    quantities,
    purchase_cost_minor: purchases.reduce(
      (n, p) => n + Number(p.total_minor ?? 0),
      0,
    ),
    unknown_costs: purchases.filter((p) => p.total_minor === null).length,
    month_only_left_out: near.length - purchases.length,
    expense_cost_minor: expenses.reduce(
      (n, p) => n + Number(p.amount_minor),
      0,
    ),
    crops: feedList(db, "crops").map((c) => {
      const { summary } = cropLedger(db, c);
      return {
        ...c,
        expense_minor: summary.expense_minor,
        expense_in_range_minor: expenses
          .filter((e) => e.crop_id === c.id)
          .reduce((n, e) => n + Number(e.amount_minor), 0),
        sales_summary: summary,
        supply_days: cropDays(db, c.id),
      };
    }),
  };
}
/** A crop's sales and payments, set against its own recorded expenses. */
export function cropLedger(db: Db, crop: FeedRecord) {
  return cropSales(
    crop,
    feedList(db, "sales"),
    feedList(db, "sale_payments"),
    feedList(db, "expenses")
      .filter((e) => e.crop_id === crop.id)
      .reduce((n, e) => n + Number(e.amount_minor), 0),
  );
}
export function cropDays(db: Db, id: string): string[] {
  return (
    db
      .prepare(
        "SELECT DISTINCT d.on_date FROM registry_feed_daily d JOIN registry_feed_lines l ON l.summary_id=d.id JOIN registry_feed_sources s ON s.line_id=l.id WHERE s.crop_id=? ORDER BY d.on_date",
      )
      .all(id) as { on_date: string }[]
  ).map((r) => r.on_date);
}
export function feedStanding(db: Db, on: string) {
  const r = feedDaily(db, on);
  if (!r) return { state: "unrecorded", summary: "Not recorded" };
  const extras = (r.lines as FeedData[])
    .filter(
      (l) =>
        feedGet(db, "items", String(l.item_id)).category !== "fresh_fodder",
    )
    .map(
      (l) =>
        `${feedGet(db, "items", String(l.item_id)).label} to ${l.recipients === "milking" ? "confirmed milking animals" : l.recipients === "herd" ? "confirmed herd" : l.recipients === "selected" ? "selected animals" : "unspecified recipients"}`,
    );
  return {
    state: String(r.completeness),
    summary: `${r.completeness === "partial" ? "Feed partially recorded" : "Feed recorded"} — fresh fodder ${r.fresh_status}, supply ${String(r.assessment).replace("_", " ")}${extras.length ? "; " + extras.join("; ") : ""}.`,
  };
}

/** Integrity checks do not compare saved recipients with today's projections. */
export function checkFeed(
  db: Db,
): { invariant: number; name: string; detail: string }[] {
  if (
    !db
      .prepare("SELECT 1 FROM sqlite_master WHERE name='registry_feed_daily'")
      .get()
  )
    return [];
  const issues: { invariant: number; name: string; detail: string }[] = [];
  const issue = (detail: string) =>
    issues.push({ invariant: 29, name: "feed-record-integrity", detail });
  for (const entity of FEED_ENTITIES) {
    const parent = parentColumn(entity);
    for (const row of db
      .prepare(`SELECT * FROM registry_feed_${entity}`)
      .all() as FeedData[]) {
      try {
        const r = JSON.parse(String(row.data)) as FeedRecord;
        if (r.id !== row.id || r.revision !== row.revision)
          issue(
            `${entity} ${row.id}: effective identity/revision disagrees with stored data.`,
          );
        const normalized = normalize(db, entity, r, r);
        for (const [key, value] of Object.entries(normalized))
          if (JSON.stringify(value) !== JSON.stringify(r[key]))
            issue(`${entity} ${r.id}: inconsistent ${key}.`);
        if (
          (parent && r[parent] !== row[parent]) ||
          (entity === "daily" && r.on !== row.on_date)
        )
          issue(`${entity} ${r.id}: relationship disagrees with record.`);
        const auditRow = db
          .prepare(
            "SELECT after_json FROM registry_feed_revisions WHERE entity=? AND entity_id=? AND revision=?",
          )
          .get(entity, r.id, r.revision) as { after_json: string } | undefined;
        if (!auditRow || auditRow.after_json !== row.data)
          issue(
            `${entity} ${r.id}: effective state differs from its revision history.`,
          );
        if (entity === "daily") {
          const rows = db
            .prepare(
              "SELECT * FROM registry_feed_lines WHERE summary_id=? ORDER BY position",
            )
            .all(r.id) as FeedData[];
          if (rows.length !== (r.lines as FeedData[]).length)
            issue(`daily ${r.id}: line count differs.`);
          for (const line of r.lines as FeedData[]) {
            const stored = rows.find((x) => x.id === line.id);
            if (
              !stored ||
              stored.data !== JSON.stringify(line) ||
              stored.item_id !== line.item_id
            )
              issue(`daily ${r.id}: line ${line.id} differs.`);
            const recipients = (
              db
                .prepare(
                  "SELECT animal_id FROM registry_feed_recipients WHERE line_id=? ORDER BY animal_id",
                )
                .all(line.id) as { animal_id: string }[]
            ).map((x) => x.animal_id);
            if (
              JSON.stringify(recipients) !==
              JSON.stringify([...(line.animal_ids as string[])].sort())
            )
              issue(`daily ${r.id}: recipient snapshot differs.`);
            const sources = (
              db
                .prepare(
                  "SELECT kind,crop_id,purchase_id FROM registry_feed_sources WHERE line_id=?",
                )
                .all(line.id) as FeedData[]
            )
              .map((x) =>
                JSON.stringify({
                  kind: x.kind,
                  ref_id: x.crop_id ?? x.purchase_id,
                }),
              )
              .sort();
            if (
              JSON.stringify(sources) !==
              JSON.stringify(
                (line.sources as FeedData[])
                  .map((x) => JSON.stringify(x))
                  .sort(),
              )
            )
              issue(`daily ${r.id}: source references differ.`);
          }
        }
      } catch (e) {
        issue(
          `${entity} ${row.id}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
  }
  for (const row of db.pragma("foreign_key_check") as {
    table: string;
    rowid: number;
  }[])
    if (row.table.startsWith("registry_feed_"))
      issue(`${row.table}: dangling reference at row ${row.rowid}.`);
  return issues;
}
