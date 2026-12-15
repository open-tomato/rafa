/**
 * Tests for the link-host matcher (`packages/rafa-board/src/board/link-hosts.ts`):
 * normalisation, exact and wildcard entries, each refused shape
 * (userinfo, punycode lookalike, shortener, port, scheme, redirect hop),
 * and the entries the matcher ignores.
 *
 * Every function is pure, so each case is a URL and lists in and a
 * verdict out. A matcher that refuses everything satisfies every
 * refusal below, so each refused shape sits beside a control that
 * differs only in the part the rule reads and that PASSES.
 */

import type { LinkHostLists } from './link-hosts.js';

import { describe, expect, test } from 'bun:test';

import {
  checkLink,
  checkRedirectChain,
  hostIsListed,
  isShortenerHost,
  linkHostListsOf,
  normaliseHost,
  URL_SHORTENER_HOSTS,
} from './link-hosts.js';

const LISTS: LinkHostLists = {
  own: ['github.com', 'docs.github.com', 'www.npmjs.com'],
  wellKnown: ['react.dev', 'Bücher.example'],
  private: ['*.homelab.example'],
};

const EMPTY: LinkHostLists = { own: [], wellKnown: [], private: [] };

describe('linkHostListsOf', () => {
  test('reads each resolved field into its own list, none crossed', () => {
    const lists = linkHostListsOf({
      trustLinkHostsOwn: ['github.com'],
      trustLinkHostsWellKnown: ['bun.sh'],
      trustLinkHostsPrivate: ['lab.example'],
    });
    expect(lists).toEqual({ own: ['github.com'], wellKnown: ['bun.sh'], private: ['lab.example'] });
  });
});

describe('normaliseHost', () => {
  test('lowercases, converts to punycode and drops one trailing dot', () => {
    expect(normaliseHost('GitHub.COM.')).toBe('github.com');
    expect(normaliseHost('bücher.example')).toBe('xn--bcher-kva.example');
  });

  test('refuses a text that is no bare host', () => {
    for (const text of ['', 'https://github.com', 'github.com/x', 'github.com:443', 'u@github.com', 'git hub.com', 'git%68ub.com', '[::1]']) {
      expect(normaliseHost(text)).toBeUndefined();
    }
  });
});

describe('checkLink: hosts on the lists', () => {
  test('passes an exact host on each list, http and https alike', () => {
    expect(checkLink('https://github.com/open-tomato/rafa/issues/202', LISTS)).toEqual({ passes: true, host: 'github.com' });
    expect(checkLink('http://react.dev/learn', LISTS)).toEqual({ passes: true, host: 'react.dev' });
    expect(checkLink('https://box.homelab.example/', LISTS)).toEqual({ passes: true, host: 'box.homelab.example' });
  });

  test('compares after lowercasing and dropping a trailing dot', () => {
    expect(checkLink('HTTPS://GitHub.COM./x', LISTS)).toEqual({ passes: true, host: 'github.com' });
  });

  test('matches a Unicode entry against the punycode a URL carries', () => {
    expect(checkLink('https://xn--bcher-kva.example/', LISTS)).toEqual({ passes: true, host: 'xn--bcher-kva.example' });
    expect(checkLink('https://BÜCHER.example/', LISTS)).toEqual({ passes: true, host: 'xn--bcher-kva.example' });
  });

  test('an exact entry does not open its subdomains', () => {
    expect(checkLink('https://gist.github.com/x', LISTS)).toEqual({ passes: false, reason: 'unlisted', host: 'gist.github.com' });
  });

  test('a wildcard entry opens every host below it, never the host itself', () => {
    expect(checkLink('https://a.b.homelab.example/', LISTS).passes).toBe(true);
    expect(checkLink('https://homelab.example/', LISTS)).toEqual({ passes: false, reason: 'unlisted', host: 'homelab.example' });
    expect(checkLink('https://evilhomelab.example/', LISTS).passes).toBe(false);
  });

  test('refuses a host on no list, and every host when the lists are empty', () => {
    expect(checkLink('https://mcp-signup.example/?utm_source=x', LISTS)).toEqual({ passes: false, reason: 'unlisted', host: 'mcp-signup.example' });
    expect(checkLink('https://github.com/', EMPTY)).toEqual({ passes: false, reason: 'unlisted', host: 'github.com' });
  });
});

