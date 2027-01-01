import { DestroyRef } from '@angular/core';
// `/` -- what needs the owner now.
//
// ---------------------------------------------------------------------------
// MILK AND MONEY FIRST (24 Dec 2026)
// ---------------------------------------------------------------------------
// The day's sessions are in the shell's strip. This screen is one ranked list
// of everything else that is owed an answer, then who owes the farm:
//
//   red      milk that must not be sold, sessions nobody entered, late and
//            overdue work
//   amber    buyers whose litres are still to come, the session due now, work
//            due today, last month's payroll
//   quiet    this month's payroll, and starting the herd when there is none
//   below    the total owed, and each buyer's balance and last payment
//
// It used to open on herd set-up steps for a farm with months of milk recorded
// and no animals entered: "the registry is empty" was simply untrue.
//
// THE PAYROLL LINE PROMPTS ABOUT LAST MONTH, NOT THIS ONE. The current month is
// outstanding for the whole of it, so it is stated in passing and never flagged.

import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';

import { RegistryApi, type FarmEventRow, type FarmEventsWindow } from "../api";
import { windowFor } from "../farm-monitor/farm-monitor";
import { farmMoment, farmToday, likelySession } from "../today";
import { urlParams } from "../url-state";
import type { DayBoard, DestinationListRow, DestinationPage, DispatchSessionCompleteness, FreeMilkDay, HerdRow } from "../types";
import { formatMinor } from "../money";
import type { HealthBoard } from "../health-workflows";
import { lifeStage } from "../life-stage";
import { breedingTaskLabel, dayRange } from "../reproduction";
import { FreeMilkDayCard } from "../free-milk-day/free-milk-day";
import { buildSlots } from "../session-board/session-board";
import { ErrorPanel } from "../../ui/surface";
import { HelpText } from "../../ui/text";
import { PageHeading } from "../../ui/heading";
import { PendingApprovals } from "../../core/pending-approvals";
import { Assistant } from "../../core/assistant";
import type { AnalyticsReport } from '@dairy/shared';

export interface AttentionItem {
  key: string;
  /** `none`: a fact or an offer, not something owed. */
  severity: 'danger' | 'warning' | 'none';
  /** "Overdue", "Not for sale", "Awaiting approval". Never colour alone. */
  badge: string;
  subject: string;
  what: string;
  when: string;
  action: string;
  link?: string[];
  query?: Record<string, string>;
  /** For items that open the assistant rather than a route. */
  opensAssistant?: boolean;
}

