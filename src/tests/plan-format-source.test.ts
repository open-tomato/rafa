/**
 * The dev-planner skill in the rafa tier
 * (`src/bundled/skills/dev-planner/SKILL.md`) is the single source of the
 * plan format: `src/plan-prompt.md` carries only a `{PLAN_FORMAT}` slot,
 * and {@link buildPlanPrompt} (`src/plan.ts`) fills it with the skill's
 * body verbatim. This file pins that invariant three ways, and three more
 * for the reach task, the Measure task and the project copy.
 *
 * ## The source the prompt reads
 *
 * {@link readPlanFormat}, handed `src/` as a checkout run hands it, is
 * held to the tier file's bytes and its path to {@link SKILL_PATH},
 * spelled here, so the reader drifting to another copy (the
 * `.claude/skills` one this repository also carries, or a `SKILL.md`
 * beside the module as the build once wrote) fails a case rather than
 * agreeing with itself. Every other case below reads the same file.
 *
 * ## The restatement check
 *
 * {@link restatedRuleBullets} reads every top-level `* ` bullet out of
 * the skill's body — joining a wrapped bullet's continuation lines into
 * one string first, since a bullet here wraps across a line break the
 * same way the routing table's prose pin does (`routing-table-agents.
 * test.ts`) — and reports which of them, whitespace-normalised, also
 * appear in the RAW template on disk: the file as tracked, never the
 * built prompt, since the built prompt legitimately carries the whole
 * skill once, through the `{PLAN_FORMAT}` slot. A hit means the template
 * restates a rule instead of pointing at the skill that owns it.
 *
 * The live claim is an empty offender list. An always-empty list reads
 * the same whether the check works or has stopped finding anything, so
 * its control plants one real bullet from the skill into a copy of the
 * template and asserts the SAME function reports it.
 *
 * ## The byte-for-byte pin
 *
 * {@link buildPlanPrompt}'s output is asserted to CONTAIN the skill's
 * parser contract section unchanged: the section naming the checklist
 * grammar the loop's own parser reads (`- [ ]` lines, `# Stage:`
 * headings, one atomic action per task, and the rest). Frontmatter
 * stripping happens before this section and trailing-whitespace
 * trimming happens after it, so neither touches these bytes, and the
 * slot substitution itself only ever inserts a value — it never rewrites
 * one (see the doc comment on `buildPlanPrompt` in `src/plan.ts`).
 *
 * ## The reach task rule
 *
 * The skill's "The reach task" section is read for what a plan's reach
 * task must do: search the tracked test files by fixed string with
 * `git grep -l -F`, and carry the minimum string length and the file count
 * the planner measures on its task line. The code-task example under
 * "The closing doc task" is read for the reach task line, indented as the
 * example's other lines and placed before the `docs=repair` line, and the
 * close-out bullets of "Task sizing" for a pointer to the section.
 *
 * ## The Measure task rule
 *
 * The skill's "The Measure task" section, read from the bundled copy and
 * from the project copy, is held to the opening line a Measure task's
 * text carries verbatim, grep pattern and all, to the `Updated blocks:
 * none` line its close-out notes fall back on, and to its place under
 * "Task sizing" ahead of "The reach task".
 *
 * ## The project copy
 *
 * `.claude/skills/dev-planner/SKILL.md`, the copy `.rafa/config.yaml`
 * serves through `tiers.skills.dev-planner: project`, is held equal to the
 * bundled copy once rafa's vendoring header, when one is present, is
 * removed. In this repository it is a symbolic link into the bundled
 * directory, so the two read the same bytes today; the case still names
 * the reach task section in the project copy, and its control plants a
 * header to show the stripping is what lets a vendored copy pass.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'bun:test';

import { VENDORED_HEADER } from '@open-tomato/rafa-inventory/tiers/resolve';

import { buildPlanPrompt, planFormatBody, planFormatPath, readPlanFormat } from '../plan.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SKILL_PATH = 'src/bundled/skills/dev-planner/SKILL.md';
const PROMPT_PATH = 'src/plan-prompt.md';
const PROJECT_SKILL_PATH = '.claude/skills/dev-planner/SKILL.md';

/** The heading of the reach task rule. */
const REACH_HEADING = '### The reach task';

