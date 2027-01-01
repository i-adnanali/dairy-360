import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Cell } from '../../ui/cell';
import { SectionHeading } from '../../ui/heading';
import { ScrollRegion } from '../../ui/scroll-region';
import { HelpText, TextLink } from '../../ui/text';
import { feedDay } from '../feed-format';
import { type FeedOverview as Overview } from '../feed-model';
import { CALENDAR_MONTHS, type DayState, dayExceptions, feedCalendar, feedRows, feedTotal, feedingSummary, totalGaps } from '../feed-rows';

/** Dates named per exception before the Days list is the better place to read them. */
const NAMED_DAYS = 10;

/** The Feed overview: how the days went, then one row for each feed. */
@Component({
  selector: 'app-feed-overview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Cell, SectionHeading, ScrollRegion, HelpText, TextLink],
  templateUrl: './feed-overview.html',
  styleUrl: './feed-overview.css',
})
export class FeedOverview {
  readonly overview = input.required<Overview>();
  readonly today = input.required<string>();
  readonly itemName = input.required<(id: string) => string>();

  protected readonly day = feedDay;
  protected readonly namedDays = NAMED_DAYS;
  protected readonly summary = computed(() => feedingSummary(this.overview(), this.today()));
  protected readonly months = computed(() => feedCalendar(this.overview(), this.today()));
  protected readonly exceptions = computed(() => dayExceptions(this.overview()));
  protected readonly rows = computed(() => feedRows(this.overview(), this.itemName()));
  protected readonly total = computed(() => feedTotal(this.overview()));
  protected readonly gaps = computed(() => totalGaps(this.overview()));
  /** The Days list, opened on the same dates. */
  protected readonly range = computed(() => ({ from: this.overview().from, to: this.overview().to }));
  protected readonly shortened = computed(() => {
    const first = this.months()[0];
    return this.months().length === CALENDAR_MONTHS && !!first && first.key > this.overview().from.slice(0, 7);
  });
  /** Only the marks that are on the calendar are explained. */
  protected readonly legend = computed(() => {
    const on = new Set(this.months().flatMap((m) => m.days.map((d) => d.state)));
    const words: [DayState, string][] = [['short', 'Not enough fodder'], ['partial', 'Partly recorded'], ['missing', 'Not recorded']];
    const marks = words.filter(([state]) => on.has(state));
    return marks.length && on.has('recorded') ? [['recorded', 'Recorded'] as [DayState, string], ...marks] : marks;
  });
}
