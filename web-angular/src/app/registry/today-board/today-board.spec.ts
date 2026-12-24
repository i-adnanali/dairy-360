import { attentionItems, currentItem, earlierItems, milkWeek } from './today-board';
import { windowFor } from '../farm-monitor/farm-monitor';
import type { DayBoard, DispatchSessionCompleteness } from '../types';
import type { HealthBoard } from '../health-workflows';
import type { FarmEventRow } from '../api';
import type { AnalyticsReport } from '@dairy/shared';

const board = (): DayBoard => ({
  on: '2026-11-06',
  milking: [
    { session: 'morning', expected: 6, recorded: 6, complete: true },
    { session: 'evening', expected: 6, recorded: 0, complete: false },
  ],
  dispatch: [
    { session: 'morning', expected: 2, recorded: 2, complete: true },
    { session: 'evening', expected: 2, recorded: 0, complete: false },
  ],
  earlier: { from_on: '2026-10-07', dispatch: [], dispatch_total: 0, milking: [], milking_total: 0 },
  payroll: { from_on: '2026-11-01', to_on: '2026-11-30', outstanding: 2, permanent: 2 },
  payroll_previous: null,
  breeding: { on: '2026-11-06', tasks: [], overdue: 0, due: 0, cases: [] },
});

const health = (over: Partial<HealthBoard> = {}): HealthBoard => ({
  on: '2026-11-06', tasks: [], overdue: 0, due: 0, upcoming: 0, open_cases: [], withdrawals: [], ...over,
});
const task = (standing: string, kind = 'administration') =>
  ({ id: 't-' + standing, entity: 'tasks', kind, status: 'pending', standing, due_on: '2026-11-05',
     animal_id: 'BD-0001', animal_name: 'Noori', instructions: 'Vaccine' }) as unknown as HealthBoard['tasks'][number];
const event = (id: string, sev: 'urgent' | 'notable'): FarmEventRow => ({
  id, camera_id: 'cam_feed_store', zone: 'feed_store', event_type: 'detection', identity: null, confidence: 0.9,
  occurred_at: '2026-11-05T20:10:00.000Z', is_synthetic: true, flagged: true, flag_severity: sev, flag_reason: 'Restricted zone',
});