/** The heading of the Measure task rule. */
const MEASURE_HEADING = '### The Measure task';

/** The line a Measure task's text opens with, verbatim. */
const MEASURE_OPENING_LINE = 'List every Updated block of the issue '
  + '(`grep -n \'^\\*\\*Updated \' <spec copy>`), then measure each reading '
  + 'the newest block names.';

/** The heading whose code-task example carries the reach task line. */
const CLOSING_DOC_HEADING = '### The closing doc task';

/** The heading whose bullets point a close-out at the reach task. */
const TASK_SIZING_HEADING = '## Task sizing (session economics)';

/** The reach task line the code-task example carries, without its indent. */
const REACH_TASK_LINE = '- [ ] Run the test files the plan\'s strings and names reach  '
  + '{agent=loop-implementer effort=medium}';

/** The heading naming the section {@link buildPlanPrompt}'s output is pinned against. */
const PARSER_CONTRACT_HEADING = '## Structured plan format (parser contract)';

/** A bullet shorter than this is not distinctive enough to check as a rule. */
const MIN_RULE_LENGTH = 30;

const SKILL_RAW = readFileSync(join(REPO_ROOT, SKILL_PATH), 'utf8');
const PROMPT_RAW = readFileSync(join(REPO_ROOT, PROMPT_PATH), 'utf8');

/** The skill as {@link buildPlanPrompt} inlines it: frontmatter dropped. */
const SKILL_BODY = planFormatBody(SKILL_RAW);

/** Collapses whitespace, so a bullet's own wrap point never breaks a match. */
function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Every top-level `* ` bullet in `body`, each joined from its wrapped
 * continuation lines into one string. A continuation line is anything
 * indented under the bullet that is not itself a new bullet, a blank
 * line, or a heading — the same shape the skill's own bullets wrap in
 * (two-space hanging indent; see the parser contract section itself).
 */
export function extractRuleBullets(body: string): string[] {
  const lines = body.split('\n');
  const bullets: string[] = [];
  let current: string[] = [];
  let inBullet = false;

  for (const line of lines) {
    if (line.startsWith('* ')) {
      if (inBullet) bullets.push(current.join(' '));
      current = [line.slice(2).trim()];
      inBullet = true;
      continue;
    }
    const trimmed = line.trim();
    const isContinuation = inBullet
      && trimmed !== ''
      && /^\s/.test(line)
      && !/^#{1,6}\s/.test(trimmed);
    if (isContinuation) {
      current.push(trimmed);
      continue;
    }
    if (inBullet) {
      bullets.push(current.join(' '));
      current = [];
      inBullet = false;
    }
  }
  if (inBullet) bullets.push(current.join(' '));

  return bullets;
}

/**
 * The skill's rule bullets that also appear, whitespace-normalised, in
 * `promptRaw` — the plan prompt as tracked, never as built. A non-empty
 * result names the template restating a rule the skill already owns.
 */
export function restatedRuleBullets(promptRaw: string, skillBody: string): string[] {
  const normalizedPrompt = normalize(promptRaw);
  const seen = new Set<string>();
  const offenders: string[] = [];

  for (const bullet of extractRuleBullets(skillBody)) {
    const rule = normalize(bullet);
    if (rule.length < MIN_RULE_LENGTH) continue;
    if (seen.has(rule)) continue;
    if (!normalizedPrompt.includes(rule)) continue;
    seen.add(rule);
    offenders.push(rule);
  }

  return offenders;
}

/**
 * One level-2 (`## `) section of `body`: the heading line through the
 * line before the next level-2 heading, or through the end of `body`
 * when there is none. A level-3 (`### `) heading nested under it stays
 * part of the section, matching how the parser contract's own
 * "Plan layout" and "Structured blocks" subsections read as part of it.
 */
export function extractSection(body: string, heading: string): string {
  const lines = body.split('\n');
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) throw new Error(`heading ${JSON.stringify(heading)} not found`);

  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^## /.test(lines[index] ?? '')) {
      end = index;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

/**
 * One section of `body` without its subsections: the heading line
 * through the line before the next `### ` or `## ` heading or `---`
 * rule, or through the end of `body`. A heading line inside a fenced
 * example never ends it, and a `## ` heading's text stops at its first
 * `### ` subsection.
 */