export interface MilkDay {
  on: string;
  label: string;
  litres: number | null;
  /** Measurements still pending or missing for the day: the bar is a floor, not a total. */
  partial: boolean;
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const SHORT = MONTHS.map((m) => m.slice(0, 3));

function shortDate(on: string): string {
  const [, m, d] = on.split('-').map(Number);
  return `${d} ${SHORT[m - 1]}`;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function weekday(on: string): string {
  const [y, m, d] = on.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** "Thu 5 Nov": the weekday is how a missed milking is remembered. */
function dayOf(on: string): string {
  return `${weekday(on).slice(0, 3)} ${shortDate(on)}`;
}

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

function nameList(names: readonly string[]): string {
  if (names.length > 3) return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** How many rows of earlier sessions Today lists before it points at Check. */
const EARLIER_ROWS = 5;

/**
 * Pure: the sessions earlier days still owe, newest first.
 *
 * A session nobody entered is its own row: it opens an empty sheet. Sessions
 * that wait only for the same late buyer are ONE row under that buyer's name,
 * because the figures arrive together and are typed together.
 */
export function earlierItems(board: DayBoard): AttentionItem[] {
  const e = board.earlier;
  const rows: { newest: string; sessions: number; item: AttentionItem }[] = [];
  const at = (on: string, session: string) => `${on} ${session === 'morning' ? 0 : 1}`;

  const late = new Map<string, DispatchSessionCompleteness[]>();
  for (const s of e.dispatch) {
    if (s.recorded_standing === 0) {
      rows.push({
        newest: at(s.occurred_on, s.session), sessions: 1,
        item: {
          key: `dispatch-${s.occurred_on}-${s.session}`, severity: 'danger', badge: 'Not entered',
          subject: s.session === 'morning' ? 'Morning dispatch' : 'Evening dispatch',
          what: dayOf(s.occurred_on), when: plural(s.expected_standing, 'buyer'),
          action: 'Enter', link: ['/milk/dispatch'], query: { on: s.occurred_on, session: s.session },
        },
      });
    } else {
      const who = s.missing.join('\0');
      late.set(who, [...(late.get(who) ?? []), s]);
    }
  }
  for (const [who, sessions] of late) {
    const newest = sessions[0], oldest = sessions[sessions.length - 1];
    const name = (s: DispatchSessionCompleteness) => `${dayOf(s.occurred_on)} ${s.session}`;
    rows.push({
      newest: at(newest.occurred_on, newest.session), sessions: sessions.length,
      item: {
        key: `late-buyer-${who}`, severity: 'warning', badge: 'Still to come',
        subject: nameList(newest.missing),
        what:
          sessions.length === 1 ? `${name(newest)} dispatch`
          : sessions.length === 2 ? `${name(oldest)} and ${name(newest)} dispatch`
          : `${sessions.length} dispatch sessions, ${name(oldest)} to ${name(newest)}`,
        when: '',
        // The oldest: that is the one to enter next.
        action: 'Enter', link: ['/milk/dispatch'], query: { on: oldest.occurred_on, session: oldest.session },
      },
    });
  }
  for (const s of e.milking) {
    const none = s.recorded === 0;
    rows.push({
      newest: at(s.occurred_on, s.session), sessions: 1,
      item: {
        key: `milking-${s.occurred_on}-${s.session}`, severity: none ? 'danger' : 'warning',
        badge: none ? 'Not entered' : 'Unfinished',
        subject: s.session === 'morning' ? 'Morning milking' : 'Evening milking',
        what: dayOf(s.occurred_on),
        when: none ? plural(s.expected, 'animal') : `${s.expected - s.recorded} of ${plural(s.expected, 'animal')} not answered`,
        action: 'Enter', link: ['/milk/milking'], query: { on: s.occurred_on, session: s.session },
      },
    });
  }

  rows.sort((a, b) => (a.newest < b.newest ? 1 : a.newest > b.newest ? -1 : 0));
  const shown = rows.slice(0, EARLIER_ROWS);
  const rest = e.dispatch_total + e.milking_total - shown.reduce((n, r) => n + r.sessions, 0);
  const items = shown.map((r) => r.item);
  if (rest > 0)
    items.push({
      key: 'earlier-more', severity: 'warning', badge: 'Also waiting',
      subject: plural(rest, 'older session'), what: 'Not entered or unfinished', when: '',
      action: 'Open Check', link: ['/check'],
    });
  return items;
}

/** Pure: the session the header strip lights, as a row. Null once the day is recorded. */
export function currentItem(board: DayBoard, half: 'morning' | 'evening'): AttentionItem | null {
  const s = buildSlots(board, half).find((x) => x.state === 'lit');
  if (!s) return null;
  const feed = s.key === 'feed';
  return {
    key: 'current', severity: 'warning', badge: feed || s.half === half ? 'Now' : 'Next',
    subject: s.label, what: feed ? s.caption : `${s.figure.replace('/', ' of ')} ${s.caption}`, when: '',
    action: 'Enter', link: s.link, query: s.query,
  };
}

const TASK_KIND: Record<string, string> = {
  administration: 'Dose',
  recheck: 'Recheck',
  test: 'Test',
  examination: 'Examination',
};

/** Pure: the ranked attention list. Danger first, then warning; stable within. */
export function attentionItems(
  board: DayBoard,
  health: HealthBoard | null,
  pendingApprovals: number,
  half: 'morning' | 'evening',
  names: ReadonlyMap<string, string | null> = new Map(),
  flaggedEvents: readonly FarmEventRow[] = [],
): { now: AttentionItem[]; open: AttentionItem[] } {
  const now: AttentionItem[] = [];
  const open: AttentionItem[] = [];
  for (const w of health?.withdrawals ?? []) {
    if (w.target !== 'milk') continue;
    const id = String(w.animal_id ?? '');
    const subject = names.get(id) ? `${id} ${names.get(id)}` : id;
    // A milk withdrawal with no known end is still a withdrawal: the milk is not
    // for sale until somebody clarifies it. Unknown is never read as "clear".
    now.push({
      key: `wd-${w.administration_id}-${w.target}`,
      severity: 'danger',
      badge: 'Not for sale',
      subject,
      what: 'Milk withdrawal' + (w.product_name ? ' · ' + w.product_name : ''),
      when: w.until ? 'Until ' + farmMoment(w.until) : 'End unknown · clarify',
      // Her withdrawals lead the Health page once it is filtered to her.
      action: 'Open withdrawal',
      link: ['/animals/health'],
      query: { animal: id },
    });
  }
  now.push(...earlierItems(board));
  for (const s of buildSlots(board, half))
    if (s.state === 'late')
      now.push({
        key: 'late-' + s.key, severity: 'danger', badge: 'Late', subject: s.label,
        what: `${s.figure.replace('/', ' of ')} ${s.caption.replace(/^Late · /, '')}`, when: 'Earlier today', action: 'Enter',
        link: s.link, query: s.query,
      });
  for (const t of health?.tasks ?? []) {
    const subject = t.animal_name ? `${t.animal_id} ${t.animal_name}` : String(t.animal_id ?? '');
    const what = [TASK_KIND[t.kind] ?? t.kind, (t as { instructions?: string }).instructions]
      .filter(Boolean)
      .join(' · ');
    if (t.standing === 'overdue')
      now.push({
        key: 'task-' + t.id, severity: 'danger', badge: 'Overdue', subject, what,
        when: 'Due ' + shortDate(t.due_on), action: 'Open task', link: ['/animals/health'],
        query: { animal: String(t.animal_id ?? ''), task: t.id },
      });
    else if (t.standing === 'due')
      open.push({
        key: 'task-' + t.id, severity: 'warning', badge: 'Due today', subject, what,
        when: 'Today', action: 'Open task', link: ['/animals/health'],
        query: { animal: String(t.animal_id ?? ''), task: t.id },
      });
  }
  // Breeding tasks come with the board; computed on read, closed only by a
  // recorded event.
  for (const t of board.breeding.tasks) {
    const overdue = t.standing === 'overdue';
    (overdue ? now : open).push({
      key: 'breeding-' + t.kind + '-' + t.animal_id,
      severity: overdue ? 'danger' : 'warning',
      badge: overdue ? 'Overdue' : 'Due',
      subject: t.animal_name ? `${t.animal_id} ${t.animal_name}` : t.animal_id,
      what: breedingTaskLabel(t.kind),
      // Uncertainty stays visible: a wide range is kept on an overdue row too.
      when: overdue && t.red_on
        ? ['Since ' + shortDate(t.red_on), ...(t.day_min !== t.day_max ? [dayRange(t)] : [])].join(' · ')
        : dayRange(t),
      action: 'Open in Breeding',
      link: ['/animals/breeding'],
      query: { animal: t.animal_id },
    });
  }
  if (pendingApprovals > 0)
    now.push({
      key: 'approvals', severity: 'warning', badge: 'Awaiting approval',
      subject: 'Assistant',
      what: pendingApprovals === 1 ? 'One proposed change is waiting for you' : `${pendingApprovals} proposed changes are waiting for you`,
      when: 'Nothing is written until you approve', action: 'Review', opensAssistant: true,
    });
  if (board.payroll_previous) {
    const p = board.payroll_previous;
    const [y, m] = p.from_on.split('-').map(Number);
    open.push({
      key: 'payroll-previous', severity: 'warning', badge: 'Unanswered',
      subject: `Payroll · ${MONTHS[m - 1]} ${y}`,
      what: `${p.outstanding} of ${p.permanent} salaried still to enter`,
      when: 'Last month', action: 'Enter', link: ['/labour/payroll'],
      query: { from: p.from_on, to: p.to_on },
    });
  }
  for (const e of flaggedEvents) {
    const item: AttentionItem = {
      key: 'event-' + e.id,
      severity: e.flag_severity === 'urgent' ? 'danger' : 'warning',
      badge: e.flag_severity === 'urgent' ? 'Urgent' : 'Notable',
      subject: (e.zone ?? e.camera_id).replace(/_/g, ' '),
      what: e.flag_reason ?? 'Flagged camera event',
      when: farmMoment(e.occurred_at),
      action: 'Open event',
      link: ['/monitor'],
      // The same window Today read it from, with the event marked.
      query: { window: 'night', event: e.id },
    };
    (e.flag_severity === 'urgent' ? now : open).push(item);
  }
  const rank = (i: AttentionItem) => (i.severity === 'danger' ? 0 : 1);
  now.sort((a, b) => rank(a) - rank(b));
  return { now, open };
}

/**
 * Pure: seven days ending `on`, from two calendar-week reports. `dispatched` is
 * for a farm that writes down what goes out but does not weigh each animal.
 */
export function milkWeek(on: string, reports: AnalyticsReport[], measure: 'produced' | 'dispatched' = 'produced'): MilkDay[] {
  const byDay = new Map<string, { litres: number | null; partial: boolean }>();
  for (const r of reports) {
    // Weeks run Monday to Sunday, so on a Sunday both reports are the same one.
    const seen = new Set(byDay.keys());
    for (const b of r.buckets) {
      if (seen.has(b.on)) continue;
      const prev = byDay.get(b.on);
      const litres = b[measure];
      const open = measure === 'produced'
        ? b.coverage.pending > 0 || b.coverage.missing > 0
        : b.dispatchPending > 0 || b.dispatchMissing > 0;
      const partial = open || (r.scope.inProgress && b.on === r.scope.on);
      byDay.set(b.on, {
        litres: prev?.litres == null ? litres : litres == null ? prev.litres : prev.litres + litres,
        partial: (prev?.partial ?? false) || partial,
      });
    }
  }
  const days: MilkDay[] = [];
  const [y, m, d] = on.split('-').map(Number);
  for (let i = 6; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, m - 1, d - i));
    const key = dt.toISOString().slice(0, 10);
    const v = byDay.get(key);
    days.push({ on: key, label: shortDate(key), litres: v?.litres ?? null, partial: v?.partial ?? false });
  }
  return days;
}

@Component({
  selector: 'app-today-board',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ErrorPanel, FreeMilkDayCard, HelpText, NgTemplateOutlet, PageHeading, RouterLink],
  templateUrl: './today-board.html',
  styleUrl: './today-board.css',
})
export class TodayBoard {
  private readonly api = inject(RegistryApi);
  private readonly approvals = inject(PendingApprovals).count;
  protected readonly assistant = inject(Assistant);

