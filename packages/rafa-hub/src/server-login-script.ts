/**
 * The key page's own script, which `server-login.ts` writes into the page
 * under the answer's nonce. It is plain browser JavaScript, no part of it
 * built from a key, a project or a user: what it sends it reads from the
 * page's controls, whose attributes the page has escaped.
 *
 * It finds these controls, and calls one key route (`server-keys.ts`) for
 * each:
 *
 *   - `form#create`, holding `name` and one `select[data-project]` per
 *     grantable project, its value a level or empty for none: a create
 *     with the projects given a level. The plain key it answers is
 *     written as text.
 *   - `form[data-grant]`, the key's name as its value, holding `project`
 *     and `level`: a grant of that one pick.
 *   - `button[data-action]`, `pause`, `delete` or `revoke`, with the key
 *     as `data-name` and, on a revoke, the project as `data-project` and
 *     what the page shows it as in `data-shown`. A delete and a revoke
 *     ask first.
 *
 * A refusal is written as text into `#said`; a change that is served
 * reloads the page, whose list then shows it.
 *
 * @module
 */

/** The script's text, holding no closing `script` tag. */
export const KEY_PAGE_SCRIPT: string = `
const said = document.getElementById('said');
const send = async (method, path, body) => {
  const response = await fetch(path, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return response.json().catch(() => ({ success: false, error: 'The hub answered ' + response.status + '.' }));
};
const change = async (method, path, body) => {
  const answer = await send(method, path, body);
  if (!answer.success) { said.textContent = answer.error; return; }
  location.reload();
};
const keyPath = (name) => '/v1/keys/' + encodeURIComponent(name);

document.getElementById('create').addEventListener('submit', async (event) => {
  event.preventDefault();
  said.textContent = '';
  const projects = [...event.target.querySelectorAll('select[data-project]')]
    .filter((select) => select.value !== '')
    .map((select) => ({ project: select.dataset.project, level: select.value }));
  const answer = await send('POST', '/v1/keys', { name: event.target.elements.name.value, projects });
  if (!answer.success) { said.textContent = answer.error; return; }
  document.getElementById('plain').textContent = answer.data.plain;
  document.getElementById('created').hidden = false;
});

for (const form of document.querySelectorAll('form[data-grant]')) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const { project, level } = form.elements;
    await change('POST', keyPath(form.dataset.grant) + '/projects', { project: project.value, level: level.value });
  });
}

const actions = {
  pause: async ({ name }) => change('POST', keyPath(name) + '/pause', {}),
  delete: async ({ name }) => {
    if (!confirm('Delete the key ' + name + '? A deleted key is never served again.')) return;
    await change('DELETE', keyPath(name), {});
  },
  revoke: async ({ name, project, shown }) => {
    if (!confirm('Remove ' + shown + ' from the key ' + name + '?')) return;
    await change('DELETE', keyPath(name) + '/projects/' + encodeURIComponent(project), {});
  },
};
for (const button of document.querySelectorAll('button[data-action]')) {
  button.addEventListener('click', () => actions[button.dataset.action](button.dataset));
}
`.trim();
