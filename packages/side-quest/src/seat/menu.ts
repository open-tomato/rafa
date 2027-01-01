/**
 * The menu the chord opens, the quest list and the note, all printed on the
 * normal screen. Each is a {@link Prompt}: it reads one key and answers who
 * reads the next one.
 */
import type { Prompt } from './keys.js';
import type { Stage } from './stage.js';
import type { PickerList } from '../picker/list.js';
import type { QuestRecord } from '../picker/records.js';
import type { Surface } from '../surface/surface.js';

import { toPlainLine } from '../surface/width.js';

import { ESC_KEY } from './keys.js';
import { pickable } from './offer.js';

/** The keys that pick a quest, in the order of the list. A quest past the last one is listed without a key. */
const PICK_KEYS = '123456789abcdefghijklmnopqrstuvwxyz';

const HELD_TITLE = 'after this wait:';

const ENTER_KEYS: readonly string[] = ['\r', '\n'];
const ERASE_KEYS: readonly string[] = ['\x7f', '\b'];

const NOTE_LINE = 'note for when you come back (Enter to skip):';
const NOTE_INDENT = '> ';

/** What the menu is made from. */
export interface MenuParts {
  readonly stage: Pick<Stage, 'back' | 'finish' | 'isAway' | 'live' | 'open' | 'parked' | 'show' | 'toMain'>;
  /** The chord as the person reads it. */
  readonly chord: string;
  /** Reads the quests on offer. */
  readonly load: () => Promise<PickerList>;
  /** Whether a quest can be picked: the window has room for one, and the host has not ended. */
  readonly offersQuests: () => boolean;
  /** Prints lines. */
  readonly say: (...lines: readonly string[]) => void;
  readonly drawInput: Surface['drawInput'];
  /** Whether the menu, or what it led to, is still open. */
  readonly isOpen: () => boolean;
  /** Sets the host's open question aside; `undefined` while none is open. */
  readonly later: () => (() => void) | undefined;
}

/** One line of the menu: a key and what it does. */
interface MenuItem {
  readonly key: string;
  /** The key as it is printed, when that is not the key itself. */
  readonly keyName?: string;
  readonly text: string;
  readonly choose: () => ReturnType<Prompt>;
}

/** A quest as the list shows it, with the key that picks it. */
function pickLine({ name }: QuestRecord, index: number): string {
  return `  ${PICK_KEYS[index] ?? ' '} ${name}`;
}

/** The quest a key picks from a list. */
export function pickedBy(key: string, quests: readonly QuestRecord[]): QuestRecord | undefined {
  return quests[PICK_KEYS.indexOf(key)];
}

/** The lines of the quest list. A quest that has to wait for the end of the wait has no key. */
export function listLines({ resume, now, afterThisWait }: PickerList): readonly string[] {
  const withKey = (first: number) => (record: QuestRecord, index: number): string => pickLine(record, first + index);
  const group = (title: string, lines: readonly string[]): readonly string[] => lines.length === 0
    ? []
    : [title, ...lines];
  return [
    ...group('resume:', resume.map(withKey(0))),
    ...group('now:', now.map(withKey(resume.length))),
    ...group(HELD_TITLE, afterThisWait.map(({ name }) => `  ${name}`)),
  ];
}

/** The quests that had to wait for the end of the wait, once that has come: each has its key now. */
export function heldLines(quests: readonly QuestRecord[]): readonly string[] {
  return [HELD_TITLE, ...quests.map(pickLine)];
}

/** A text without its last character, whatever number of code points that has. */
function withoutLast(text: string): string {
  return [...new Intl.Segmenter().segment(text)].slice(0, -1).map(({ segment }) => segment)
    .join('');
}

/** The note after one more key. A key that writes nothing, such as an arrow, changes nothing. */
function typedNote(note: string, key: string): string {
  if (ERASE_KEYS.includes(key)) return withoutLast(note);
  return toPlainLine(key) === key
    ? note + key
    : note;
}

