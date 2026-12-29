import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import { LocalPagination } from '../../ui/local-pagination/local-pagination';
import { FeedChangeList } from '../feed-change-list/feed-change-list';
import { revisionChanges, revisionLine, revisionName, type FeedNames, type FeedRevision } from '../feed-changes';
import { Button } from '../../ui/button';
import { SectionHeading } from '../../ui/heading';
import { Card, ErrorPanel } from '../../ui/surface';
import { HelpText } from '../../ui/text';

/** One record's corrections, newest last, each saying only what it changed. */
@Component({
  selector: 'app-feed-history',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Card, ErrorPanel, HelpText, SectionHeading, FeedChangeList, LocalPagination],
  templateUrl: './feed-history.html',
  styleUrl: './feed-history.css',
})
export class FeedHistory {
  readonly heading = input.required<string>();
  readonly revisions = input.required<FeedRevision[] | null>();
  /** Why the history could not be read; without it an empty list is still loading. */
  readonly failed = input('');
  readonly name = input.required<FeedNames>();
  readonly closed = output<void>();

  protected readonly line = revisionLine;
  protected readonly operation = revisionName;
  protected readonly changes = revisionChanges;
}
