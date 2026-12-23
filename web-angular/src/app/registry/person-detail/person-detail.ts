import { subjectTitle } from '../page-title';
import { benefitLabel, dayText, monthText, periodText, stintText } from '../labour-format';
import { PayPackageForm } from '../pay-package-form/pay-package-form';
import { feedLabel } from '../feed-format';
import { DestroyRef } from '@angular/core';
import { writerDraft } from "../writer-draft";
import { WriteLock } from "../write-lock";
import { StatusBadge } from "../../ui/surface";
// `/people/:id` -- the statement (docs/records/REGISTRY_PAYROLL.md §12.2).
//
// Stints as a timeline, the package as it stands, wage periods, payments and a
// running balance. This is the screen you show somebody when they ask what they
// are owed, which is why it prints the agreement rather than a conversion of it.
//
// ---------------------------------------------------------------------------
// THE PACKAGE IS SHOWN AS ITS LINES, NEVER AS ONE NUMBER
// ---------------------------------------------------------------------------
// "Rs 25,000 / month, 2 L milk daily, 20 kg flour monthly, quarters" is the
// agreement. A single total would require valuing the in-kind lines, which
// needs a reference price with no transaction behind it -- and the moment such
// a figure exists on screen somebody will treat it as money owed. The rupee
// worth of a package is a report figure, computed and labelled imputed, and it
// is deliberately not here.
//
// ---------------------------------------------------------------------------
// THE PAYMENT FORM LIVES HERE
// ---------------------------------------------------------------------------
// A payment is always TO somebody, and a standalone form would open with a
// dropdown this screen has already answered. Same argument as the buyer
// statement.
//
// An ADJUSTMENT is the one signed kind and must carry a note. It is also the
// only way to record a deduction -- damage, or milk taken above the allowance
// -- because those reduce what the farm owes, which is what the credit side is
// for. The form says so rather than leaving an operator to discover it from a
// refusal.

import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { ChipGroup } from "../chip-group/chip-group";
import { FormState } from "../form-state";
import { IdentifierInput } from "../identifier-input/identifier-input";
import { RegistryApi } from "../api";
import { Session } from "../session";
import { SessionRequired } from "../session-required/session-required";
import { WriteLog } from "../after-write";
import { formatMinor, formatPeriodRate, rupeesToMinor, signedRupeesToMinor } from "../money";
import { farmToday } from "../today";
import type { Engagement, PaymentMethod, PayTermWithBenefits, WageStatement } from "../types";
import { Card } from "../../ui/surface";
import { ErrorPanel } from "../../ui/surface";
import { ErrorText } from "../../ui/surface";
import { HelpText } from "../../ui/text";
import { TextInput } from "../../ui/input";
import { PageHeading } from "../../ui/heading";
import { SectionHeading } from "../../ui/heading";
import { SubHeading } from "../../ui/heading";
import { Button } from "../../ui/button";

@Component({
  selector: 'app-person-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    WriteLock,
    StatusBadge,
    Button,
    Card,
    ChipGroup,
    ErrorPanel,
    ErrorText,
    HelpText,
    IdentifierInput,
    PageHeading,
    PayPackageForm,
    RouterLink,
    SectionHeading,
    SessionRequired,
    SubHeading,
    TextInput,
  ],
  templateUrl: './person-detail.html',
  styleUrl: './person-detail.css',
})
export class PersonDetail {
  protected openStints(s: { engagements: { ended_on: string | null }[] }) { return s.engagements.filter(e => e.ended_on === null).length; }
  /**
   * THE PAYMENT FORM OPENS ON DEMAND, the same as the People forms. It used to
   * sit permanently under the header with a button that only scrolled to it.
   * While it is open the stints and the statement step aside; the balance stays
   * in the header, because it is the figure being settled. The nav-style
   * #person-payment link still opens it.
   */
  protected readonly paying = signal(false);
  private readonly injector = inject(Injector);
  protected openPayment(): void {
    if (this.paying()) return;
    this.paying.set(true);
    afterNextRender(() => {
      document.querySelector<HTMLInputElement>('#person-payment input[name="amount_minor"]')?.focus();
    }, { injector: this.injector });
  }
  /** Cancel goes through the draft guard, like closing a stint: typed figures are never dropped silently. */
  protected async cancelPayment(): Promise<void> {
    const left = await this.payDraft.transition(() => this.paying.set(false));
    if (!left) return;
    this.amount.set(''); this.note.set(''); this.reference.set(''); this.observedBy.set('');
    this.payDraft.accept();
    afterNextRender(() => document.querySelector<HTMLElement>('[data-role="show-payment"]')?.focus(), { injector: this.injector });
  }