export function extractSubsection(body: string, heading: string): string {
  const lines = body.split('\n');
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) throw new Error(`heading ${JSON.stringify(heading)} not found`);

  let end = lines.length;
  let inFence = false;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (line.startsWith('```')) inFence = !inFence;
    if (inFence) continue;
    if (/^#{2,3} /.test(line) || line.trim() === '---') {
      end = index;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

/** The lines of the first fenced `markdown` example in `section`, fences excluded. */
export function firstMarkdownExample(section: string): string[] {
  const lines = section.split('\n');
  const open = lines.findIndex((line) => /^`{3,}markdown$/.test(line));
  if (open === -1) throw new Error('no markdown example in the section');
  const close = lines.findIndex((line, index) => index > open && /^`{3,}$/.test(line));
  if (close === -1) throw new Error('the markdown example is not closed');
  return lines.slice(open + 1, close);
}

/** `text` with every line of rafa's vendoring header removed. */
export function withoutVendoringHeader(text: string): string {
  return text.split('\n')
    .filter((line) => !VENDORED_HEADER.test(line))
    .join('\n');
}

describe('the plan format\'s source', () => {
  it('is the rafa tier\'s dev-planner skill, read from src as a checkout run reads it', () => {
    const src = join(REPO_ROOT, 'src');

    expect(planFormatPath(src)).toBe(join(REPO_ROOT, SKILL_PATH));
    expect(readPlanFormat(src)).toBe(SKILL_RAW);
  });
});

describe('the plan prompt restates no plan-format rule', () => {
  it('has rule bullets to check against, so an empty offender list is not vacuous', () => {
    expect(extractRuleBullets(SKILL_BODY).length).toBeGreaterThan(10);
  });

  it('carries none of the skill\'s rule bullets in its raw template', () => {
    // This is the regression case: it goes red the moment plan-prompt.md
    // restates, word for word (modulo a line wrap), a rule the skill
    // already states — which is exactly what five contradictions once
    // did before the parser contract moved into the skill.
    expect(restatedRuleBullets(PROMPT_RAW, SKILL_BODY)).toEqual([]);
  });

  it('reports a planted restatement, so the check above is not toothless', () => {
    const [target] = extractRuleBullets(extractSection(SKILL_BODY, PARSER_CONTRACT_HEADING));
    if (target === undefined) throw new Error('no parser-contract bullet to plant');

    const planted = `${PROMPT_RAW}\n\n${target}\n`;
    expect(restatedRuleBullets(planted, SKILL_BODY)).toEqual([normalize(target)]);

    // The control: the unplanted template is what stayed clean above,
    // so the plant — not some drift in the fixture — is what moved.
    expect(restatedRuleBullets(PROMPT_RAW, SKILL_BODY)).toEqual([]);
  });
});

describe('buildPlanPrompt inlines the parser contract section unchanged', () => {
  it('is a real, sizeable section to pin against, not an empty match', () => {
    const section = extractSection(SKILL_BODY, PARSER_CONTRACT_HEADING);
    expect(section.length).toBeGreaterThan(500);
    expect(section).toContain('never nest tasks.');
  });

  it('carries the section byte for byte in the built prompt', () => {
    const section = extractSection(SKILL_BODY, PARSER_CONTRACT_HEADING);
    const prompt = buildPlanPrompt(PROMPT_RAW, SKILL_RAW, 'a spec, for this pin only', 'a-stub', '.rafa/plans');

    expect(prompt).toContain(section);
  });
});

describe('the dev-planner skill states the reach task rule', () => {
  it('searches the tracked test files by fixed string with git grep -l -F', () => {
    const rule = normalize(extractSubsection(SKILL_BODY, REACH_HEADING));

    expect(rule).toContain('`git grep -l -F -- \'<text>\' -- \'*.test.ts\'`');
    expect(rule).toContain('string literals and exported names');
    expect(rule).toContain('diff against `origin/<base>`');
  });

  it('puts the measured minimum length and file count on the task line', () => {
    const rule = normalize(extractSubsection(SKILL_BODY, REACH_HEADING));

    expect(rule).toContain('Its task line carries two values the planner measures');
    expect(rule).toContain('never values fixed in this skill');
    expect(rule).toContain('the minimum string length kept and the most files run');
    expect(rule).toContain('keeping strings of <N> characters or more and running at most <M> files');
  });

  it('places the reach task after the code tasks and before the docs=repair task', () => {
    const rule = normalize(extractSubsection(SKILL_BODY, REACH_HEADING));
    expect(rule).toContain('after its last code task and before its closing `docs=repair` task');

    const example = firstMarkdownExample(extractSubsection(SKILL_BODY, CLOSING_DOC_HEADING));
    const tasks = example.filter((line) => line.trim().startsWith('- [ ]'));
    const reach = tasks.findIndex((line) => line.trim() === REACH_TASK_LINE);
    const repair = tasks.findIndex((line) => line.includes('docs=repair'));

    expect(reach).toBeGreaterThan(0);
    expect(repair).toBe(tasks.length - 1);
    expect(reach).toBe(repair - 1);
  });

  it('indents the reach task line as every other example line', () => {
    const example = firstMarkdownExample(extractSubsection(SKILL_BODY, CLOSING_DOC_HEADING));
    const written = example.filter((line) => line.trim() !== '');

    expect(written).toContain(`  ${REACH_TASK_LINE}`);
    expect(written.filter((line) => !line.startsWith('  ') || line.startsWith('   '))).toEqual([]);
  });

  it('points the close-out bullets of task sizing at the section', () => {
    const bullets = extractRuleBullets(extractSubsection(SKILL_BODY, TASK_SIZING_HEADING))
      .map(normalize)
      .filter((bullet) => bullet.includes('close-out'));

    expect(bullets.length).toBe(2);
    for (const bullet of bullets) expect(bullet).toContain('(see "The reach task" below)');
  });
});

describe('the dev-planner skill states the Measure task rule', () => {
  const projectRaw = readFileSync(join(REPO_ROOT, PROJECT_SKILL_PATH), 'utf8');
  const copies: Array<[string, string]> = [
    [SKILL_PATH, SKILL_BODY],
    [PROJECT_SKILL_PATH, planFormatBody(withoutVendoringHeader(projectRaw))],
  ];

  it.each(copies)('opens the task text with the verbatim line in %s', (_path, body) => {
    const rule = normalize(extractSubsection(body, MEASURE_HEADING));

    expect(rule).toContain(`"${MEASURE_OPENING_LINE}"`);
    expect(MEASURE_OPENING_LINE).toContain('`grep -n \'^\\*\\*Updated \' <spec copy>`');
  });

  it.each(copies)('sends the list or the none line to the close-out notes in %s', (_path, body) => {
    const rule = normalize(extractSubsection(body, MEASURE_HEADING));

    expect(rule).toContain('`Updated blocks: none`');
    expect(rule).toContain('close-out notes beside the measured readings');
    expect(rule).toContain('measured as that block states it');
  });

  it.each(copies)('sits under task sizing, before the reach task, in %s', (_path, body) => {
    const lines = body.split('\n').map((line) => line.trim());
    const sizing = lines.indexOf(TASK_SIZING_HEADING);
    const measure = lines.indexOf(MEASURE_HEADING);
    const reach = lines.indexOf(REACH_HEADING);

    expect(sizing).toBeGreaterThan(-1);
    expect(measure).toBeGreaterThan(sizing);
    expect(reach).toBeGreaterThan(measure);
    expect(lines.slice(sizing + 1, measure).some((line) => /^## /.test(line))).toBe(false);
  });
});

describe('the project copy of the dev-planner skill', () => {
  it('equals the bundled copy past an optional vendoring header', () => {
    const project = readFileSync(join(REPO_ROOT, PROJECT_SKILL_PATH), 'utf8');

    expect(withoutVendoringHeader(project)).toBe(SKILL_RAW);
    expect(project).toContain(`\n${REACH_HEADING}\n`);
  });

  it('strips a planted vendoring header, and only that line', () => {
    const header = '<!-- vendored by rafa from /home/x/.claude/skills/dev-planner/SKILL.md on 2026-11-30 -->';
    const vendored = `${header}\n${SKILL_RAW}`;

    expect(vendored).not.toBe(SKILL_RAW);
    expect(withoutVendoringHeader(vendored)).toBe(SKILL_RAW);
    expect(withoutVendoringHeader(`${SKILL_RAW}x`)).not.toBe(SKILL_RAW);
  });
});
