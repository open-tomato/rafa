/**
 * The key page's script (`server-login-script.ts`), run as the page
 * serves it: the method, path and body it sends for a create, a grant and
 * a revoke, and for the pause and delete beside them.
 *
 * Every case reads the page from the login routes (`server-login.ts`),
 * takes the script out of it and runs it over a small stand-in document
 * made from the same markup ({@link openPage}), so a control the page
 * renames is a control the script no longer finds. Its `fetch` records
 * what is sent and hands it to the key routes (`server-keys.ts`) over the
 * same `:memory:` store, so a refusal the script shows is the route's own.
 */
import type { HubKeyPick, HubKeyStore } from './identity/key-store.js';
import type { HubLogin } from './login/basic.js';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { openSqliteKeyStore } from './identity/key-store.js';
import { openKeyGrants } from './key-grants.js';
import { openKeyRoutes } from './server-keys.js';
import { LOGIN_ROUTE, openLoginRoutes } from './server-login.js';

const HUB = 'http://hub.test';
const USER = 'ada';
const ALPHA = 'a'.repeat(40);
const BETA = 'b'.repeat(40);
const GRANTS = openKeyGrants([{ id: ALPHA, name: 'alpha' }, { id: BETA, name: 'beta' }]);
const BOTH: readonly HubKeyPick[] = [{ project: ALPHA, level: 'full' }, { project: BETA, level: 'read' }];

/** A login serving every request as {@link USER}. */
const LOGIN: HubLogin = { mode: 'basic', check: () => Promise.resolve({ served: true, user: USER }) };

/** What the script gives a listener: the event's own form, and the call that keeps the browser from sending it. */
interface StandInEvent {
  readonly target: StandInElement;
  readonly preventDefault: () => void;
}

/** One element of the page, as much of it as the script reads. */
interface StandInElement {
  readonly tag: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly dataset: Readonly<Record<string, string>>;
  readonly listeners: Map<string, (event: StandInEvent) => unknown>;
  readonly addEventListener: (type: string, listener: (event: StandInEvent) => unknown) => void;
  /** A form's own controls by name. */
  readonly elements: Record<string, StandInElement>;
  /** A form's own controls that `selector` matches. */
  readonly querySelectorAll: (selector: string) => readonly StandInElement[];
  value: string;
  textContent: string;
  hidden: boolean;
}

/** One request the script sent. */
interface Sent {
  readonly method: string;
  readonly path: string;
  readonly contentType: string | null;
  readonly body: unknown;
}

/** The page, opened: what a person does on it and what it did. */
interface OpenPage {
  readonly sent: readonly Sent[];
  /** Every question the page asked before it sent something. */
  readonly asked: readonly string[];
  readonly reloads: () => number;
  /** The one element `selector` matches, in one of {@link matches}' forms. */
  readonly one: (selector: string) => StandInElement;
  /** Presses the button, or submits the form, `selector` matches, and waits for its listener. */
  readonly act: (selector: string) => Promise<{ readonly prevented: boolean }>;
}

let store: HubKeyStore;

beforeEach(() => {
  store = openSqliteKeyStore({ path: ':memory:' });
});

afterEach(() => {
  store.close();
});