  protected closeInline() {
    return this.closeDraft.transition(() => this.closing.set(null));
  }

  protected closeDraft!: ReturnType<typeof writerDraft>;
  protected payDraft!: ReturnType<typeof writerDraft>;
  /** Bound from the route by withComponentInputBinding(). */
  readonly id = input.required<string>();

  private readonly api = inject(RegistryApi);
  protected readonly session = inject(Session);
  private readonly writeLog = inject(WriteLog);

  protected readonly statement = signal<WageStatement | null>(null);
  protected readonly loadError = signal<string | null>(null);

  protected readonly closing = signal<Engagement | null>(null);
  protected readonly endedOn = signal(farmToday());
  protected readonly endReason = signal('');
  protected readonly closeState = new FormState<unknown>();

  protected readonly method = signal<PaymentMethod>('cash');
  protected readonly amount = signal('');
  protected readonly paidOn = signal(farmToday());
  protected readonly reference = signal('');
  protected readonly note = signal('');
  protected readonly observedBy = signal('');
  protected readonly payState = new FormState<unknown>();

  protected readonly methodChips = [
    { value: 'cash', label: 'Cash' },
    { value: 'bank', label: 'Bank' },
    { value: 'adjustment', label: 'Adjustment', hint: 'signed, must say why' },
  ];

  protected readonly formatMinor = formatMinor;

  protected readonly day = dayText;
  protected readonly month = monthText;
  protected readonly period = periodText;
  protected readonly stint = stintText;
  protected methodWord(m: string | null | undefined) {
    return m ? feedLabel(m) : '';
  }
  constructor() {
    subjectTitle(() => this.statement()?.name ?? null);
    const fragment = inject(ActivatedRoute).snapshot.fragment;
    if (fragment === 'person-payment') this.openPayment();
    this.packageWanted = fragment === 'pay-package';
    inject(DestroyRef).onDestroy(() => ++this.loadSequence);
    this.closeDraft = writerDraft({
      name: 'Close engagement',
      fields: { closing: this.closing, endedOn: this.endedOn, endReason: this.endReason },
      states: [this.closeState],
    });

    this.payDraft = writerDraft({
      name: 'Person payment',
      fields: {
        method: this.method,
        amount: this.amount,
        paidOn: this.paidOn,
        reference: this.reference,
        note: this.note,
        observedBy: this.observedBy,
      },
      states: [this.payState],
    });

    effect(() => {
      const id = this.id();
      void this.load(id);
    });
  }

  private loadSequence = 0;
  private loadedId: string | null = null;

  private async load(id = this.id()): Promise<void> {
    const sequence = ++this.loadSequence;
    if (this.loadedId !== id) {
      this.statement.set(null);
      this.closing.set(null);
      this.packaging.set(null);
    }
    this.loadedId = null;
    this.loadError.set(null);
    try {
      const statement = await this.api.person(id, farmToday());
      if (sequence !== this.loadSequence || id !== this.id()) return;
      this.loadedId = id;
      this.statement.set(statement);
      if (statement) this.openWantedPackage(statement);
    } catch (e) {
      if (sequence !== this.loadSequence || id !== this.id()) return;
      this.statement.set(null);
      this.loadError.set(e instanceof Error ? e.message : String(e));
    }
  }


  /**
   * "In advance" rather than a minus sign, and the same wording as the list.
   *
   * A negative balance is somebody paid ahead. The ledger needs no special case
   * for it; the sentence does, because a minus sign under "owed" reads as a
   * defect rather than a peshgi.
   */
  protected balanceLabel(s: WageStatement): string {
    if (s.balance_minor === 0) return 'Settled — nothing outstanding.';
    if (s.balance_minor < 0) return `${formatMinor(-s.balance_minor)} in advance.`;
    return `${formatMinor(s.balance_minor)} owed.`;
  }

  /** The package as prose. Never totalled -- see the module comment. */
  protected packageLabel(e: Engagement): string {
    const pkg = this.statement()?.packages.find((p) => p.engagement_id === e.id)?.current;
    if (!pkg || pkg.term === null) {
      return this.otherTerms(e).length > 0 ? 'No package in force today.' : 'No package agreed yet.';
    }
    const parts = [formatPeriodRate(pkg.term.cash_minor, pkg.term.cash_period)];
    for (const b of pkg.benefits) parts.push(benefitLabel(b));
    return parts.join(' · ');
  }

  // -------------------------------------------------------------------------
  // The package form. Like the payment form it opens on demand, and the rest of
  // the page steps aside while it is open.
  // -------------------------------------------------------------------------

  protected readonly packaging = signal<{
    engagement: Engagement;
    correcting: PayTermWithBenefits | null;
    startFrom: PayTermWithBenefits | null;
  } | null>(null);
  /** Set by the #pay-package link; acted on once, when the statement arrives. */
  private packageWanted = false;

