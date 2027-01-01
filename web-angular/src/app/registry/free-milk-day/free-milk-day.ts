// The next day nobody is charged for milk, and the one question that fixes it.
//
// It falls ten days after the evening the new moon is announced. The server
// estimates that evening and offers the ones it can have been; a tap here says
// which it was. Nothing on this card records or changes milk: that is done on the
// milk sheet, which it opens on the day.

import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Button } from '../../ui/button';
import { ErrorPanel } from '../../ui/surface';
import { RegistryApi } from '../api';
import { FormState } from '../form-state';
import { Session } from '../session';
import { SessionRequired } from '../session-required/session-required';
import { likelySession } from '../today';
import type { FreeMilkDay } from '../types';
import { WriteLock } from '../write-lock';

const LONG = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** "Tue 19 January". */
function longDay(on: string): string {
  return LONG.format(new Date(`${on}T00:00:00Z`)).replace(',', '');
}

@Component({
  selector: 'app-free-milk-day',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, ErrorPanel, RouterLink, SessionRequired, WriteLock],
  templateUrl: './free-milk-day.html',
  styleUrl: './free-milk-day.css',
})
export class FreeMilkDayCard {
  private readonly api = inject(RegistryApi);
  protected readonly session = inject(Session);

  readonly day = input.required<FreeMilkDay>();
  /** The day the board is open on. */
  readonly today = input.required<string>();
  readonly changed = output<FreeMilkDay>();

  protected readonly state = new FormState<{ free_milk: FreeMilkDay }>();
  /** Choosing another evening. Closed again whenever the day changes. */
  protected readonly changing = linkedSignal({ source: this.day, computation: () => false });
  protected readonly longDay = longDay;

  protected readonly isToday = computed(() => this.day().on === this.today());
  protected readonly when = computed(() => {
    const d = this.day();
    if (this.isToday()) return d.confirmed ? 'today' : 'today, if the estimate is right';
    return (d.confirmed ? '' : 'expected about ') + longDay(d.on);
  });
  /** The evenings that have come: one still ahead cannot have been announced. */
  protected readonly evenings = computed(() => this.day().evenings.filter((e) => e <= this.today()));
  /** "Fri 8 or Sat 9 January", naming the month once when it is the same. */
  protected readonly between = computed(() => {
    const all = this.day().evenings;
    const oneMonth = all.every((e) => e.slice(0, 7) === all[0].slice(0, 7));
    const names = all.map((e, i) =>
      oneMonth && i < all.length - 1 ? longDay(e).split(' ').slice(0, 2).join(' ') : longDay(e),
    );
    return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
  });
  protected readonly asking = computed(() => this.evenings().length > 0 && (this.changing() || !this.day().confirmed));
  protected readonly sheetQuery = computed(() => ({ on: this.today(), session: likelySession() }));

  protected choose(evening: string): Promise<void> {
    return this.send((body, key) => this.api.saveMoon(body, key), evening);
  }

  protected clear(): Promise<void> {
    return this.send((body, key) => this.api.clearMoon(body, key), this.day().announced_on!);
  }

  /** After a lost reply: the same request again, never a different evening. */
  protected retry(): Promise<void> {
    return this.choose('');
  }

  private async send(
    call: (body: Record<string, unknown>, key: string) => Promise<{ free_milk: FreeMilkDay }>,
    announced_on: string,
  ): Promise<void> {
    const r = await this.state.runRequest(() => ({ announced_on, ...this.session.provenance() }), call);
    if (r) this.changed.emit(r.free_milk);
  }
}