describe('attentionItems', () => {
  it('puts overdue work in "needs you now" and due-today work in "also open"', () => {
    const { now, open } = attentionItems(board(), health({ tasks: [task('overdue'), task('due', 'recheck'), task('upcoming')] }), 0, 'evening');
    expect(now.map((i) => i.badge)).toEqual(['Overdue']);
    expect(now[0].subject).toBe('BD-0001 Noori');
    expect(now[0].what).toBe('Dose · Vaccine');
    expect(open.map((i) => i.badge)).toEqual(['Due today']);
  });

  it('treats a milk withdrawal with no known end as NOT for sale, never as clear', () => {
    const { now } = attentionItems(
      board(),
      health({ withdrawals: [
        { animal_id: 'BD-0003', administration_id: 'a1', target: 'milk', status: 'needs_clarification' },
        { animal_id: 'BD-0002', administration_id: 'a2', target: 'milk', status: 'active', until: '2026-11-08T18:00:00+05:00' },
        { animal_id: 'BD-0002', administration_id: 'a2', target: 'meat', status: 'needs_clarification' },
      ] }),
      0, 'morning', new Map([['BD-0002', 'Sohni']]),
    );
    expect(now.map((i) => i.badge)).toEqual(['Not for sale', 'Not for sale']);
    expect(now[0].when).toBe('End unknown · clarify');
    expect(now[1].subject).toBe('BD-0002 Sohni');
    expect(now[1].when).toBe('Until 8 Nov, 18:00');
  });

  it('surfaces waiting approvals and flagged events, urgent first', () => {
    const { now, open } = attentionItems(board(), null, 2, 'morning', new Map(), [event('e1', 'notable'), event('e2', 'urgent')]);
    expect(now.map((i) => i.badge)).toEqual(['Urgent', 'Awaiting approval']);
    expect(now.find((i) => i.badge === 'Awaiting approval')!.opensAssistant).toBe(true);
    expect(open.map((i) => i.badge)).toEqual(['Notable']);
  });

  it('links each item to the thing itself, not the top of a section', () => {
    const { now, open } = attentionItems(
      board(),
      health({ tasks: [task('overdue'), task('due')], withdrawals: [{ animal_id: 'BD-0003', administration_id: 'a1', target: 'milk', status: 'needs_clarification' }] }),
      0, 'evening', new Map(), [event('e2', 'urgent')],
    );
    const by = (badge: string) => [...now, ...open].find((i) => i.badge === badge)!;
    expect(by('Overdue')).toMatchObject({ link: ['/animals/health'], query: { animal: 'BD-0001', task: 't-overdue' }, action: 'Open task' });
    expect(by('Due today').query).toEqual({ animal: 'BD-0001', task: 't-due' });
    expect(by('Not for sale')).toMatchObject({ query: { animal: 'BD-0003' }, action: 'Open withdrawal' });
    expect(by('Urgent')).toMatchObject({ link: ['/monitor'], query: { window: 'night', event: 'e2' }, action: 'Open event' });
  });

  it('puts an overdue pregnancy check in "needs you now" and a due heat watch in "also open"', () => {
    const b: DayBoard = {
      ...board(),
      breeding: {
        on: '2026-11-06', overdue: 1, due: 1, cases: [],
        tasks: [
          { kind: 'pregnancy_check', animal_id: 'BD-0001', animal_name: 'Noori', standing: 'overdue',
            day_min: 64, day_max: 64, red_from: 61, red_on: '2026-11-03' },
          { kind: 'heat_watch', animal_id: 'BD-0002', animal_name: null, standing: 'due',
            day_min: 19, day_max: 19, red_from: 24, red_on: '2026-11-11' },
        ],
      },
    };
    const { now, open } = attentionItems(b, null, 0, 'morning');
    expect(now).toHaveLength(1);
    expect(now[0]).toMatchObject({
      key: 'breeding-pregnancy_check-BD-0001', severity: 'danger', badge: 'Overdue',
      subject: 'BD-0001 Noori', what: 'Pregnancy check due',
      link: ['/animals/breeding'], query: { animal: 'BD-0001' },
    });
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      key: 'breeding-heat_watch-BD-0002', severity: 'warning', badge: 'Due',
      subject: 'BD-0002', what: 'Heat watch',
      link: ['/animals/breeding'], query: { animal: 'BD-0002' },
    });
    expect(now[0].when).toBe('Since 3 Nov');
    expect(open[0].when).toBe('Day 19');
  });

  it('keeps the day range on an overdue breeding row when the range is wide', () => {
    const b: DayBoard = {
      ...board(),
      breeding: {
        on: '2026-11-06', overdue: 1, due: 0, cases: [],
        tasks: [
          { kind: 'heat_watch', animal_id: 'BD-0004', animal_name: null, standing: 'overdue',
            day_min: 40, day_max: 52, red_from: 24, red_on: '2026-11-03' },
        ],
      },
    };
    expect(attentionItems(b, null, 0, 'morning').now[0].when).toBe('Since 3 Nov · Day 40 to 52');
  });

  it('changes nothing when the board has no breeding tasks', () => {
    expect(attentionItems(board(), null, 0, 'morning')).toEqual({ now: [], open: [] });
  });

  it('lists a session still open from the morning as late, in the evening only', () => {
    const b = board();
    b.milking[0] = { session: 'morning', expected: 6, recorded: 2, complete: false };
    expect(attentionItems(b, null, 0, 'evening').now.map((i) => i.badge)).toEqual(['Late']);
    expect(attentionItems(b, null, 0, 'morning').now).toEqual([]);
  });
});

