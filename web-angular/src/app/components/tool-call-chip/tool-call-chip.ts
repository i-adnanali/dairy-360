import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { Button } from "../../ui/button";
import type { ToolCallView } from '@dairy/shared';

// A footnote about how an answer was produced. Phase 6b, docs/records/UI_SYSTEM.md §13.3.
//
// NEUTRAL, NOT `success`. A completed tool call is not a settled balance: a green
// tick would read as an assertion that the answer is correct, when all the chip
// knows is that a function returned. The status is in words beside the dot.
//
// THE ERROR STATE STAYS ON `danger`. A tool call that failed IS an error, and
// `text-danger-soft` is pinned by this component's own spec (§4.2).
@Component({
  selector: 'app-tool-call-chip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button],
  templateUrl: './tool-call-chip.html',
  styleUrl: './tool-call-chip.css',
})
export class ToolCallChip {
  readonly call = input.required<ToolCallView>();

  protected readonly open = signal(false);
  protected readonly rejected = computed(() => /rejected by operator|operation not authorized/i.test(this.call().reason ?? ''));
  protected readonly isError = computed(() => this.call().status === 'error' && !this.rejected());

  protected readonly chipClass = computed(() =>
    this.isError()
      ? 'border-danger-line bg-danger-bg text-danger-soft'
      : 'border-line-subtle bg-surface-sunken text-content-secondary',
  );

  protected readonly dotClass = computed(() => (this.isError() ? 'bg-danger-dot' : 'bg-content-subtle'));
}