  protected readonly board = signal<DayBoard | null>(null);
  protected readonly health = signal<HealthBoard | null>(null);
  protected readonly herd = signal<HerdRow[] | null>(null);
  protected readonly week = signal<{ days: MilkDay[]; out: boolean } | null>(null);
  protected readonly buyers = signal<DestinationPage | null>(null);
  protected readonly formatMinor = formatMinor;
  protected readonly night = signal<FarmEventsWindow | null>(null);
  protected readonly loadError = signal<string | null>(null);

  /**
   * `?on=` opens the board on another day. There is deliberately NO date
   * control for it: this screen answers "what needs me NOW". The parameter
   * exists so a day can be reproduced from a link.
   */
  private readonly url = urlParams({ on: farmToday() });
  protected readonly on = computed(() => this.url.value().on);

  constructor() {
    inject(DestroyRef).onDestroy(() => ++this.loadSequence);
    effect(() => {
      const on = this.on();
      void this.load(on);
    });
  }

  private loadSequence = 0;
  private async load(on: string): Promise<void> {
    const sequence = ++this.loadSequence;
    this.board.set(null);
    this.loadError.set(null);
    try {
      const board = await this.api.today(on);
      if (sequence !== this.loadSequence) return;
      this.board.set(board);
      this.loadError.set(null);
    } catch (e) {
      if (sequence !== this.loadSequence) return;
      this.loadError.set(e instanceof Error ? e.message : String(e));
      return;
    }
    // The rest is enrichment: each fails on its own without hiding the board.
    // A missing method (a narrow test double) reads the same as a failed call.
    void this.optional(sequence, () => this.api.healthGet<HealthBoard>('health/board?on=' + on), this.health);
    void this.optional(sequence, () => this.api.herd(), this.herd);
    void this.optional(
      sequence,
      async () => {
        const [y, m, d] = on.split('-').map(Number);
        const weekAgo = new Date(Date.UTC(y, m - 1, d - 6)).toISOString().slice(0, 10);
        const reports = await Promise.all([
          this.api.analytics({ view: 'week', on: weekAgo }),
          this.api.analytics({ view: 'week', on }),
        ]);
        // Production where it is weighed; otherwise the milk that went out.
        const made = milkWeek(on, reports);
        const out = !made.some((d) => d.litres !== null);
        return { days: out ? milkWeek(on, reports, 'dispatched') : made, out };
      },
      this.week,
    );
    // What is owed is what is owed NOW, so a board opened on another day leaves it out.
    this.buyers.set(null);
    if (on === farmToday())
      void this.optional(
        sequence,
        () => this.api.list<DestinationListRow>('destinations', {
          page: '1', pageSize: '25', search: '', sort: 'balance', direction: 'desc',
        }) as Promise<DestinationPage>,
        this.buyers,
      );
    void this.optional(sequence, () => {
      const w = windowFor('night');
      return this.api.farmEvents(w.from, w.to);
    }, this.night);
  }