/** The quest list and what follows a pick. */
function createPicker({ stage, load, say, drawInput, isOpen }: MenuParts): { readonly openList: () => Promise<Prompt | undefined>; readonly pick: (record: QuestRecord) => ReturnType<Prompt> } {
  const goBack = async (): Promise<undefined> => {
    await stage.back();
    return undefined;
  };

  const readNote = (record: QuestRecord, note: string): Prompt => async (key) => {
    if (key === ESC_KEY) return goBack();
    if (ENTER_KEYS.includes(key)) {
      await stage.open(record, note.trim() === ''
        ? undefined
        : note.trim());
      return undefined;
    }
    const typed = typedNote(note, key);
    drawInput(NOTE_INDENT + typed);
    return readNote(record, typed);
  };

  const askNote = (record: QuestRecord): Prompt => {
    say(NOTE_LINE);
    drawInput(NOTE_INDENT);
    return readNote(record, '');
  };

  /** One quest is alive at a time, so the one that is has to go first. */
  const askToEnd = (live: QuestRecord, record: QuestRecord): Prompt => {
    say(`${live.name} is open: s stop and save · c close · Esc back`);
    const readAnswer: Prompt = (key) => {
      if (key === ESC_KEY) return goBack();
      if (key !== 's' && key !== 'c') return readAnswer;
      stage.finish(key === 's'
        ? 'stop'
        : 'close');
      return askNote(record);
    };
    return readAnswer;
  };

  const pick = (record: QuestRecord): ReturnType<Prompt> => {
    const live = stage.live();
    if (live === undefined) return askNote(record);
    if (live.id !== record.id) return askToEnd(live, record);
    stage.show();
    return undefined;
  };

  const openList = async (): Promise<Prompt | undefined> => {
    const list = await load();
    // The host's question may have closed the menu while the list was read.
    if (!isOpen()) return undefined;
    const quests = pickable(list);
    const lines = listLines(list);
    say(...(lines.length === 0
      ? ['no side quests to offer']
      : lines), 'Esc back');
    const readPick: Prompt = (key) => {
      if (key === ESC_KEY) return goBack();
      const picked = pickedBy(key, quests);
      return picked === undefined
        ? readPick
        : pick(picked);
    };
    return readPick;
  };

  return { openList, pick };
}

/**
 * Makes the menu.
 *
 * `p` and `m` do the same, since the quest keeps running either way: the
 * main thread gets the window and the quest is offered back.
 *
 * While the host's question is open the menu takes one key, and offers no
 * quest: the question reads the same keys, so what is typed to a quest could
 * answer it.
 *
 * @param parts - What it reads and calls.
 * @returns Opens the menu: prints it and answers what reads the next key,
 *   `undefined` when there is nothing to choose.
 */
export function createMenu(parts: MenuParts): () => Prompt | undefined {
  const { stage, chord, offersQuests, say } = parts;
  const { openList, pick } = createPicker(parts);

  const close = (act: () => Promise<void>) => async (): Promise<undefined> => {
    await act();
    return undefined;
  };

  /** What can be chosen as things stand. A window with no room offers no quest, and still lets go of one. */
  const items = (later: (() => void) | undefined): readonly MenuItem[] => {
    const live = stage.live();
    const stop: readonly MenuItem[] = live === undefined
      ? []
      : [{ key: 'x', text: `stop ${live.name}`, choose: close(() => {
        stage.finish('stop');
        return stage.toMain();
      }) }];
    if (later !== undefined) return [{ key: 'l', text: 'later', choose: close(async () => later()) }, ...stop];
    const parked = stage.isAway()
      ? undefined
      : stage.parked();
    return [
      ...(offersQuests()
        ? [{ key: 'q', text: 'quests', choose: openList }]
        : []),
      ...(offersQuests() && parked !== undefined
        ? [{ key: 'r', text: `resume ${parked.name}`, choose: () => pick(parked) }]
        : []),
      ...(live !== undefined && stage.isAway()
        ? [
          { key: 'p', text: 'park', choose: close(stage.toMain) },
          { key: 'm', text: 'main thread now', choose: close(stage.toMain) },
        ]
        : []),
      ...stop,
    ];
  };

  return () => {
    const later = parts.later();
    const choices = items(later);
    if (choices.length === 0) {
      say('this window is too small for a side quest');
      return undefined;
    }
    const back: MenuItem = { key: ESC_KEY, keyName: 'Esc', text: 'back', choose: close(stage.back) };
    const all = [...choices, back];
    say(`${chord} menu: ${all.map(({ key, keyName, text }) => `${keyName ?? key} ${text}`).join(' · ')}`);
    const readChoice: Prompt = (key) => {
      const chosen = all.find((item) => item.key === key);
      if (chosen !== undefined) return chosen.choose();
      return later === undefined
        ? readChoice
        : undefined;
    };
    return readChoice;
  };
}
