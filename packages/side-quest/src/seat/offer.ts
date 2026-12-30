/** What a seat offers at a wait: the picker's list as the store and the clock stand now. */
import type { Clock } from './clock.js';
import type { OrderedStore } from './run-record.js';
import type { Stage } from './stage.js';
import type { WaitInfo, WaitState } from './wait.js';
import type { PickerList } from '../picker/list.js';
import type { QuestRecord, QuestSource } from '../picker/records.js';

import { buildPickerList } from '../picker/list.js';

import { resumeLine } from './stage.js';
import { timeLeft } from './wait.js';

/** The list, and the quest to go back to when it is on it. */
interface Offer extends PickerList {
  /** The quest a seat left parked. */
  readonly parked?: QuestRecord;
}

/** What the offer is made from. */
export interface OfferParts {
  readonly quests: QuestSource;
  readonly records: OrderedStore;
  readonly clock: Clock;
  readonly stage: Pick<Stage, 'isAway' | 'live' | 'open' | 'remember'>;
  /** The chord as the person reads it. */
  readonly chord: string;
  /** Whether a wait opens the first quest that fits without being asked. */
  readonly autoStart: boolean;
  /** The wait as it stands now. */
  readonly wait: () => WaitState | undefined;
  /** Whether the window has room for a quest. */
  readonly hasRoom: () => boolean;
  /** Whether the person has the menu open, or a question of the host's. */
  readonly isPrompting: () => boolean;
  readonly say: (line: string) => void;
}

/** Offers the quests. */
export interface Offers {
  /** Reads the list as it stands now. */
  load(): Promise<PickerList>;
  /** Offers the quests of a wait that begins in one line, or opens the first one that fits when the host asked for that. */
  announce(info: WaitInfo): Promise<void>;
}

/** The quests that can be picked now, in the order of the list. */
export function pickable({ resume, now }: PickerList): readonly QuestRecord[] {
  return [...resume, ...now];
}

async function readOffer(quests: QuestSource, records: OrderedStore, wait: WaitState, now: number): Promise<Offer> {
  const all = await quests.list();
  const { parked, savedIds } = await records.ask(async (store) => {
    const isSaved = await Promise.all(all.map(({ id }) => store.hasState(id)));
    return {
      parked: await store.readParked(),
      savedIds: all.filter((_record, index) => isSaved[index]).map(({ id }) => id),
    };
  });
  const remainingMs = timeLeft(wait, now);
  const list = buildPickerList({
    records: all,
    savedIds,
    changesSafe: wait.info.changesSafe,
    ...(parked !== undefined && { parked }),
    ...(remainingMs !== undefined && { remainingMs }),
  });
  const toResume = list.resume.find(({ id }) => id === parked?.questId);
  return { ...list, ...(toResume !== undefined && { parked: toResume }) };
}

/** The first quest that is not known to take longer than the time left. */
function firstFitting(list: PickerList, remainingMs: number | undefined): QuestRecord | undefined {
  return pickable(list)
    .find(({ usualMs }) => usualMs === undefined || remainingMs === undefined || usualMs <= remainingMs);
}

/**
 * Makes what offers a seat's quests.
 *
 * @param parts - Where the quests and the records are, and who gets the offer.
 * @returns The offers.
 */
export function createOffers(parts: OfferParts): Offers {
  const { quests, records, clock, stage, chord, say } = parts;

  const load = async (): Promise<Offer> => {
    const wait = parts.wait();
    if (wait === undefined) return { resume: [], now: [], afterThisWait: [] };
    const offer = await readOffer(quests, records, wait, clock.now());
    stage.remember(offer.parked);
    return offer;
  };

  return {
    load,
    async announce(info: WaitInfo): Promise<void> {
      const offer = await load();
      const wait = parts.wait();
      // By now the host may be further, or have a question, and the person may have opened the menu or a quest already.
      if (wait === undefined || wait.info !== info || wait.isOver || !parts.hasRoom()) return;
      if (stage.isAway() || parts.isPrompting()) return;
      const first = firstFitting(offer, timeLeft(wait, clock.now()));
      if (parts.autoStart && first !== undefined && stage.live() === undefined) {
        await stage.open(first);
        return;
      }
      const count = pickable(offer).length;
      if (count === 0) return;
      const line = `side quests (${count}) · ${chord} q`;
      say(offer.parked === undefined
        ? line
        : `${resumeLine(offer.parked.name, chord)} · ${line}`);
    },
  };
}