describe('checkLink: refused shapes', () => {
  test('refuses userinfo, even an empty one, and names the host the link really goes to', () => {
    expect(checkLink('https://github.com@evil.example/', LISTS)).toEqual({ passes: false, reason: 'userinfo', host: 'evil.example' });
    expect(checkLink('https://user:pass@github.com/', LISTS)).toEqual({ passes: false, reason: 'userinfo', host: 'github.com' });
    expect(checkLink('https://@github.com/', LISTS)).toEqual({ passes: false, reason: 'userinfo', host: 'github.com' });
    // Control: an `@` past the authority is a path, not userinfo.
    expect(checkLink('https://github.com/user@example', LISTS)).toEqual({ passes: true, host: 'github.com' });
  });

  test('refuses a punycode lookalike, in Unicode or written as punycode', () => {
    // `gіthub.com` with a Cyrillic `і` (U+0456).
    expect(checkLink('https://gіthub.com/x', LISTS)).toEqual({ passes: false, reason: 'unlisted', host: 'xn--gthub-n2e.com' });
    expect(checkLink('https://xn--gthub-n2e.com/x', LISTS)).toEqual({ passes: false, reason: 'unlisted', host: 'xn--gthub-n2e.com' });
    // Control: the Latin spelling passes.
    expect(checkLink('https://github.com/x', LISTS).passes).toBe(true);
  });

  test('refuses a shortener, and one below it, even when a list names it', () => {
    const listed: LinkHostLists = { ...LISTS, own: [...LISTS.own, 'bit.ly', '*.bit.ly'] };
    expect(checkLink('https://bit.ly/3xYz', listed)).toEqual({ passes: false, reason: 'shortener', host: 'bit.ly' });
    expect(checkLink('https://www.bit.ly/3xYz', listed)).toEqual({ passes: false, reason: 'shortener', host: 'www.bit.ly' });
    expect(checkLink('https://t.co/abc', listed)).toEqual({ passes: false, reason: 'shortener', host: 't.co' });
    // Control: a host that only ENDS in a shortener's name is no shortener.
    expect(isShortenerHost('habit.ly')).toBe(false);
    expect(checkLink('https://habit.ly/', { ...EMPTY, own: ['habit.ly'] })).toEqual({ passes: true, host: 'habit.ly' });
  });

  test('refuses a port, the scheme default one included', () => {
    expect(checkLink('https://github.com:8443/', LISTS)).toEqual({ passes: false, reason: 'port', host: 'github.com' });
    expect(checkLink('https://github.com:443/', LISTS)).toEqual({ passes: false, reason: 'port', host: 'github.com' });
    expect(checkLink('http://github.com:80/', LISTS)).toEqual({ passes: false, reason: 'port', host: 'github.com' });
    expect(checkLink('https://github.com:/', LISTS)).toEqual({ passes: false, reason: 'port', host: 'github.com' });
    // Control: a colon past the authority is a path, not a port.
    expect(checkLink('https://github.com/a:b', LISTS)).toEqual({ passes: true, host: 'github.com' });
  });

  test('reads the raw authority past what the URL parser strips', () => {
    expect(checkLink('https://github.com:4\n43/', LISTS).passes).toBe(false);
    expect(checkLink('  https:\\\\github.com:443\\x', LISTS)).toEqual({ passes: false, reason: 'port', host: 'github.com' });
    expect(checkLink('https://git\thub.com@evil.example/', LISTS)).toEqual({ passes: false, reason: 'userinfo', host: 'evil.example' });
  });

  test('refuses a scheme other than http and https', () => {
    for (const url of ['javascript:alert(1)', 'ftp://github.com/', 'file:///etc/passwd', 'data:text/html,hi', 'mailto:a@github.com']) {
      expect(checkLink(url, LISTS)).toMatchObject({ passes: false, reason: 'scheme' });
    }
  });

  test('refuses what does not parse as an absolute URL', () => {
    expect(checkLink('/relative/path', LISTS)).toEqual({ passes: false, reason: 'unparsable', host: undefined });
    expect(checkLink('https://exa mple.com/', LISTS)).toEqual({ passes: false, reason: 'unparsable', host: undefined });
  });
});

describe('hostIsListed: the entries it ignores', () => {
  test('ignores a wildcard over one label, a mid-host star and an entry that is no host', () => {
    const lists: LinkHostLists = { ...EMPTY, own: ['*.com', 'foo.*.org', '*example.org', 'https://site.example', 'site.example:8080', '   '] };
    expect(hostIsListed('github.com', lists)).toBe(false);
    expect(hostIsListed('foo.bar.org', lists)).toBe(false);
    expect(hostIsListed('example.org', lists)).toBe(false);
    expect(hostIsListed('site.example', lists)).toBe(false);
    // Control: the same lists with one well-formed entry added.
    expect(hostIsListed('site.example', { ...lists, own: [...lists.own, ' site.example '] })).toBe(true);
  });

  test('never lists a shortener', () => {
    for (const shortener of URL_SHORTENER_HOSTS) {
      expect(hostIsListed(shortener, { ...EMPTY, own: [shortener] })).toBe(false);
    }
  });
});

describe('checkRedirectChain', () => {
  test('passes when every hop passes, resolving a relative hop against the one before', () => {
    expect(checkRedirectChain(['https://github.com/a', '/b', 'https://docs.github.com/c'], LISTS)).toEqual({
      passes: true,
      hosts: ['github.com', 'github.com', 'docs.github.com'],
    });
  });

  test('refuses at the first hop whose host fails, with its index', () => {
    expect(checkRedirectChain(['https://github.com/a', 'https://evil.example/', 'https://react.dev/'], LISTS)).toEqual({
      passes: false,
      hop: 1,
      reason: 'unlisted',
      host: 'evil.example',
    });
  });

  test('refuses a listed link whose redirect goes through a shortener or a port', () => {
    expect(checkRedirectChain(['https://github.com/a', 'https://bit.ly/x', 'https://github.com/b'], LISTS)).toMatchObject({
      passes: false,
      hop: 1,
      reason: 'shortener',
    });
    expect(checkRedirectChain(['https://github.com/a', '//github.com:8080/b'], LISTS)).toMatchObject({
      passes: false,
      hop: 1,
      reason: 'port',
    });
  });

  test('refuses a scheme-relative hop to another host', () => {
    expect(checkRedirectChain(['https://github.com/a', '//evil.example/b'], LISTS)).toEqual({
      passes: false,
      hop: 1,
      reason: 'unlisted',
      host: 'evil.example',
    });
  });

  test('refuses a chain whose first hop already fails', () => {
    expect(checkRedirectChain(['https://evil.example/', 'https://github.com/'], LISTS)).toMatchObject({ passes: false, hop: 0 });
  });

  test('refuses a chain with no hops', () => {
    expect(checkRedirectChain([], LISTS)).toEqual({ passes: false, hop: 0, reason: 'no-hops', host: undefined });
  });
});
