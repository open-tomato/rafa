/**
 * Whether a link in board text points at a host an agent may follow: the
 * host matcher over the three `trust.linkHosts` lists, with the URL
 * shapes it refuses whatever the lists hold.
 *
 * `./trust.ts` answers who WROTE a piece of board text. A trusted author
 * can still paste a link anywhere, and an agent can fetch it, so the
 * second question is where the text POINTS. This module answers it for
 * one URL ({@link checkLink}) and for the hops of a redirect
 * ({@link checkRedirectChain}); the read-time filter that rewrites the
 * links of a body is built on it and adds no rule of its own
 * (`.rafa/specs/rafa-1635-spec-one-trust-policy.md`).
 *
 * ## The lists
 *
 * {@link LinkHostLists} carries `trust.linkHosts.own`,
 * `trust.linkHosts.wellKnown` and `trust.linkHosts.private`, already
 * resolved by the config layers; this module reads them as one set and
 * does not care which list an entry came from. An entry is either an
 * exact host (`github.com`) or an explicit wildcard (`*.example.org`),
 * which matches any host BELOW `example.org` and never `example.org`
 * itself. There is no implicit wildcard: `github.com` does not match
 * `gist.github.com`.
 *
 * Entries are normalised the way hosts are (below), so an entry written
 * in Unicode matches the punycode form a URL carries. An entry that is
 * no host is ignored rather than refused, since the config layer owns
 * the refusal of a bad value: one with a scheme, path, port, userinfo,
 * whitespace or a percent sign; an IPv6 literal; a `*` anywhere but a
 * leading `*.`; and a wildcard over one label (`*.com`), which would
 * open a whole top-level domain.
 *
 * ## Normalisation
 *
 * A host is compared after lowercasing and IDN-to-punycode conversion,
 * both done by the WHATWG URL parser, and with one trailing dot
 * dropped (`github.com.` is `github.com`). So a lookalike written in
 * another script (`gіthub.com`, with a Cyrillic `і`) reaches the lists
 * as `xn--gthub-n2e.com`, which no list holds, and the verdict carries
 * that punycode form so a person reading the refusal sees the
 * difference the Unicode spelling hides.
 *
 * ## The refusals the lists cannot lift
 *
 * In the order they are checked, a link is refused when:
 *
 *  - it does not parse as a URL (`unparsable`);
 *  - its scheme is not `http:` or `https:` (`scheme`);
 *  - its authority carries userinfo (`userinfo`), even an empty one:
 *    `https://github.com@evil.example/` goes to `evil.example`, and the
 *    part before the `@` exists to make a reader think otherwise;
 *  - its authority names a port (`port`), even the scheme's default one,
 *    which the URL parser drops: the raw text is read for it as well;
 *  - its host is on {@link URL_SHORTENER_HOSTS} or below one of them
 *    (`shortener`), even when a list names it: a shortener's host says
 *    nothing about where the link lands;
 *  - its host is on no list (`unlisted`).
 *
 * ## Redirects
 *
 * A redirect is a new link. {@link checkRedirectChain} takes the link
 * and then each `Location` it was sent to, resolves a relative hop
 * against the hop before it, as a client does, and passes only when
 * every hop passes on its own. The first hop that fails is the
 * verdict, with its index.
 *
 * Every function here is pure: no network, no config read, no clock.
 */

/**
 * The three `trust.linkHosts` lists, as the config layers resolved them.
 * Structurally the `trust.linkHosts` shape of the root config.
 */
export interface LinkHostLists {
  /** `trust.linkHosts.own`: the hosts the project runs. */
  readonly own: readonly string[];
  /** `trust.linkHosts.wellKnown`: documentation hosts. */
  readonly wellKnown: readonly string[];
  /** `trust.linkHosts.private`: hosts no tracked file names. */
  readonly private: readonly string[];
}

/** The three resolved `trust.linkHosts` fields of the root config, as {@link linkHostListsOf} reads them. */
export interface LinkHostSettings {
  readonly trustLinkHostsOwn: readonly string[];
  readonly trustLinkHostsWellKnown: readonly string[];
  readonly trustLinkHostsPrivate: readonly string[];
}

/**
 * The three lists as the config resolved them, under the names this
 * module reads: the one place the resolved field names are spelled for
 * a reader of board text.
 */
export function linkHostListsOf(settings: LinkHostSettings): LinkHostLists {
  return Object.freeze({
    own: settings.trustLinkHostsOwn,
    wellKnown: settings.trustLinkHostsWellKnown,
    private: settings.trustLinkHostsPrivate,
  });
}

/**
 * The URL shorteners refused whatever the lists hold, each matched
 * exactly and as a parent of any host below it. Built in rather than a
 * config key: a project has no reason to shorten this list, and a list
 * a project could empty would be a way to lift the refusal.
 */
