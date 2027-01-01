/**
 * The embedding record on its own: its check against the embedder it is
 * handed beside, the comparison of two records and the words a refusal
 * names one by.
 */
import type { EmbeddingRecord } from './embedding-record.js';
import type { IndexEmbedder } from './rebuild.js';

import { describe, expect, it } from 'bun:test';

import { checkEmbeddingRecord, describeEmbeddingRecord, sameEmbeddingRecord } from './embedding-record.js';

const RECORD: EmbeddingRecord = Object.freeze({ model: 'nomic-embed-text', hash: 'sha256-aaaa', dimension: 3, precision: 'half' });

/** An embedder of `dimension`, whose vectors no case here asks for. */
function embedderOf(dimension = RECORD.dimension): IndexEmbedder {
  return { dimension, embed: async () => [] };
}

describe('checkEmbeddingRecord', () => {
  it('answers the record frozen when its dimension is the embedder\'s', () => {
    const checked = checkEmbeddingRecord({ ...RECORD }, embedderOf());

    expect(checked).toEqual(RECORD);
    expect(Object.isFrozen(checked)).toBe(true);
  });

  it('refuses an embedder with no record, naming the four fields', () => {
    expect(() => checkEmbeddingRecord(undefined, embedderOf())).toThrow('an embedder is given with no embedding record (model, hash, dimension, precision)');
  });

  it('refuses a record whose dimension is not the embedder\'s, naming both', () => {
    expect(() => checkEmbeddingRecord({ ...RECORD, dimension: 4 }, embedderOf(3))).toThrow('the embedding record\'s dimension is 4, its embedder\'s 3');
  });

  it('refuses each field that is not what the record holds, naming the field', () => {
    const embedder = embedderOf();
    const bad = (extra: Record<string, unknown>): EmbeddingRecord => ({ ...RECORD, ...extra }) as unknown as EmbeddingRecord;

    expect(() => checkEmbeddingRecord(bad({ model: '' }), embedder)).toThrow('the embedding record\'s model "" is no model name');
    expect(() => checkEmbeddingRecord(bad({ hash: ' x' }), embedder)).toThrow('the embedding record\'s hash " x" is no hash');
    expect(() => checkEmbeddingRecord(bad({ dimension: 0 }), embedderOf(0))).toThrow('the embedding record\'s dimension 0 is no whole number above 0');
    expect(() => checkEmbeddingRecord(bad({ precision: 'double' }), embedder)).toThrow('the embedding record\'s precision double is neither half nor full');
  });
});

describe('sameEmbeddingRecord', () => {
  it('holds a record the same as a copy of it, and another in each of the four fields as not', () => {
    expect(sameEmbeddingRecord(RECORD, { ...RECORD })).toBe(true);
    expect([
      sameEmbeddingRecord(RECORD, { ...RECORD, model: 'all-minilm' }),
      sameEmbeddingRecord(RECORD, { ...RECORD, hash: 'sha256-bbbb' }),
      sameEmbeddingRecord(RECORD, { ...RECORD, dimension: 4 }),
      sameEmbeddingRecord(RECORD, { ...RECORD, precision: 'full' }),
    ]).toEqual([false, false, false, false]);
  });
});

describe('describeEmbeddingRecord', () => {
  it('names the four fields', () => {
    expect(describeEmbeddingRecord(RECORD)).toBe('model nomic-embed-text, hash sha256-aaaa, dimension 3, precision half');
  });
});