  private packageOf(e: Engagement) {
    return this.statement()?.packages.find((p) => p.engagement_id === e.id) ?? null;
  }

  protected currentTerm(e: Engagement): PayTermWithBenefits | null {
    const current = this.packageOf(e)?.current;
    return current?.term ? { ...current.term, benefits: current.benefits } : null;
  }

  /** Packages not in force today: a raise already agreed, and the ones before this. */
  protected otherTerms(e: Engagement): PayTermWithBenefits[] {
    const current = this.currentTerm(e)?.id;
    return (this.packageOf(e)?.terms ?? []).filter((t) => t.id !== current);
  }

  protected termLabel(t: PayTermWithBenefits): string {
    return [formatPeriodRate(t.cash_minor, t.cash_period), ...t.benefits.map(benefitLabel)].join(' · ');
  }

  protected takenDates(e: Engagement): string[] {
    return (this.packageOf(e)?.terms ?? []).map((t) => t.effective_from);
  }

  protected openPackage(
    engagement: Engagement,
    how: { correcting?: PayTermWithBenefits | null; startFrom?: PayTermWithBenefits | null } = {},
  ): void {
    this.packaging.set({ engagement, correcting: how.correcting ?? null, startFrom: how.startFrom ?? null });
  }

  protected async packageSaved(): Promise<void> {
    this.packaging.set(null);
    await this.load(this.id());
  }

  private openWantedPackage(s: WageStatement): void {
    if (!this.packageWanted) return;
    this.packageWanted = false;
    const bare = s.engagements
      .filter((e) => e.ended_on === null && !this.currentTerm(e) && this.otherTerms(e).length === 0)
      .sort((a, b) => b.started_on.localeCompare(a.started_on))[0];
    if (bare) this.openPackage(bare);
  }

  protected async openClose(e: Engagement): Promise<void> {
    await this.closeDraft.transition(() => {
      this.closing.set(e);
      this.endedOn.set(farmToday());
      this.endReason.set('');
      this.closeState.reset();
    });
    // The form opens below the stints list; take the owner to it rather than
    // leaving it to be found by scrolling.
    afterNextRender(() => {
      const form = document.querySelector<HTMLElement>('[data-role="close-form"]');
      form?.scrollIntoView({ block: 'nearest' });
      form?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    }, { injector: this.injector });
  }

  protected async submitClose(ev: Event): Promise<void> {
    ev.preventDefault();
    const e = this.closing();
    if (!e || !(this.statement()?.person_id === this.id()) || !this.statement()!.engagements.some((entry) => entry.id === e.id)) return;
    const ok = await this.closeState.runRequest(
      () =>
        [e.id, { ended_on: this.endedOn(), end_reason: this.endReason().trim() || null }] as const,
      (request, key) => this.api.updateEngagement(request[0], request[1], key),
    );
    if (ok) {
      this.writeLog.announce(`Stint closed ${this.endedOn()}`);
      this.closing.set(null);
      this.closeDraft.accept();
      await this.load(this.id());
    }
  }

  protected setMethod(m: PaymentMethod): void {
    this.method.set(m);
  }

  private paymentMinor(): number | null {
    return this.method() === 'adjustment' ? signedRupeesToMinor(this.amount()) : rupeesToMinor(this.amount());
  }

  protected readonly canPay = computed(() => {
    const minor = this.paymentMinor();
    return this.statement()?.person_id === this.id() && !this.payState.submitting() &&
      minor !== null && minor !== 0 && this.paidOn().length > 0 &&
      (this.method() !== 'adjustment' || this.note().trim().length > 0);
  });

  protected async submitPayment(ev: Event): Promise<void> {
    ev.preventDefault();
    const minor = this.paymentMinor();
    if (minor === null || !this.canPay()) return;

    const result = await this.payState.runRequest(
      () =>
        [
          {
            person_id: this.statement()!.person_id,
            occurred_on: this.paidOn(),
            amount_minor: minor,
            method: this.method(),
            reference: this.reference().trim() || null,
            observed_by: this.observedBy().trim() || null,
            note: this.note().trim() || null,
            recorded_by: this.session.provenance().recorded_by,
          },
        ] as const,
      (request, key) => this.api.recordWagePayment(request[0], key),
    );
    if (result) {
      this.writeLog.announce(
        `${this.statement()?.identifier ?? 'payment'}: ${formatMinor(minor)} ${this.method()}`,
      );
      this.amount.set('');
      this.note.set('');
      this.reference.set('');
      this.payDraft.accept();
      this.paying.set(false);
      await this.load(this.id());
    }
  }
}