/** Whether `element` is `tag#id`, `tag[attribute]` or `tag[attribute="value"]`, any number of attributes, the tag optional. */
function matches(element: StandInElement, selector: string): boolean {
  const [, tag = '', id, attributes = ''] = /^([a-z]*)(?:#([a-z]+))?((?:\[[^\]]+\])*)$/.exec(selector) ?? [];
  if (tag === '' && id === undefined && attributes === '') throw new Error(`the stand-in document does not read ${selector}`);
  const held = [...attributes.matchAll(/\[([a-z-]+)(?:="([^"]*)")?\]/g)];
  return (tag === '' || element.tag === tag)
    && (id === undefined || element.attributes.id === id)
    && held.every(([, name = '', value]) => value === undefined
      ? name in element.attributes
      : element.attributes[name] === value);
}

/** An element of `tag` holding `attributes`, over the form controls `controls`. */
function standInElement(tag: string, attributes: Readonly<Record<string, string>>, controls: readonly StandInElement[] = []): StandInElement {
  const data = Object.entries(attributes).filter(([name]) => name.startsWith('data-'));
  const listeners: StandInElement['listeners'] = new Map();
  return {
    tag,
    attributes,
    dataset: Object.fromEntries(data.map(([name, value]) => [name.slice('data-'.length), value])),
    listeners,
    addEventListener: (type, listener) => {
      listeners.set(type, listener);
    },
    elements: Object.fromEntries(controls.flatMap((control) => control.attributes.name === undefined
      ? []
      : [[control.attributes.name, control]])),
    querySelectorAll: (selector) => controls.filter((control) => matches(control, selector)),
    value: '',
    textContent: '',
    hidden: 'hidden' in attributes,
  };
}

/** The elements `html` opens, in order, each form holding the controls written inside it. */
function elementsOf(html: string): readonly StandInElement[] {
  const opened = [...html.matchAll(/<([a-z]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)>/g)].map((found) => {
    const [, tag = '', written = ''] = found;
    const attributes = Object.fromEntries([...written.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)].map(([, name = '', value = '']) => [name, value]));
    return { tag, attributes, at: found.index };
  });
  const isControl = (tag: string): boolean => tag === 'select' || tag === 'input';
  const controls = opened.filter(({ tag }) => isControl(tag)).map(({ tag, attributes, at }) => ({ at, element: standInElement(tag, attributes) }));
  return opened.filter(({ tag }) => !isControl(tag)).map(({ tag, attributes, at }) => {
    const end = tag === 'form'
      ? html.indexOf('</form>', at)
      : at;
    return standInElement(tag, attributes, controls.filter((control) => control.at > at && control.at < end).map(({ element }) => element));
  });
}

/** Opens the page over this case's store and runs its script; `confirms` is the person's answer to each question. */
async function openPage(confirms = true): Promise<OpenPage> {
  const log = (): void => undefined;
  const served = await openLoginRoutes({ login: LOGIN, store, grants: GRANTS, log }).serve(new Request(`${HUB}${LOGIN_ROUTE}`));
  const html = await served.response.text();
  const script = /<script nonce="[^"]+">\n([\s\S]*?)\n<\/script>/.exec(html)?.[1];
  if (script === undefined) throw new Error('the page holds no script');

  const keyRoutes = openKeyRoutes({ login: LOGIN, store, grants: GRANTS, log });
  const elements = elementsOf(html);
  const sent: Sent[] = [];
  const asked: string[] = [];
  let reloads = 0;

  const all = (selector: string): readonly StandInElement[] => elements.filter((element) => matches(element, selector));
  const one = (selector: string): StandInElement => {
    const held = all(selector);
    const [found] = held;
    if (found === undefined || held.length > 1) throw new Error(`the page holds ${String(held.length)} of ${selector}`);
    return found;
  };
  const page = {
    document: { getElementById: (id: string) => one(`#${id}`), querySelectorAll: all },
    fetch: async (path: string, init: RequestInit): Promise<Response> => {
      const request = new Request(`${HUB}${path}`, init);
      const body = await request.clone().json() as unknown;
      sent.push({ method: request.method, path, contentType: request.headers.get('content-type'), body });
      return (await keyRoutes.serve(request)).response;
    },
    confirm: (question: string): boolean => {
      asked.push(question);
      return confirms;
    },
    location: { reload: () => {
      reloads += 1;
    } },
  };
  new Function(...Object.keys(page), script)(...Object.values(page));

  const act = async (selector: string): Promise<{ readonly prevented: boolean }> => {
    const target = one(selector);
    const listener = target.listeners.get(target.tag === 'form'
      ? 'submit'
      : 'click');
    if (listener === undefined) throw new Error(`the script listens to nothing on ${selector}`);
    let prevented = false;
    await listener({ target, preventDefault: () => {
      prevented = true;
    } });
    return { prevented };
  };
  return { sent, asked, reloads: () => reloads, one, act };
}

/** Sets the control `name` of the form `selector` matches to `value`. */
function choose(page: OpenPage, selector: string, name: string, value: string): void {
  const control = page.one(selector).elements[name];
  if (control === undefined) throw new Error(`the form ${selector} holds no ${name}`);
  control.value = value;
}

/** Sets the create form's level on `project`. */
function pick(page: OpenPage, project: string, level: string): void {
  const [select] = page.one('form#create').querySelectorAll(`select[data-project="${project}"]`);
  if (select === undefined) throw new Error(`the create form offers no ${project}`);
  select.value = level;
}

/** What every request of the page carries beside its method, path and body. */
const JSON_TYPE = { contentType: 'application/json' };

describe('the create form', () => {
  it('sends POST /v1/keys with the name and the projects picked, none left out, and shows the plain key as text', async () => {
    const page = await openPage();
    choose(page, 'form#create', 'name', 'laptop');
    pick(page, BETA, 'read');
    const { prevented } = await page.act('form#create');

    expect(prevented).toBe(true);
    expect(page.sent).toEqual([{ ...JSON_TYPE, method: 'POST', path: '/v1/keys', body: { name: 'laptop', projects: [{ project: BETA, level: 'read' }] } }]);
    expect(page.one('#plain').textContent).toMatch(/^rafa_[A-Za-z0-9_-]{43}$/);
    expect(page.one('#created').hidden).toBe(false);
    expect(page.one('#said').textContent).toBe('');
    expect(page.reloads()).toBe(0);
    expect((await store.list())[0]?.projects).toEqual([{ project: BETA, level: 'read' }]);
  });

  it('sends every pick, each at its level', async () => {
    const page = await openPage();
    choose(page, 'form#create', 'name', 'laptop');
    pick(page, ALPHA, 'full');
    pick(page, BETA, 'read');
    await page.act('form#create');

    expect(page.sent.map(({ body }) => body)).toEqual([{ name: 'laptop', projects: BOTH }]);
  });

  it('shows the route\'s refusal of a create picking nothing, and no key', async () => {
    const page = await openPage();
    choose(page, 'form#create', 'name', 'laptop');
    await page.act('form#create');

    expect(page.sent.map(({ body }) => body)).toEqual([{ name: 'laptop', projects: [] }]);
    expect(page.one('#said').textContent).toContain('key laptop picks no project');
    expect(page.one('#plain').textContent).toBe('');
    expect(page.one('#created').hidden).toBe(true);
    expect(await store.list()).toEqual([]);
  });
});

describe('a key\'s picks', () => {
  it('sends POST /v1/keys/<name>/projects with the one project and level chosen for a grant, then reloads', async () => {
    await store.create('ci', USER, [{ project: ALPHA, level: 'read' }]);
    await store.create('laptop', USER, [{ project: ALPHA, level: 'read' }]);
    const page = await openPage();
    choose(page, 'form[data-grant="ci"]', 'project', BETA);
    choose(page, 'form[data-grant="ci"]', 'level', 'full');
    const { prevented } = await page.act('form[data-grant="ci"]');

    expect(prevented).toBe(true);
    expect(page.sent).toEqual([{ ...JSON_TYPE, method: 'POST', path: '/v1/keys/ci/projects', body: { project: BETA, level: 'full' } }]);
    expect(page.reloads()).toBe(1);
    expect((await store.list()).map(({ projects }) => projects)).toEqual([
      [{ project: ALPHA, level: 'read' }, { project: BETA, level: 'full' }],
      [{ project: ALPHA, level: 'read' }],
    ]);
  });

  it('sends DELETE /v1/keys/<name>/projects/<project> with {} for a revoke, once confirmed, then reloads', async () => {
    await store.create('ci', USER, BOTH);
    const page = await openPage();
    await page.act(`button[data-action="revoke"][data-project="${ALPHA}"]`);

    expect(page.asked).toEqual(['Remove alpha from the key ci?']);
    expect(page.sent).toEqual([{ ...JSON_TYPE, method: 'DELETE', path: `/v1/keys/ci/projects/${ALPHA}`, body: {} }]);
    expect(page.reloads()).toBe(1);
    expect((await store.list())[0]?.projects).toEqual([{ project: BETA, level: 'read' }]);
  });

  it('sends nothing for a revoke the person does not confirm', async () => {
    await store.create('ci', USER, BOTH);
    const page = await openPage(false);
    await page.act(`button[data-action="revoke"][data-project="${ALPHA}"]`);

    expect(page.asked).toHaveLength(1);
    expect(page.sent).toEqual([]);
    expect(page.reloads()).toBe(0);
  });

  it('removes the pick on every project a key older than the picks holds', async () => {
    await store.create('older', USER, [{ project: '*', level: 'full' }, { project: ALPHA, level: 'full' }]);
    const page = await openPage();
    await page.act('button[data-action="revoke"][data-project="*"]');

    expect(page.asked).toEqual(['Remove every project from the key older?']);
    expect(page.sent.map(({ method, path }) => [method, path])).toEqual([['DELETE', '/v1/keys/older/projects/*']]);
    expect((await store.list())[0]?.projects).toEqual([{ project: ALPHA, level: 'full' }]);
  });

  it('shows the route\'s refusal of a grant and of a revoke, reloading for neither', async () => {
    await store.create('ci', USER, BOTH);
    const page = await openPage();
    await store.delete('ci');

    choose(page, 'form[data-grant="ci"]', 'project', BETA);
    choose(page, 'form[data-grant="ci"]', 'level', 'full');
    await page.act('form[data-grant="ci"]');
    expect(page.one('#said').textContent).toContain('deleted');

    page.one('#said').textContent = '';
    await page.act(`button[data-action="revoke"][data-project="${ALPHA}"]`);
    expect(page.one('#said').textContent).toContain('deleted');
    expect(page.reloads()).toBe(0);
  });
});

describe('the pause and delete buttons', () => {
  it('send POST /v1/keys/<name>/pause and DELETE /v1/keys/<name>, each with {}, asking before the delete alone', async () => {
    await store.create('ci', USER, BOTH);
    const page = await openPage();
    await page.act('button[data-action="pause"]');
    expect(page.asked).toEqual([]);
    await page.act('button[data-action="delete"]');

    expect(page.asked).toEqual(['Delete the key ci? A deleted key is never served again.']);
    expect(page.sent).toEqual([
      { ...JSON_TYPE, method: 'POST', path: '/v1/keys/ci/pause', body: {} },
      { ...JSON_TYPE, method: 'DELETE', path: '/v1/keys/ci', body: {} },
    ]);
    expect(await store.list()).toMatchObject([{ name: 'ci', paused: true, deleted: true }]);
  });
});