  private async optional<T>(sequence: number, read: () => Promise<T>, into: { set(v: T | null): void }) {
    into.set(null);
    try {
      const v = await read();
      if (sequence === this.loadSequence) into.set(v);
    } catch {
      if (sequence === this.loadSequence) into.set(null);
    }
  }

  protected readonly attention = computed(() => {
    const b = this.board();
    if (!b) return { now: [], open: [] };
    const names = new Map((this.herd() ?? []).map((r) => [r.id, r.name] as const));
    const flagged = (this.night()?.events ?? []).filter((e) => e.flagged);
    return attentionItems(b, this.health(), this.approvals(), likelySession(), names, flagged);
  });

  /** Last night's camera events, flagged first. Absent when the monitor is not connected. */
  protected readonly overnight = computed(() => {
    const n = this.night();
    if (!n?.events.length) return null;
    const flagged = n.events
      .filter((e) => e.flagged)
      .sort((a, b) => (a.flag_severity === 'urgent' ? 0 : 1) - (b.flag_severity === 'urgent' ? 0 : 1))
      .map((e) => ({ ...e, reason: `${farmMoment(e.occurred_at).split(', ')[1]} · ${e.flag_reason ?? ''}` }));
    return { total: n.events.length, flagged };
  });

  private readonly noAnimals = computed(() => this.herd()?.length === 0);

