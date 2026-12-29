import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { HelpText } from '../../ui/text';
import { type FeedChange } from '../feed-changes';

/** "Rate per kanal: not set → Rs 35,000.00", one line per changed field. */
@Component({
  selector: 'app-feed-change-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HelpText],
  templateUrl: './feed-change-list.html',
  styleUrl: './feed-change-list.css',
})
export class FeedChangeList {
  readonly changes = input.required<FeedChange[]>();
}