describe('earlierItems', () => {
  const gap = (on: string, session: 'morning' | 'evening', missing: string[], expected = 4): DispatchSessionCompleteness =>
    ({ occurred_on: on, session, expected_standing: expected, recorded_standing: expected - missing.length, missing });
  const owing = (dispatch: DispatchSessionCompleteness[], dispatch_total = dispatch.length): DayBoard =>
    ({ ...board(), earlier: { from_on: '2026-10-07', dispatch, dispatch_total, milking: [], milking_total: 0 } });

  it('names a session nobody entered, with the sheet that clears it', () => {
    const all = ['Karim', 'Tariq', 'Nadeem', 'Home'];
    expect(earlierItems(owing([gap('2026-11-05', 'evening', all)]))).toEqual([
      expect.objectContaining({
        severity: 'danger', badge: 'Not entered', subject: 'Evening dispatch', what: 'Thu 5 Nov', when: '4 buyers',
        action: 'Enter', link: ['/milk/dispatch'], query: { on: '2026-11-05', session: 'evening' },
      }),
    ]);
  });

  it('gives a buyer whose figures are late one row, however many sessions', () => {
    const rows = earlierItems(owing([
      gap('2026-11-05', 'evening', ['Karim']), gap('2026-11-05', 'morning', ['Karim']),
      gap('2026-11-04', 'evening', ['Karim', 'Tariq']), gap('2026-11-04', 'morning', ['Karim']), gap('2026-11-03', 'evening', ['Karim']),
    ]));
    expect(rows.map((r) => [r.badge, r.severity, r.subject, r.what])).toEqual([
      ['Still to come', 'warning', 'Karim', '4 dispatch sessions, Tue 3 Nov evening to Thu 5 Nov evening'],
      ['Still to come', 'warning', 'Karim and Tariq', 'Wed 4 Nov evening dispatch'],
    ]);
    // The oldest first: that is the one to enter next.
    expect(rows[0].query).toEqual({ on: '2026-11-03', session: 'evening' });
  });

  it('counts what it does not list, and sends that to Check', () => {
    const days = ['05', '04', '03', '02', '01'].flatMap((d) => [gap(`2026-11-${d}`, 'evening', ['A', 'B'], 2), gap(`2026-11-${d}`, 'morning', ['A', 'B'], 2)]);
    const rows = earlierItems(owing(days, 23));
    expect(rows).toHaveLength(6);
    expect(rows.at(-1)).toMatchObject({ subject: '18 older sessions', action: 'Open Check', link: ['/check'] });
  });

  it('says how much of a milking is unfinished', () => {
    const b = board();
    b.earlier.milking = [{ occurred_on: '2026-11-05', session: 'morning', expected: 6, recorded: 4, measured: 4, milked_not_measured: 0, not_milked: 0 }];
    b.earlier.milking_total = 1;
    expect(earlierItems(b)[0]).toMatchObject({
      badge: 'Unfinished', severity: 'warning', subject: 'Morning milking', what: 'Thu 5 Nov', when: '2 of 6 animals not answered', link: ['/milk/milking'],
    });
  });

  it('puts them ahead of overdue health work, and behind milk that must not be sold', () => {
    const b = owing([gap('2026-11-05', 'evening', ['Karim'], 1)]);
    const { now } = attentionItems(b, health({
      tasks: [task('overdue')],
      withdrawals: [{ animal_id: 'BD-0003', administration_id: 'a1', target: 'milk', status: 'needs_clarification' }],
    }), 0, 'evening');
    expect(now.map((i) => i.badge)).toEqual(['Not for sale', 'Not entered', 'Overdue']);
  });
});

describe('a session of today that is late', () => {
  it('keeps its count, and uses the same word to act as its neighbours', () => {
    const b = board();
    const morning = b.dispatch.find((s) => s.session === 'morning')!;
    Object.assign(morning, { expected: 5, recorded: 0, complete: false });
    const late = attentionItems(b, null, 0, 'evening').now.find((i) => i.key === 'late-dispatch-morning' || (i.badge === 'Late' && i.subject === 'Morning dispatch'))!;
    expect(late).toMatchObject({ what: '0 of 5 buyers recorded', when: 'Earlier today', action: 'Enter' });
  });
});

