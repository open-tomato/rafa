/** Tests for who hears a key, and from when to when. */
import type { ScreenKey } from './types.js';

import { describe, expect, it } from 'bun:test';

import { KeyListeners } from './key-listeners.js';

describe('KeyListeners', () => {
  const KEY: ScreenKey = { name: 'char', input: 'a' };

  it('tells each handler until it is stopped, one that was added twice by each of its stops', () => {
    const listeners = new KeyListeners();
    const heard: string[] = [];
    const handler = ({ input }: ScreenKey): void => {
      heard.push(input);
    };
    const stops = [listeners.add(handler), listeners.add(handler)];
    listeners.tell(KEY);
    expect(heard).toHaveLength(2);

    stops[0]?.();
    stops[0]?.();
    listeners.tell(KEY);
    expect(heard).toHaveLength(3);

    stops[1]?.();
    listeners.tell(KEY);
    expect(heard).toHaveLength(3);
  });

  it('keeps a key from a handler that was added because of it', () => {
    const listeners = new KeyListeners();
    const heard: string[] = [];
    const stop = listeners.add(() => {
      stop();
      heard.push('first');
      listeners.add(() => heard.push('second'));
    });
    listeners.tell(KEY);
    expect(heard).toEqual(['first']);

    listeners.tell(KEY);
    expect(heard).toEqual(['first', 'second']);
  });

  it('keeps a key from a handler that another one stopped because of it', () => {
    const listeners = new KeyListeners();
    const heard: string[] = [];
    const stops: (() => void)[] = [];
    listeners.add(() => stops.forEach((stop) => stop()));
    stops.push(listeners.add(() => heard.push('stopped')));
    listeners.tell(KEY);

    expect(heard).toEqual([]);
  });

  it('tells nobody once it was cleared, in the middle of a key too, but whoever is added after that', () => {
    const listeners = new KeyListeners();
    const heard: string[] = [];
    listeners.add(() => {
      heard.push('first');
      listeners.clear();
    });
    listeners.add(() => heard.push('second'));
    listeners.tell(KEY);
    listeners.tell(KEY);
    expect(heard).toEqual(['first']);

    listeners.add(() => heard.push('late'));
    listeners.tell(KEY);
    expect(heard).toEqual(['first', 'late']);
  });
});