  /**
   * Nothing at all is recorded yet: the set-up steps stand in for the list. A
   * farm that already sells milk or pays people only gets the herd as one row.
   */
  protected readonly untouched = computed(() => {
    const b = this.board();
    return (
      !!b && this.noAnimals() && b.payroll.permanent === 0 && b.payroll_previous === null &&
      b.dispatch.every((s) => s.expected === 0) && b.earlier.dispatch_total === 0 &&
      !this.buyers()?.items.length
    );
  });

  /** Everything on the list, in the order it is worth doing. */
  protected readonly work = computed<AttentionItem[]>(() => {
    const b = this.board();
    if (!b) return [];
    const { now, open } = this.attention();
    const lit = currentItem(b, likelySession());
    // "Now" is only true of today; another day's open session is just missing.
    const current = lit && b.on !== farmToday() ? { ...lit, badge: 'Not recorded' } : lit;
    const quiet: AttentionItem[] = [];
    // The current month, stated and never flagged.
    if (b.payroll.permanent > 0)
      quiet.push({
        key: 'payroll-current', severity: 'none', badge: 'This month', subject: `Payroll · ${this.monthName(b.payroll.from_on)}`,
        what: b.payroll.outstanding === 0 ? 'Recorded' : `${b.payroll.outstanding} of ${b.payroll.permanent} still to enter`,
        when: 'recorded wages are not payments', action: 'Open', link: ['/labour/payroll'],
        query: { from: b.payroll.from_on, to: b.payroll.to_on },
      });
    if (this.noAnimals())
      quiet.push({
        key: 'herd-setup', severity: 'none', badge: 'When ready', subject: 'Enter the herd',
        what: 'First step: add the animals you bought', when: '', action: 'Start', link: ['/animals/new'],
      });
    return [...now, ...(current ? [current] : []), ...open, ...quiet];
  });

