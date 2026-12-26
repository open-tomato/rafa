import type { Line, LiveState } from '../types.js';

import { describe, expect, it } from 'bun:test';

import { LiveStore } from './store.js';

function line(text: string): Line {
  return { parts: [{ text }] };
}

function state(text: string): LiveState {
  return { line: line(text) };
}

/** The words of everything `store` holds: the lines that stay, then each live line under its id. */
function wordsOf(store: LiveStore): { kept: string[]; live: string[] } {
  const { kept, live } = store.read();
  const words = ({ parts }: Line): string => parts.map(({ text }) => text).join('');
  return {
    kept: kept.map(words),
    live: Array.from(live, ([id, { line: shown }]) => `${id}: ${words(shown)}`),
  };
}

describe('LiveStore', () => {
  it('starts empty, or with the live lines it is given', () => {
    expect(wordsOf(new LiveStore())).toEqual({ kept: [], live: [] });
    expect(wordsOf(new LiveStore(new Map([['a', state('one')], ['b', state('two')]]))))
      .toEqual({ kept: [], live: ['a: one', 'b: two'] });
  });

  it('keeps printed lines in the order they came', () => {
    const store = new LiveStore();
    store.print(line('one'));
    store.print(line('two'));

    expect(wordsOf(store)).toEqual({ kept: ['one', 'two'], live: [] });
  });

  it('shows a new live line below the others, and a known one in its own place', () => {
    const store = new LiveStore();
    store.live('a', state('one'));
    store.live('b', state('two'));
    store.live('a', { ...state('three'), progress: { done: 1, total: 2 } });

    expect(wordsOf(store)).toEqual({ kept: [], live: ['a: three', 'b: two'] });
    expect(store.read().live.get('a')?.progress).toEqual({ done: 1, total: 2 });
  });

  it('settles a live line as one that stays, after those printed before it', () => {
    const store = new LiveStore([['a', state('one')], ['b', state('two')]]);
    store.print(line('printed'));
    store.settle('a', line('done'));

    expect(wordsOf(store)).toEqual({ kept: ['printed', 'done'], live: ['b: two'] });
  });

  it('keeps the line of an id that is not live, and leaves the others live', () => {
    const store = new LiveStore([['a', state('one')]]);
    store.settle('other', line('done'));

    expect(wordsOf(store)).toEqual({ kept: ['done'], live: ['a: one'] });
  });

  it('puts a line that settled and came back below the others', () => {
    const store = new LiveStore([['a', state('one')], ['b', state('two')]]);
    store.settle('a', line('done'));
    store.live('a', state('again'));

    expect(wordsOf(store).live).toEqual(['b: two', 'a: again']);
  });

  it('answers the same view until something changes, and never changes one it answered', () => {
    const store = new LiveStore([['a', state('one')]]);
    const before = store.read();
    expect(store.read()).toBe(before);

    store.print(line('printed'));
    store.live('a', state('two'));
    store.settle('a', line('done'));

    expect(before.kept).toEqual([]);
    expect([...before.live]).toEqual([['a', state('one')]]);
    expect(store.read()).not.toBe(before);
  });

  it('is not changed by a change of the map it was given', () => {
    const given = new Map([['a', state('one')]]);
    const store = new LiveStore(given);
    given.clear();

    expect(wordsOf(store).live).toEqual(['a: one']);
  });

  it('hands echoed text to who listens for it, and changes nothing for the others', () => {
    const store = new LiveStore([['a', state('one')]]);
    const before = store.read();
    const heard: string[] = [];
    store.subscribe(() => heard.push('changed'));
    const stop = store.onEcho((text) => heard.push(text));
    store.echo('\u001b[31mred\u001b[0m\n');
    stop();
    store.echo('later\n');

    expect(heard).toEqual(['\u001b[31mred\u001b[0m\n']);
    expect(store.read()).toBe(before);
  });

  it('tells its listeners once for each change, after it, and none that has stopped', () => {
    const store = new LiveStore();
    const heard: string[][] = [];
    const stop = store.subscribe(() => heard.push([...wordsOf(store).kept, ...wordsOf(store).live]));
    store.live('a', state('one'));
    store.settle('a', line('done'));
    stop();
    store.print(line('later'));

    expect(heard).toEqual([['a: one'], ['done']]);
  });
});
