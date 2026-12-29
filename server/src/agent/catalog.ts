import type { Db } from '../registry/schema';
import { allAnimals as allRegistryAnimals, allStatuses } from '../registry/store';

export interface RegistryCatalog {
  animalCount: number;
  /** `BD-0001 | Noor — female — lactating — parity 2` */
  animalLines: string[];
}

/**
 * The herd, for the registry section of the prompt.
 *
 * Inlined in full with no threshold: this is an actual smallholder herd of
 * roughly twenty animals, and there is no `search_registry_animals` to fall back
 * to (deliberately -- see docs/records/REGISTRY_TOOLS.md § Open items). Resolving
 * "Noor" to BD-0001 without a tool call is the whole value of a catalog block.
 *
 * AN EMPTY REGISTRY IS A NORMAL CASE, not an error. It must read as "there are no
 * records yet", so registrySection() branches on the count rather than printing
 * nothing.
 *
 * Takes its handle, so tests and the precision eval can compose the REAL prompt
 * over a fixture herd without opening dairy.db.
 *
 * READS THE TWO TABLES IT NEEDS, NOT herd(). The obvious implementation was
 * `herd(handle)`, which is the read model the entry UI uses -- but it derives
 * `event_count` by loading the WHOLE event log through allEvents() and
 * JSON.parse-ing every payload. This block is built on every agent turn and
 * uses none of that: it needs id, name, sex, status and parity, which are
 * exactly registry_animals joined to registry_animal_status. A per-turn scan of
 * an append-only log, to compute a field that is then discarded, is a cost that
 * only ever grows.
 */
export function buildRegistryCatalog(handle: Db): RegistryCatalog {
  const animals = allRegistryAnimals(handle);
  const statuses = new Map(allStatuses(handle).map((s) => [s.animal_id, s]));
  return {
    animalCount: animals.length,
    animalLines: animals.map((a) => {
      const s = statuses.get(a.id);
      const name = a.name ?? '(unnamed)';
      const parity = s?.parity == null ? 'parity unknown' : `parity ${s.parity}`;
      return `${a.id} | ${name} — ${a.sex} — ${s?.status ?? '(no status)'} — ${parity}`;
    }),
  };
}
