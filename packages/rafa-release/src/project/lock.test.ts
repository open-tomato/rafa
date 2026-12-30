import * as coreLock from '@open-tomato/rafa/project/lock';
import { describe, expect, it } from 'bun:test';

import * as releaseLock from './lock.js';

describe('the re-export of rafa.lock\'s module', () => {
  it('holds every runtime name core\'s module exports, as the same binding', () => {
    expect(Object.keys(releaseLock)).toContain('writeProjectLock');
    expect({ ...releaseLock }).toEqual({ ...coreLock });
    for (const [name, value] of Object.entries(coreLock)) {
      expect(Reflect.get(releaseLock, name)).toBe(value);
    }
  });
});