export const URL_SHORTENER_HOSTS: readonly string[] = [
  'bit.ly',
  'bitly.com',
  'bl.ink',
  'buff.ly',
  'cutt.ly',
  'goo.gl',
  'is.gd',
  'lnkd.in',
  'ow.ly',
  'rb.gy',
  'rebrand.ly',
  's.id',
  'shorturl.at',
  't.co',
  't.ly',
  'tiny.cc',
  'tinyurl.com',
  'v.gd',
];

/** Why a link was refused, one word per refused shape. */
export type LinkRefusal = 'port' | 'scheme' | 'shortener' | 'unlisted' | 'unparsable' | 'userinfo';

/** A link that passes: its normalised host. */
export interface LinkPass {
  readonly passes: true;
  /** The host, lowercased, in punycode, with no trailing dot. */
  readonly host: string;
}

/** A link that is refused: why, and its normalised host when it had one. */
export interface LinkRefused {
  readonly passes: false;
  readonly reason: LinkRefusal;
  /** The host, normalised as {@link LinkPass.host}; absent when the link did not parse or has none. */
  readonly host: string | undefined;
}

/** The answer of {@link checkLink}. */
export type LinkHostVerdict = LinkPass | LinkRefused;

/** A redirect chain whose every hop passes: each hop's host, in order. */
export interface RedirectPass {
  readonly passes: true;
  readonly hosts: readonly string[];
}

/** A redirect chain refused at its first failing hop, or for having none. */
export interface RedirectRefused {
  readonly passes: false;
  /** The index of the first hop refused; 0 for a chain with no hops. */
  readonly hop: number;
  readonly reason: LinkRefusal | 'no-hops';
  readonly host: string | undefined;
}

/** The answer of {@link checkRedirectChain}. */
export type RedirectVerdict = RedirectPass | RedirectRefused;

/** The two schemes a followed link may carry. */
const ALLOWED_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:']);

/** The characters no host entry may hold: the URL delimiters, `%`, `[` and whitespace. */
const NOT_A_HOST = /[\s#%/:?@[\\\]]/;

/** The prefix of a wildcard entry. */
const WILDCARD_PREFIX = '*.';

/** A text that opens with an http(s) scheme. */
const HTTP_SCHEME = /^https?:/i;

/** A text that opens with two slashes, either way round: a scheme-relative URL. */
const SCHEME_RELATIVE = /^[/\\]{2}/;

/** The slashes the URL parser skips before an http(s) authority. */
const LEADING_SLASHES = /^[/\\]*/;

/** The characters that end an http(s) authority. */
const AUTHORITY_END = /[/?#\\]/;

/** An IPv6 literal at the start of an authority. */
const IPV6_LITERAL = /^\[[^\]]*\]/;

/** The tab and newline characters the URL parser strips from anywhere in its input. */
const STRIPPED_INSIDE = /[\t\n\r]/g;

/** The highest code point the URL parser trims from the start of its input. */
const LAST_TRIMMED_CODE = 0x20;

function dropTrailingDot(host: string): string {
  return host.endsWith('.')
    ? host.slice(0, -1)
    : host;
}

/**
 * Normalise a bare host the way a URL's host is compared: lowercased,
 * converted to punycode, and with one trailing dot dropped. Returns
 * `undefined` for a text that is no bare host — one carrying a scheme,
 * path, port, userinfo, whitespace or percent sign, an IPv6 literal,
 * or nothing the URL parser accepts.
 */
export function normaliseHost(host: string): string | undefined {
  if (host === '' || NOT_A_HOST.test(host)) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(`http://${host}/`);
  } catch {
    return undefined;
  }
  const normalised = dropTrailingDot(parsed.hostname);
  return normalised === ''
    ? undefined
    : normalised;
}

/** Whether a normalised host is a URL shortener or below one. */
export function isShortenerHost(host: string): boolean {
  return URL_SHORTENER_HOSTS.some((shortener) => host === shortener || host.endsWith(`.${shortener}`));
}

/** One list entry, normalised, or `undefined` when it is no host or no usable wildcard. */
interface HostEntry {
  readonly wildcard: boolean;
  readonly host: string;
}

function readEntry(entry: string): HostEntry | undefined {
  const trimmed = entry.trim();
  const wildcard = trimmed.startsWith(WILDCARD_PREFIX);
  const base = wildcard
    ? trimmed.slice(WILDCARD_PREFIX.length)
    : trimmed;
  if (base.includes('*')) {
    return undefined;
  }
  const host = normaliseHost(base);
  if (host === undefined || (wildcard && !host.includes('.'))) {
    return undefined;
  }
  return { wildcard, host };
}

function entryMatches(entry: HostEntry, host: string): boolean {
  return entry.wildcard
    ? host.endsWith(`.${entry.host}`)
    : host === entry.host;
}

