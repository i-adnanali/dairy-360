// Correct an animal's own details: name, tag, post, sex, arrival and birth.
//
// Opens on what is recorded and sends only what was changed, so a field nobody
// touched can never be rewritten. The server keeps the old value in a note.

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  OnInit,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { RegistryApi } from '../api';
import { FormState } from '../form-state';
import { Session } from '../session';
import { SessionRequired } from '../session-required/session-required';
import { WriteLock } from '../write-lock';
import { WriteLog } from '../after-write';
import { writerDraft } from '../writer-draft';
import { ChipGroup } from '../chip-group/chip-group';
import { PrecisionDateControl, dateBlocker } from '../precision-date/precision-date';
import type { DateEntry } from '../precision-date/precision-date';
import type { PrecisionDate } from '../date-parse';
import type { AnimalDetail, DatePrecision, TimelineEvent } from '../types';
import { Card, ErrorPanel, ErrorText } from '../../ui/surface';
import { FieldLabel, HelpText, SectionLabel, TextLink } from '../../ui/text';
import { TextInput } from '../../ui/input';
import { Button } from '../../ui/button';

const FIELDS = [
  'name', 'tag_no', 'post_no', 'sex', 'origin_on', 'origin_precision', 'birth_on', 'birth_precision',
] as const;

@Component({
  selector: 'app-details-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Button, Card, ChipGroup, ErrorPanel, ErrorText, FieldLabel, HelpText, PrecisionDateControl,
    RouterLink, SectionLabel, SessionRequired, TextInput, TextLink, WriteLock,
  ],
  templateUrl: './details-form.html',
  styleUrl: './details-form.css',
})
export class DetailsForm implements OnInit {
  /** Read once, on init. The parent remounts the form when the record changes. */
  readonly detail = input.required<AnimalDetail>();
  readonly saved = input<((d: AnimalDetail) => void) | null>(null);

  private readonly api = inject(RegistryApi);
  private readonly writeLog = inject(WriteLog);
  protected readonly session = inject(Session);
  protected readonly state = new FormState<{ note_event_id: string; animal: AnimalDetail }>();
  protected readonly fields = FIELDS;
  protected readonly sexChips = [
    { value: 'female', label: 'female' },
    { value: 'male', label: 'male' },
  ];

  protected readonly name = signal('');
  protected readonly tagNo = signal('');
  protected readonly postNo = signal('');
  protected readonly sex = signal<'female' | 'male'>('female');
  protected readonly originDate = signal<DateEntry>({ status: 'empty' });
  protected readonly birthDate = signal<DateEntry>({ status: 'empty' });
  protected readonly reason = signal('');

  private readonly origin = computed<TimelineEvent | null>(
    () =>
      this.detail().events.find((e) => e.effective && (e.type === 'birth' || e.type === 'acquired')) ??
      null,
  );
  protected readonly bornHere = computed(() => this.origin()?.type === 'birth');
  /** The mother, when the birth came from her calving: that is where its date is corrected. */
  protected readonly mother = computed(() => {
    const p = this.origin()?.payload;
    return p?.['calving_event_id'] ? String(p['dam_id']) : null;
  });
  protected readonly originWas = computed(() => {
    const e = this.origin();
    return e ? recorded(e.occurred_on, e.date_precision) : null;
  });
  protected readonly birthWas = computed(() => {
    const p = this.origin()?.payload;
    return p?.['estimated_birth_on']
      ? recorded(p['estimated_birth_on'] as string, p['estimated_birth_precision'] as DatePrecision)
      : null;
  });

  /** Only what differs from the record. An unfinished date is not a change yet. */
  private readonly changes = computed<Record<string, unknown>>(() => {
    const a = this.detail().animal;
    const out: Record<string, unknown> = {};
    const text = (key: string, now: string, was: string | null) => {
      if (blank(now) !== was) out[key] = blank(now);
    };
    text('name', this.name(), a.name);
    text('tag_no', this.tagNo(), a.tag_no);
    text('post_no', this.postNo(), a.post_no);
    if (this.sex() !== a.sex) out['sex'] = this.sex();
    const date = (key: string, now: DateEntry, was: PrecisionDate | null) => {
      if (now.status === 'empty' && was) out[`${key}_on`] = null;
      if (now.status !== 'complete') return;
      const v = now.value;
      if (v.occurred_on === was?.occurred_on && v.date_precision === was.date_precision) return;
      out[`${key}_on`] = v.occurred_on;
      out[`${key}_precision`] = v.date_precision;
    };
    if (this.mother() === null) date('origin', this.originDate(), this.originWas());
    if (!this.bornHere()) date('birth', this.birthDate(), this.birthWas());
    return out;
  });

  protected readonly blockedReason = computed(() => {
    const origin =
      this.mother() === null
        ? dateBlocker(this.originDate(), {
            label: this.bornHere() ? 'birth date' : 'arrival date',
            required: true,
          })
        : null;
    const birth = this.bornHere()
      ? null
      : dateBlocker(this.birthDate(), { label: 'birth date', required: false });
    return (
      origin ?? birth ?? (Object.keys(this.changes()).length === 0 ? 'Nothing is changed yet.' : null)
    );
  });
  protected readonly canSubmit = computed(
    () => this.blockedReason() === null && !this.state.submitting(),
  );

  protected readonly resetKey = signal(0);
  private readonly ready = signal(false);
  private readonly writer = writerDraft({
    name: 'Animal details',
    // The changes, not the raw fields: opening on the record is not an edit.
    // The draft is registered before the inputs are bound, hence `ready`.
    snapshot: () => ({
      changes: this.ready() ? this.changes() : {},
      reason: this.reason(),
      unfinished: [this.originDate(), this.birthDate()].some((d) => d.status === 'incomplete'),
    }),
    restore: () => this.open(),
    states: [this.state],
  });

  ngOnInit(): void {
    this.open();
    this.ready.set(true);
    this.writer.accept();
  }

  /** Put every field on what is recorded. */
  private open(): void {
    const a = this.detail().animal;
    this.name.set(a.name ?? '');
    this.tagNo.set(a.tag_no ?? '');
    this.postNo.set(a.post_no ?? '');
    this.sex.set(a.sex as 'female' | 'male');
    this.reason.set('');
    this.originDate.set(entry(this.originWas()));
    this.birthDate.set(entry(this.birthWas()));
    this.resetKey.update((n) => n + 1);
  }

  protected onSubmit(e: Event): void {
    e.preventDefault();
    void this.submit();
  }

  protected async submit(): Promise<void> {
    if (!this.canSubmit()) return;
    const id = this.detail().animal.id;
    const r = await this.state.runRequest(
      () => ({ ...this.changes(), reason: blank(this.reason()), ...this.session.provenance() }),
      (request, key) => this.api.correctAnimal(id, request, key),
    );
    if (!r) return;
    this.writer.accept();
    this.saved()?.(r.animal);
    this.writeLog.announce(`Corrected the details of ${id}.`);
  }
}

const blank = (v: string): string | null => (v.trim().length === 0 ? null : v.trim());
/** The day only: these two dates have no time of day to correct here. */
const recorded = (on: string, precision: DatePrecision): PrecisionDate => ({
  occurred_on: on,
  date_precision: precision,
  occurred_time: null,
});
const entry = (d: PrecisionDate | null): DateEntry =>
  d === null ? { status: 'empty' } : { status: 'complete', value: d, reading: '' };
