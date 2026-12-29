import { Assistant } from "../../core/assistant";
import { Button } from "../../ui/button";
import { Card } from "../../ui/surface";
import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';

// Only questions the real records can answer. The three that stood here named a
// sample herd's group, and one asked for a milking the assistant cannot record.
const STARTERS = [
  'Who owes me money for milk, and how much?',
  'How much milk went out in the last 7 days, and to whom?',
  'Which animals need attention?',
];

// Port of web-react/src/components/EmptyState.tsx
@Component({
  selector: 'app-empty-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Card],
  templateUrl: './empty-state.html',
  styleUrl: './empty-state.css',
})
export class EmptyState {
  readonly pick = output<string>();
  private readonly assistant = inject(Assistant);
  protected readonly starters = computed(() => {
    const context = this.assistant.context();
    if (!context) return STARTERS;
    return [`Review ${context} and explain what is missing.`, `Summarize the recorded facts for ${context}.`, `What should I check before recording changes for ${context}?`];
  });
}