describe('currentItem', () => {
  it('is the session the header lights, with its count in words', () => {
    expect(currentItem(board(), 'evening')).toMatchObject({
      badge: 'Now', severity: 'warning', subject: 'Evening milking', what: '0 of 6 animals recorded', action: 'Enter',
    });
  });
  it('calls an evening session "Next" while it is still morning', () => {
    const b = { ...board(), feed: { state: 'complete', summary: '' } };
    expect(currentItem(b, 'morning')!.badge).toBe('Next');
  });
  it('is nothing once the day is recorded', () => {
    const b = board();
    for (const s of [...b.milking, ...b.dispatch]) { s.recorded = s.expected; s.complete = true; }
    expect(currentItem(b, 'evening')).toBeNull();
  });
});

describe('milkWeek', () => {
  const report = (on: string, buckets: [string, number | null, number][], inProgress = false) =>
    ({
      scope: { on, inProgress },
      buckets: buckets.map(([d, produced, pending]) => ({
        on: d, produced, coverage: { pending, missing: 0 },
      })),
    }) as unknown as AnalyticsReport;

  it('returns seven days ending today, keeping no-record distinct from zero', () => {
    const days = milkWeek('2026-11-06', [
      report('2026-10-31', [['2026-10-31', 50, 0], ['2026-11-01', null, 0]]),
      report('2026-11-06', [['2026-11-04', 0, 0], ['2026-11-06', 28.9, 6]], true),
    ]);
    expect(days.map((d) => d.on)).toEqual([
      '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06',
    ]);
    expect(days[1].litres).toBeNull();
    expect(days[4].litres).toBe(0);
    expect(days[6]).toMatchObject({ litres: 28.9, partial: true, label: '6 Nov' });
  });
});

describe('milkWeek on a Sunday', () => {
  it('counts each day once when both reports cover the same week', () => {
    // The week runs Monday to Sunday, so six days before a Sunday is that same week.
    const r = {
      scope: { on: '2026-11-08', inProgress: false },
      buckets: [{ on: '2026-11-08', produced: 34, coverage: { pending: 0, missing: 0 } }, { on: '2026-11-02', produced: 30, coverage: { pending: 0, missing: 0 } }],
    } as unknown as AnalyticsReport;
    const days = milkWeek('2026-11-08', [r, r]);
    expect([days[0].litres, days.at(-1)!.litres]).toEqual([30, 34]);
  });
});

describe('milkWeek, for a farm that records only what goes out', () => {
  it('reads the litres dispatched, and marks a day with buyers unanswered', () => {
    const r = {
      scope: { on: '2026-11-06', inProgress: true },
      buckets: [
        { on: '2026-11-05', produced: null, dispatched: 31, dispatchPending: 0, dispatchMissing: 1, coverage: { pending: 0, missing: 0 } },
        { on: '2026-11-04', produced: null, dispatched: 28, dispatchPending: 0, dispatchMissing: 0, coverage: { pending: 0, missing: 4 } },
      ],
    } as unknown as AnalyticsReport;
    const days = milkWeek('2026-11-06', [r], 'dispatched');
    expect(days.at(-2)).toMatchObject({ litres: 31, partial: true });
    expect(days.at(-3)).toMatchObject({ litres: 28, partial: false });
  });
});

describe('windowFor', () => {
  it('reads "last night" as 18:00 to 06:00 farm time, before or after dawn', () => {
    const afternoon = windowFor('night', new Date('2026-11-06T11:00:00Z')); // 16:00 PKT
    expect(afternoon).toEqual({ from: '2026-11-05T13:00:00.000Z', to: '2026-11-06T01:00:00.000Z' });
    const beforeDawn = windowFor('night', new Date('2026-11-06T00:30:00Z')); // 05:30 PKT
    expect(beforeDawn).toEqual({ from: '2026-11-04T13:00:00.000Z', to: '2026-11-05T01:00:00.000Z' });
  });
});
