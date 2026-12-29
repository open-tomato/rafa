import { describe, expect, it } from 'bun:test';

import { parseSemanticVersion } from './semantic-version.js';

describe('parseSemanticVersion', () => {
  it('reads the three numbers of a plain version', () => {
    expect(parseSemanticVersion('1.2.3')).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: '',
      build: '',
    });
  });

  it('keeps the prerelease and the build apart from the numbers', () => {
    expect(parseSemanticVersion('10.0.7-rc.1+build.9')).toEqual({
      major: 10,
      minor: 0,
      patch: 7,
      prerelease: 'rc.1',
      build: 'build.9',
    });
  });

  it('refuses a version that is not three numbers', () => {
    expect(parseSemanticVersion('1.2')).toBeNull();
    expect(parseSemanticVersion('1.2.3.4')).toBeNull();
    expect(parseSemanticVersion('1.2.x')).toBeNull();
    expect(parseSemanticVersion('')).toBeNull();
  });

  it('refuses a v prefix and surrounding space', () => {
    expect(parseSemanticVersion('v1.2.3')).toBeNull();
    expect(parseSemanticVersion(' 1.2.3')).toBeNull();
    expect(parseSemanticVersion('1.2.3 ')).toBeNull();
  });

  it('refuses a leading zero in any of the three numbers', () => {
    expect(parseSemanticVersion('01.2.3')).toBeNull();
    expect(parseSemanticVersion('1.02.3')).toBeNull();
    expect(parseSemanticVersion('1.2.03')).toBeNull();
    expect(parseSemanticVersion('0.2.3')).not.toBeNull();
  });
});
