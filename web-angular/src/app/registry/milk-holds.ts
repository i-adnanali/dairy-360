// Animals whose milk may not be sold in a session, from its milking roster.
// Shared by both dispatch pages, so neither can sell what the other holds back.

import type { RegistryApi } from './api';
import { farmMoment } from './today';
import type { MilkingSession } from './types';

export interface MilkHold {
  animal: string;
  name: string | null;
  until: string;
}

/** A milk withdrawal with no known end is still a withdrawal. */
export async function milkHolds(
  api: Pick<RegistryApi, 'milkingRoster'>,
  on: string,
  session: MilkingSession,
): Promise<MilkHold[]> {
  const roster = await api.milkingRoster(on, session);
  return (roster?.rows ?? []).flatMap((row) => {
    const ends = (row.health_withdrawals ?? []).filter((w) => w.target === 'milk').map((w) => w.until);
    if (!ends.length) return [];
    const until = ends.some((e) => !e)
      ? 'end not known, so it stays out of sale'
      : 'until ' + farmMoment(ends.sort().at(-1)!);
    return [{ animal: row.animal_id, name: row.name, until }];
  });
}
