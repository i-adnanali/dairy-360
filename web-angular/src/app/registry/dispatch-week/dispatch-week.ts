// The week sheet: seven days of dispatch on one page, typed straight into the grid.
//
// This is the Dispatch page. The one-session sheet is a link away, for reasons,
// who handed the milk over, and the milk balance. What this page is for:
//   - a gap can be SEEN: a regular buyer with no answer is an amber cell;
//   - a session can be saved with someone still to come, because one buyer's
//     litres often arrive days after everyone else's (the session sheet refuses);
//   - a correction is made where the figure stands.
//
// Only cells that differ from what is saved are kept (`edits`) and sent, so a
// save can never touch a figure nobody typed over.

import {
  ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject,
  Injector, signal, untracked, viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';

import { focusAfterWrite, WriteLog } from '../after-write';
import { RegistryApi } from '../api';
import { feedDay, feedWeekday } from '../feed-format';
import { FormState } from '../form-state';
import { milkHolds } from '../milk-holds';
import type { MilkHold } from '../milk-holds';
import { amountMinor, formatMinor, formatRate } from '../money';
import { Session } from '../session';
import { SessionRequired } from '../session-required/session-required';
import { farmToday, likelySession, shiftDay } from '../today';
import type { DispatchWeek, SaveDispatchWeekResult, WeekCell, WeekRow, WeekSession } from '../types';
import { urlParams } from '../url-state';
import { WriteLock } from '../write-lock';
import { writerDraft } from '../writer-draft';
import { Button } from '../../ui/button';
import { PageHeading } from '../../ui/heading';
import { ScrollRegion } from '../../ui/scroll-region';
import { Card, ErrorPanel } from '../../ui/surface';
import { HelpText, TextLink } from '../../ui/text';
import { need, NOTHING, readFigure, realDay, savedText, tidy, unusual, weekEnd } from './week-figures';

const PATH = '/milk/dispatch';

interface Change {
  key: string;
  row: WeekRow;
  cell: WeekCell;
  /** Null when what was typed is not an answer. */
  figure: ReturnType<typeof readFigure>;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** Sums of decimals drift: 0.1 + 0.2. Litres carry two places at most. */
const round = (n: number) => Math.round(n * 100) / 100;

@Component({
  selector: 'app-dispatch-week',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Card, ErrorPanel, HelpText, PageHeading, RouterLink, ScrollRegion, SessionRequired, TextLink, WriteLock],
  templateUrl: './dispatch-week.html',
  styleUrl: './dispatch-week.css',
})
export class DispatchWeekScreen {
  private readonly api = inject(RegistryApi);
  private readonly writeLog = inject(WriteLog);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly region = viewChild<ElementRef<HTMLElement>>('region');
  protected readonly recording = inject(Session);

  protected readonly today = farmToday();
  private readonly now = { on: this.today, session: likelySession() };
  private readonly url = urlParams({ on: '', session: '' });
  /** The last day shown. */
  protected readonly to = computed(() => weekEnd(this.url.value().on, this.today));
  /** The session a link asked for ("Evening dispatch 0/4"), or null for the week as a whole. */
  private readonly asked = computed((): WeekSession | null => {
    const { on, session } = this.url.value();
    if (session !== 'morning' && session !== 'evening') return null;
    return { occurred_on: realDay(on, this.today) ? on : this.today, session };
  });
  /** The session the caret was last in, so the one-session sheet opens on it. */
  private readonly at = signal<WeekSession | null>(null);
  protected readonly oneSession = computed(() => {
    const s = this.at() ?? this.asked();
    if (s) return { on: s.occurred_on, session: s.session };
    return this.to() === this.today ? {} : { on: this.to() };
  });

  protected readonly week = signal<DispatchWeek | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly holds = signal<MilkHold[]>([]);
  /** What was last done, until the next figure is typed. */
  protected readonly done = signal('');
  protected readonly state = new FormState<SaveDispatchWeekResult>();
  /** Typed text by cell, only where it differs from what is saved. */
  protected readonly edits = signal<Record<string, string>>({});
  private readonly writer = writerDraft({
    name: 'Dispatch week',
    description: () => 'Dispatch, ' + this.weekName(),
    fields: { edits: this.edits },
    states: [this.state],
    // Another session of the same week is the same page: nothing typed is lost.
    replaces: (url) => {
      const next = new URL(url, 'http://local');
      return next.pathname !== PATH || weekEnd(next.searchParams.get('on') ?? '', this.today) !== this.to();
    },
  });

  protected readonly days = computed(() =>
    [...new Set(this.week()?.sessions.map((s) => s.occurred_on))].map((on) => ({
      on, weekday: feedWeekday(on), date: feedDay(on, this.today), today: on === this.today,
    })),
  );
  protected readonly weekName = computed(() => {
    const [from, to] = [shiftDay(this.to(), -6), this.to()];
    // "18 to 24 Dec", and "28 Nov to 4 Dec" across a month.
    const first = from.slice(0, 7) === to.slice(0, 7) ? String(Number(from.slice(8))) : feedDay(from, to);
    return `${first} to ${feedDay(to, this.today)}`;
  });

  constructor() {
    effect(() => {
      const to = this.to();
      untracked(() => {
        this.week.set(null);
        this.loadError.set(null);
        this.done.set('');
        this.at.set(null);
        this.edits.set({});
        this.writer.accept();
        void this.load(to).then(() => this.showNewest());
      });
    });
    // Once per link followed, not again when the week is read back after a save.
    let landed: WeekSession | null = null;
    effect(() => {
      const asked = this.asked();
      if (!this.week() || asked === landed) return;
      landed = asked;
      // After the shell, which moves focus to the page heading on every link followed.
      if (asked) afterNextRender(() => setTimeout(() => this.land(asked)), { injector: this.injector });
    });
    // What is sold today is what a hold has to stop.
    milkHolds(this.api, this.now.on, this.now.session).then(
      (h) => this.holds.set(h),
      () => { /* a courtesy: the sheet does not depend on the roster */ },
    );
  }

  private generation = 0;
  private async load(to: string): Promise<void> {
    const generation = ++this.generation;
    try {
      const week = await this.api.dispatchWeek(to);
      if (generation !== this.generation) return;
      this.week.set(week);
      this.loadError.set(null);
    } catch (e) {
      if (generation === this.generation) this.loadError.set(e instanceof Error ? e.message : String(e));
    }
  }
  /** On a narrow screen the week is wider than the page; the newest day is the one wanted. */
  private showNewest(): void {
    afterNextRender(() => {
      const el = this.region()?.nativeElement;
      if (el) el.scrollLeft = el.scrollWidth;
    }, { injector: this.injector });
  }

  /** To the first cell of that session still open, else to its first buyer. */
  private land(asked: WeekSession): void {
    const week = this.week();
    const i = week?.sessions.findIndex((s) => s.occurred_on === asked.occurred_on && s.session === asked.session) ?? -1;
    if (i < 0) return;
    const rows = week!.rows.filter((r) => r.cells[i].active);
    const row =
      rows.find((r) => this.cellState(r, r.cells[i]) === 'need') ??
      rows.find((r) => r.cells[i].status !== null || r.cells[i].expected) ??
      rows[0];
    if (row) this.goTo(this.key(row, row.cells[i]));
  }
  private goTo(key: string): void {
    const input = this.input(key);
    input?.focus();
    input?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }

  protected step(weeks: -1 | 1): void {
    const on = shiftDay(this.to(), weeks * 7);
    void this.url.set({ on: on >= this.today ? '' : on, session: '' });
  }

  // --- one cell --------------------------------------------------------------

  protected key(row: WeekRow, c: WeekSession): string {
    return `${row.destination_id} ${c.occurred_on} ${c.session}`;
  }
  protected text(row: WeekRow, c: WeekCell): string {
    return this.edits()[this.key(row, c)] ?? savedText(c);
  }
  protected cellState(row: WeekRow, c: WeekCell): 'changed' | 'need' | 'saved' | 'open' {
    if (this.key(row, c) in this.edits()) return 'changed';
    if (c.status !== null) return 'saved';
    return need(c, this.now) ? 'need' : 'open';
  }
  protected invalid(row: WeekRow, c: WeekCell): boolean {
    return readFigure(this.text(row, c)) === null;
  }
  protected cellTitle(row: WeekRow, c: WeekCell): string {
    if (this.key(row, c) in this.edits() && c.status !== null)
      return c.status === 'none' ? 'was nothing taken' : `was ${c.litres} L`;
    if (c.status === 'none') return 'nothing taken' + (c.reason ? ': ' + c.reason : '');
    const usual = row.usual[c.session];
    return usual === null ? '' : `usually ${usual} L`;
  }
  protected cellLabel(row: WeekRow, c: WeekCell): string {
    const day = `${feedWeekday(c.occurred_on)} ${feedDay(c.occurred_on, this.today)}`;
    const state = { changed: ', changed, not saved', need: ', not answered', saved: '', open: '' };
    return `${row.name}, ${day} ${c.session}, litres${state[this.cellState(row, c)]}`;
  }

  protected entered(c: WeekCell, input: HTMLInputElement): void {
    this.at.set({ occurred_on: c.occurred_on, session: c.session });
    input.select();
  }

  protected typed(row: WeekRow, c: WeekCell, input: HTMLInputElement): void {
    const text = tidy(input.value);
    // Only a real rewrite is put back in the box, so the caret stays put.
    if (text !== input.value.trim()) input.value = text;
    const key = this.key(row, c);
    this.edits.update((all) => {
      const { [key]: _was, ...rest } = all;
      return text === savedText(c) ? rest : { ...rest, [key]: text };
    });
    this.done.set('');
  }

  /**
   * Enter goes down the session as it is written on paper, past people who only
   * come sometimes, and ends at Save. The arrows reach every cell.
   */
  protected moveFrom(e: KeyboardEvent, row: WeekRow, c: WeekCell): void {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) return; // the form's own handler
    const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' || e.key === 'Enter' ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = this.week()!.sessions.findIndex((s) => s.occurred_on === c.occurred_on && s.session === c.session);
    const rows = this.week()!.rows;
    for (let i = rows.indexOf(row) + step; i >= 0 && i < rows.length; i += step) {
      const next = rows[i].cells[at];
      if (!next.active || (e.key === 'Enter' && !next.expected && next.status === null)) continue;
      this.input(this.key(rows[i], next))?.focus();
      return;
    }
    if (e.key === 'Enter')
      this.host.querySelector<HTMLElement>('[data-role="submit"], [data-role="start-recording"]')?.focus();
  }
  protected onKey(e: KeyboardEvent): void {
    if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    this.host.querySelector('form')?.requestSubmit();
  }
  private input(key: string): HTMLInputElement | null {
    return Array.from(this.host.querySelectorAll<HTMLInputElement>('[data-cell]')).find((i) => i.dataset['cell'] === key) ?? null;
  }

  // --- totals ----------------------------------------------------------------

  /** Litres in a cell as it stands on screen. Something unreadable counts as nothing yet. */
  private litres(row: WeekRow, c: WeekCell): number {
    return readFigure(this.text(row, c))?.litres ?? 0;
  }
  protected weekLitres(row: WeekRow): number {
    return round(row.cells.reduce((sum, c) => sum + this.litres(row, c), 0));
  }
  protected readonly out = computed(() => {
    const week = this.week();
    return (week?.sessions ?? []).map((_, i) => round(week!.rows.reduce((sum, r) => sum + this.litres(r, r.cells[i]), 0)));
  });
  protected readonly outTotal = computed(() => round(this.out().reduce((a, b) => a + b, 0)));

  /** What they owe now, with what is typed here already counted. */
  protected owes(row: WeekRow): string {
    const cost = (c: WeekCell, litres: number) => amountMinor(litres, c.price_minor ?? 0, c.price_unit_litres ?? 0);
    const unsaved = row.cells.reduce((sum, c) => sum + cost(c, this.litres(row, c)) - cost(c, c.litres ?? 0), 0);
    return formatMinor((row.balance_minor ?? 0) + unsaved);
  }
  protected rate(row: WeekRow): string {
    if (!row.billable) return 'not billed';
    const c = row.cells.filter((x) => x.active).at(-1);
    return c?.price_minor && c.price_unit_litres
      ? formatRate(c.price_minor, c.price_unit_litres).replace('.00', '')
      : 'no price yet';
  }

  // --- the bar at the bottom ---------------------------------------------------

  /** Changed cells, oldest session first. */
  private readonly changes = computed((): Change[] => {
    const week = this.week();
    const edits = this.edits();
    return (week?.sessions ?? []).flatMap((_, i) =>
      week!.rows.flatMap((row) => {
        const cell = row.cells[i];
        const key = this.key(row, cell);
        return key in edits ? [{ key, row, cell, figure: readFigure(edits[key]) }] : [];
      }),
    );
  });
  protected readonly changed = computed(() => this.changes().length > 0);
  private readonly firstInvalid = computed(() => this.changes().find((c) => c.figure === null) ?? null);
  protected readonly canSave = computed(() => this.changed() && !this.firstInvalid());

  private sessionLabel(s: WeekSession): string {
    return `${feedWeekday(s.occurred_on)} ${Number(s.occurred_on.slice(8))} ${s.session}`;
  }
  private counts(changes: Change[]): string {
    const added = changes.filter((c) => c.cell.status === null).length;
    const cleared = changes.filter((c) => c.figure?.status === null).length;
    const corrected = changes.length - added - cleared;
    return [[added, 'new'], [corrected, 'corrected'], [cleared, 'cleared']]
      .filter(([n]) => n).map(([n, word]) => `${n} ${word}`).join(', ');
  }

  protected readonly gaps = computed(() => {
    const week = this.week();
    return (week?.sessions ?? []).flatMap((_, i) =>
      week!.rows.filter((r) => this.cellState(r, r.cells[i]) === 'need').map((r) => ({ key: this.key(r, r.cells[i]), cell: r.cells[i] })),
    );
  });

  protected readonly status = computed((): string => {
    const wrong = this.firstInvalid();
    if (wrong) return `${wrong.row.name}, ${this.sessionLabel(wrong.cell)}: type litres, or n for nothing taken.`;
    const changes = this.changes();
    if (changes.length) {
      const sessions = [...new Set(changes.map((c) => this.sessionLabel(c.cell)))];
      const named = sessions.slice(0, 2).map((s) => `${s}: ${this.counts(changes.filter((c) => this.sessionLabel(c.cell) === s))}`);
      const more = sessions.length - named.length;
      return `Not saved yet. ${named.join('; ')}${more ? `; and ${plural(more, 'more session')}` : ''}.`;
    }
    const gaps = this.gaps();
    const left = gaps.length
      ? `${plural(gaps.length, 'figure')} still to come, the first for ${this.sessionLabel(gaps[0].cell)}.`
      : 'Every regular buyer is answered for this week.';
    return (this.done() + ' ' + left).trim();
  });
  /** Questioned, never blocked: a wedding order is real. */
  protected readonly unusual = computed((): string | null => {
    const odd = this.changes().filter((c) => unusual(c.figure?.litres ?? null, c.row.usual[c.cell.session]));
    if (!odd.length) return null;
    const [c] = odd;
    const more = odd.length > 1 ? ` And ${odd.length - 1} more.` : '';
    return `Check ${c.row.name}, ${this.sessionLabel(c.cell)}: ${c.figure!.litres} L, usually ${c.row.usual[c.cell.session]} L.${more}`;
  });

  protected goToFirstGap(): void {
    this.goTo(this.gaps()[0]?.key ?? '');
  }
  protected putBack(): void {
    this.edits.set({});
    this.state.reset();
    this.done.set('Put back. Nothing was saved.');
  }

  protected async onSubmit(e: Event): Promise<void> {
    e.preventDefault();
    const wrong = this.firstInvalid();
    if (wrong) return this.input(wrong.key)?.focus();
    const changes = this.changes();
    if (!changes.length || this.state.submitting()) return;
    const from = document.activeElement as HTMLElement | null;

    const bySession = new Map<string, WeekSession & { entries: object[]; removed?: string[] }>();
    for (const { row, cell, figure } of changes) {
      const id = `${cell.occurred_on} ${cell.session}`;
      const s = bySession.get(id) ?? { occurred_on: cell.occurred_on, session: cell.session, entries: [] };
      bySession.set(id, s);
      if (figure!.status === null) (s.removed ??= []).push(row.destination_id);
      else if (figure!.status === 'none') s.entries.push({ destination_id: row.destination_id, status: 'none', reason: null });
      else s.entries.push({ destination_id: row.destination_id, status: 'taken', litres: figure!.litres });
    }
    const said = `Saved ${plural(changes.length, 'figure')}: ${this.counts(changes)}.`;
    const result = await this.state.runRequest(
      () => ({ sessions: [...bySession.values()], ...this.recording.provenance() }),
      (request, key) => this.api.saveDispatchWeek(request, key),
    );
    if (!result) return;
    await this.load(this.to());
    // Saved, but not read back: old figures under a "Saved" would be a lie.
    if (this.loadError()) {
      this.week.set(null);
      this.loadError.update((e) => `${said} The week could not be read again: ${e}`);
    }
    this.edits.set({});
    this.writer.accept();
    this.done.set(said);
    this.writeLog.announce(said);
    // Locking the sheet while it saved took the caret out of the cell.
    if (from && this.host.contains(from)) focusAfterWrite(from);
  }

  protected readonly nothing = NOTHING;
}