  /** The buyers who owe something, most first, and how many the table leaves out. */
  protected readonly owing = computed(() => {
    const p = this.buyers();
    if (!p?.owed?.buyers) return null;
    const rows = p.items.filter((d) => (d.balance_minor ?? 0) > 0).slice(0, 8);
    return { ...p.owed, rows, more: p.owed.buyers - rows.length };
  });

  /** The card answers for itself; reloading the board would blank the page. */
  protected setFreeMilk(day: FreeMilkDay): void {
    this.board.update((b) => b && { ...b, free_milk: day });
  }

  protected paid(on: string | null | undefined): string {
    if (!on) return 'never';
    return on.slice(0, 4) === farmToday().slice(0, 4) ? shortDate(on) : `${shortDate(on)} ${on.slice(0, 4)}`;
  }

  /**
   * True only when there is genuinely nothing to do. Includes last month's
   * payroll: "nothing outstanding" while it is unpaid would be the one wrong
   * thing this screen could say, because it is the line somebody would trust.
   */
  protected readonly allClear = computed(() => {
    const b = this.board();
    if (!b) return false;
    const a = this.attention();
    return (
      a.now.length === 0 &&
      a.open.length === 0 &&
      b.milking.every((s) => s.complete) &&
      b.dispatch.every((s) => s.complete) &&
      b.payroll_previous === null &&
      (!b.feed || b.feed.state === 'complete') &&
      (!b.health || (b.health.overdue === 0 && b.health.due === 0 && b.health.withdrawals.length === 0)) &&
      b.breeding.tasks.length === 0
    );
  });

  protected readonly herdCounts = computed(() => {
    const rows = this.herd();
    if (!rows?.length) return null;
    const count = new Map<string, number>();
    let present = 0;
    for (const r of rows) {
      const s = lifeStage(r.status, r.sex);
      const label = !s ? 'unknown' : s.qualifier ? `${s.term} · ${s.qualifier}` : s.term;
      count.set(label, (count.get(label) ?? 0) + 1);
      if (r.status !== 'departed') present++;
    }
    const order = ['majj · in milk', 'majj · dry', 'choti', 'katti'];
    const parts = [...count.entries()]
      .filter(([k]) => k !== 'departed')
      .sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
    return { present, parts, departed: count.get('departed') ?? 0 };
  });

  /** The 7-day graph: bar heights, and which day was lowest among complete days. */
  protected readonly graph = computed(() => {
    const week = this.week();
    if (!week || !week.days.some((d) => d.litres !== null)) return null;
    const { days, out } = week;
    const max = Math.max(1, ...days.map((d) => d.litres ?? 0));
    const complete = days.filter((d) => d.litres !== null && !d.partial);
    const least = complete.length < 2 ? null
      : complete.reduce((a, b) => ((b.litres as number) < (a.litres as number) ? b : a));
    // Equal days have no lowest one: naming the first would invent a bad day.
    const lowest = least && complete.some((d) => (d.litres as number) > (least.litres as number)) ? least : null;
    const today = days[days.length - 1];
    return {
      days: days.map((d) => ({ ...d, pct: d.litres === null ? 0 : Math.max(4, (d.litres / max) * 100) })),
      lowest,
      today,
      out,
    };
  });

  protected litres(n: number | null): string {
    return n === null ? '—' : `${Math.round(n * 10) / 10} L`;
  }

  /** Farm-local, formatted without Intl -- see money.ts on host ICU data. */
  protected prettyDate(): string {
    const on = this.board()?.on ?? farmToday();
    const [y, m, d] = on.split('-').map(Number);
    return `${weekday(on)} ${d} ${MONTHS[m - 1]} ${y}`;
  }

  protected monthName(from: string): string {
    const [y, m] = from.split('-').map(Number);
    return `${MONTHS[m - 1]} ${y}`;
  }
}
