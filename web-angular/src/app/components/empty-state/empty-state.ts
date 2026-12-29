import { Assistant } from "../../core/assistant";
import { Button } from "../../ui/button";
import { Card } from "../../ui/surface";
import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';

// Only questions the assistant has a tool for. Each is finished as it stands:
// the page is not sent to the model, so "this page" would mean nothing to it.
const MILK_OUT = 'How much milk went out in the last 7 days, and to whom?';
const WHO_OWES = 'Who owes me money for milk, and how much?';
const ATTENTION = 'Which animals need attention?';

const GENERAL = [WHO_OWES, MILK_OUT, ATTENTION];

const MILKING = [
  'How much milk did the herd give in the last 7 days?',
  'How many milkings were not weighed in the last 7 days?',
  'Does the milk recorded match what left the farm this month?',
];
const DISPATCH = [
  MILK_OUT,
  'How much was each buyer billed this month?',
  'How much milk was kept or given away this month?',
];

/** Keyed by the shell's contextFor(). A page with no entry gets GENERAL. */
const BY_PAGE: Record<string, string[]> = {
  'the herd': [
    'How many animals are in the herd, and which are in milk?',
    ATTENTION,
    'What are the calving intervals, and how exact are they?',
  ],
  'animal health': [
    ATTENTION,
    'Is any animal under milk or meat withdrawal?',
    'Which health cases are open?',
  ],
  'the milking roster': MILKING,
  'the morning roster': MILKING,
  'the evening roster': MILKING,
  'the dispatch week': DISPATCH,
  'the dispatch sheet': DISPATCH,
  'the buyers': [
    WHO_OWES,
    'What rate does each buyer pay?',
    'How much milk did each buyer take this month?',
  ],
};

function startersFor(page: string | null): string[] {
  if (page === null) return GENERAL;
  if (/^BD-\d+$/.test(page)) {
    return [
      `What is recorded for ${page}?`,
      `What is the calving history of ${page}?`,
      `What health work is due for ${page}?`,
    ];
  }
  return BY_PAGE[page] ?? GENERAL;
}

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
  protected readonly starters = computed(() => startersFor(this.assistant.context()));
}