/**
 * Whether a normalised host is on one of the three lists, as an exact
 * entry or below a wildcard one. A shortener is never on a list,
 * whatever the lists hold.
 */
export function hostIsListed(host: string, lists: LinkHostLists): boolean {
  if (isShortenerHost(host)) {
    return false;
  }
  return [...lists.own, ...lists.wellKnown, ...lists.private].some((entry) => {
    const read = readEntry(entry);
    return read !== undefined && entryMatches(read, host);
  });
}

/**
 * The authority of a URL's raw text as the URL parser would read it, or
 * `undefined` for a text with none (a relative path). Read for what the
 * parser drops: an empty userinfo and a default port.
 */
function rawAuthority(text: string): string | undefined {
  let start = 0;
  while (start < text.length && text.charCodeAt(start) <= LAST_TRIMMED_CODE) {
    start += 1;
  }
  const cleaned = text.slice(start).replace(STRIPPED_INSIDE, '');
  const scheme = HTTP_SCHEME.exec(cleaned);
  if (scheme === null && !SCHEME_RELATIVE.test(cleaned)) {
    return undefined;
  }
  const afterScheme = cleaned.slice(scheme === null
    ? 0
    : scheme[0].length);
  const rest = afterScheme.replace(LEADING_SLASHES, '');
  const end = rest.search(AUTHORITY_END);
  return end === -1
    ? rest
    : rest.slice(0, end);
}

function refuse(reason: LinkRefusal, host: string | undefined): LinkRefused {
  return { passes: false, reason, host };
}

function hasUserinfo(parsed: URL, authority: string | undefined): boolean {
  return parsed.username !== '' || parsed.password !== '' || (authority?.includes('@') ?? false);
}

function hasPort(parsed: URL, authority: string | undefined): boolean {
  if (parsed.port !== '') {
    return true;
  }
  return authority === undefined
    ? false
    : authority.replace(IPV6_LITERAL, '').includes(':');
}

function parse(text: string, base: URL | undefined): URL | undefined {
  try {
    return new URL(text, base);
  } catch {
    return undefined;
  }
}

/** {@link checkLink} with a base for a relative hop, and the parsed URL for the next one. */
function checkAgainst(
  text: string,
  lists: LinkHostLists,
  base: URL | undefined,
): { readonly verdict: LinkHostVerdict; readonly parsed: URL | undefined } {
  const parsed = parse(text, base);
  if (parsed === undefined) {
    return { verdict: refuse('unparsable', undefined), parsed };
  }
  const host = parsed.hostname === ''
    ? undefined
    : dropTrailingDot(parsed.hostname);
  if (!ALLOWED_SCHEMES.has(parsed.protocol)) {
    return { verdict: refuse('scheme', host), parsed };
  }
  if (host === undefined) {
    return { verdict: refuse('unparsable', host), parsed };
  }
  const authority = rawAuthority(text);
  if (hasUserinfo(parsed, authority)) {
    return { verdict: refuse('userinfo', host), parsed };
  }
  if (hasPort(parsed, authority)) {
    return { verdict: refuse('port', host), parsed };
  }
  if (isShortenerHost(host)) {
    return { verdict: refuse('shortener', host), parsed };
  }
  const verdict: LinkHostVerdict = hostIsListed(host, lists)
    ? { passes: true, host }
    : refuse('unlisted', host);
  return { verdict, parsed };
}

/**
 * Whether one absolute link may be followed: it parses, is http(s),
 * carries no userinfo and no port, is no shortener, and its normalised
 * host is on one of the three lists. A relative link is `unparsable`
 * here; only a redirect hop has a base to resolve against.
 */
export function checkLink(url: string, lists: LinkHostLists): LinkHostVerdict {
  return checkAgainst(url, lists, undefined).verdict;
}

/**
 * Whether a redirect chain may be followed: `hops` is the link and then
 * each `Location` it was sent to, in order. A relative hop resolves
 * against the hop before it. Passes only when every hop passes
 * {@link checkLink}'s rules; otherwise the verdict is the first hop
 * refused, with its index. A chain with no hops is refused: there is
 * nothing to vouch for.
 */
export function checkRedirectChain(hops: readonly string[], lists: LinkHostLists): RedirectVerdict {
  if (hops.length === 0) {
    return { passes: false, hop: 0, reason: 'no-hops', host: undefined };
  }
  const hosts: string[] = [];
  let base: URL | undefined;
  for (const [index, hop] of hops.entries()) {
    const { verdict, parsed } = checkAgainst(hop, lists, base);
    if (!verdict.passes) {
      return { passes: false, hop: index, reason: verdict.reason, host: verdict.host };
    }
    hosts.push(verdict.host);
    base = parsed;
  }
  return { passes: true, hosts };
}
