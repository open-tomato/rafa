import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { describeRegistry } from '@open-tomato/rafa/cli/describe';
import { PR_SHOW_JSON_FIELDS } from '@open-tomato/rafa-pr/commands/pr/declarations';

import { CORE_REGISTRY } from '../../src/commands/index';

import {
  BOARD_TEXT_FIELDS,
  boardCommandsOf,
  gatedReadLine,
  judgeBoardRead,
} from './rafa-hookify/files/board-read-rules';
import {
  commandsOf,
  ISSUE_CREATE_FLAGS,
  ISSUE_CREATE_TYPES,
  issueCreateOptionsOf,
  jsonFieldsOf,
  judgeLine,
  mapIssueCreate,
  PR_SHOW_ANSWERED_FIELDS,
  repoFlagOf,
  repoOf,
  reportOffer,
} from './rafa-hookify/files/rafa-tooling-hook';

const HOOK = `${import.meta.dir}/rafa-hookify/files/rafa-tooling-hook.ts`;

describe('commandsOf', () => {
  test('splits a line on its separators and drops env assignments', () => {
    expect(commandsOf('cd x && FOO=1 rafa pr show 4 | tail -5')).toEqual([
      ['cd', 'x'],
      ['rafa', 'pr', 'show', '4'],
      ['tail', '-5'],
    ]);
  });

  test('blanks quoted text so a separator inside a body does not split', () => {
    expect(commandsOf('rafa issue comment 3 --body="a; gh pr merge 4"')).toEqual([
      ['rafa', 'issue', 'comment', '3', '--body=""'],
    ]);
  });
});

describe('judgeLine: rafa commands the user runs', () => {
  test.each([
    'rafa pr merge 442 --skip-checks',
    'rafa pr merge 442 --yes --skip-checks',
    'rafa release tag',
    'rafa self-update',
    'rafa loop start --plan=.rafa/plans/PLAN-x.md',
    'rafa issue ready 57 --no-hint </dev/null',
    'rafa cleanup',
    'rafa next --roadmap',
    'rafa next --yes=sync,merge',
    '~/.rafa/bin/rafa pr merge 4',
    'cd ../rafa && rafa release tag',
  ])('denies %s with a hand-over', (line) => {
    const verdict = judgeLine(line);
    expect(verdict?.decision).toBe('deny');
    expect(verdict?.reason).toContain('the user\'s to run');
  });
});

describe('judgeLine: rafa commands an agent runs', () => {
  test.each([
    'rafa pr show 442',
    'rafa pr current --output=json',
    'rafa issue list --type=bug',
    'rafa issue move 12 done',
    'rafa next --dry-run',
    'rafa next --yes=sync,wait,unblock',
    'rafa cleanup --dry-run',
    'rafa plan create --next --dry-run',
    'rafa loop list',
    'grep -rn "rafa pr merge" src',
  ])('lets %s through', (line) => {
    expect(judgeLine(line)).toBeNull();
  });

  test.each(['rafa plan create --issue=20', 'rafa pr triage 41', 'rafa epic close 40'])('asks before %s, which spends a session', (line) => {
    expect(judgeLine(line)?.decision).toBe('ask');
  });
});

describe('judgeLine: gh commands rafa replaces', () => {
  test.each([
    ['gh pr checks 442', 'rafa pr show 442'],
    ['gh pr view 442 --json state,statusCheckRollup', 'rafa pr show 442'],
    ['gh pr view', 'rafa pr current'],
    ['gh pr view 41 --web', 'rafa pr view 41'],
    ['gh pr checks 41 --watch', 'rafa pr wait 41'],
    ['gh pr list', 'rafa pr list'],
    ['gh issue view #12', 'rafa issue show 12'],
    ['gh issue close 374 --comment "shipped"', 'rafa issue move 374 done'],
    ['gh issue comment 12 --body x', 'rafa issue comment 12'],
  ])('denies %s and names %s', (line, rafa) => {
    const verdict = judgeLine(line);
    expect(verdict?.decision).toBe('deny');
    expect(verdict?.reason).toContain(rafa);
  });

  test('hands gh pr merge over as the rafa line', () => {
    expect(judgeLine('gh pr merge 41 --squash --delete-branch')?.reason).toContain('`rafa pr merge 41` is the user\'s to run');
  });

  test.each(['gh pr list --state open', 'gh pr list --json number'])('denies %s, which rafa pr list answers', (line) => {
    expect(judgeLine(line)?.reason).toContain('rafa pr list');
  });

  test.each([
    'gh pr create --fill',
    'gh pr checkout 41',
    'gh run view 9 --log',
    'gh api repos/x/y',
    'gh auth status',
    'gh pr list --head feat/x --state all --json number',
    'gh pr list --state merged',
    'gh pr list -s closed',
    'gh pr list --author @me',
  ])('lets %s through', (line) => {
    expect(judgeLine(line)).toBeNull();
  });
});

describe('issueCreateOptionsOf', () => {
  test.each([
    [['--title', 'x', '--body-file=spec.md'], [{ flag: '--title', value: 'x' }, { flag: '--body-file', value: 'spec.md' }]],
    [['-t', 'x', '-lbug', '-F', '-'], [{ flag: '--title', value: 'x' }, { flag: '--label', value: 'bug' }, { flag: '--body-file', value: '-' }]],
    [['--web', 'stray'], [{ flag: '--web', value: undefined }, { flag: '', value: 'stray' }]],
    [['--title', '--web'], [{ flag: '--title', value: undefined }, { flag: '--web', value: undefined }]],
  ])('reads %p as %p', (words, options) => {
    expect(issueCreateOptionsOf(words)).toEqual(options);
  });
});

describe('judgeLine: gh issue create', () => {
  const denied = (line: string): string => {
    const verdict = judgeLine(line);
    expect(verdict?.decision).toBe('deny');
    return verdict?.reason ?? '';
  };

  test('denies a spec filed from a body file, naming the translated line', () => {
    expect(denied('gh issue create --label type:spec --body-file spec.md')).toContain('run `rafa issue create --type=spec --body-file=spec.md` in place of `gh issue create --label type:spec --body-file spec.md`');
  });

  test('maps comma-joined labels, each one, in the line\'s order', () => {
    expect(denied('gh issue create --title x --label type:bug,module:cli,priority:high')).toContain('`rafa issue create --title=x --type=bug --module=cli --priority=high`');
  });

  test('says what else a bug or debt report needs, and nothing of it for another type', () => {
    const note = 'A bug or debt report is filed from a bug\'s fields: add `--action`, `--cause` and `--reproduce`';
    expect(denied('gh issue create --title x --label type:bug,module:cli')).toContain(note);
    expect(denied('gh issue create --title x --label type:debt,module:cli-gap')).toContain('`rafa issue create --title=x --type=debt --module=cli-gap`');
    expect(denied('gh issue create --title x --label type:debt,module:cli-gap')).toContain(note);
    expect(denied('gh issue create --title x --label type:spec')).not.toContain(note);
  });

  test('maps short flags onto their long rafa flags', () => {
    expect(denied('gh issue create -t x -l type:spec -lmodule:hook -F spec.md')).toContain('`rafa issue create --title=x --type=spec --module=hook --body-file=spec.md`');
  });

  test('maps -b and a body read from standard input', () => {
    expect(denied('gh issue create -t x -b y')).toContain('`rafa issue create --title=x --body=y`');
    expect(denied('cat spec.md | gh issue create -t x -F -')).toContain('`rafa issue create --title=x --body-file=-`');
  });

  test('shows a quoted value it cannot read as an ellipsis', () => {
    expect(denied('gh issue create --title "Gap in the hook" --body="a; b"')).toContain('`rafa issue create --title="…" --body="…"`');
  });

  test('leaves spec:blocked to rafa on a spec with a body file, and says so', () => {
    const reason = denied('gh issue create -t x --label type:spec --label spec:blocked --body-file spec.md');
    expect(reason).toContain('`rafa issue create --title=x --type=spec --body-file=spec.md`');
    expect(reason).toContain('Leave `spec:blocked` off');
  });

  test('says rafa needs a title when the line leaves it out', () => {
    expect(denied('gh issue create --label type:spec --body-file spec.md')).toContain('needs a `--title`');
    expect(denied('gh issue create -t x')).not.toContain('needs a `--title`');
  });

  test('drops -R naming the project\'s own repository', () => {
    const verdict = judgeLine('gh issue create -R open-tomato/rafa -t x', 'open-tomato/rafa');
    expect(verdict?.decision).toBe('deny');
    expect(verdict?.reason).toContain('`rafa issue create --title=x`');
  });

  test('lets an epic: label through, naming it and ending with the report offer', () => {
    const verdict = judgeLine('gh issue create -t x --label type:spec,epic:backlog-fixes --body-file spec.md');
    expect(verdict?.decision).toBe('let-through');
    expect(verdict?.reason).toContain('`rafa issue create` has no flag for epic: label.');
    expect(verdict?.reason).not.toContain('in place of');
    expect(verdict?.reason.endsWith(reportOffer('rafa issue create', ['epic: label']))).toBe(true);
  });

  test.each([
    ['gh issue create -t x --assignee @me', ['--assignee']],
    ['gh issue create -t x -a @me -w', ['--assignee', '--web']],
    ['gh issue create -t x --label bug', ['bug label']],
    ['gh issue create -t x --label type:feature', ['type:feature label']],
    ['gh issue create -t x --label priority:p1', ['priority:p1 label']],
    ['gh issue create -t x --label spec:blocked --body-file spec.md', ['spec:blocked label']],
    ['gh issue create -t x --label type:spec,spec:blocked --body y', ['spec:blocked label']],
    ['gh issue create -t x stray', ['argument stray']],
  ])('lets %s through, naming %p', (line, unmapped) => {
    const verdict = judgeLine(line);
    expect(verdict?.decision).toBe('let-through');
    expect(verdict?.reason).toContain(`has no flag for ${unmapped.join(', ')}.`);
  });

  test('lets a quoted label through, which it cannot read', () => {
    const verdict = judgeLine('gh issue create -t x --label "type:spec"');
    expect(verdict?.decision).toBe('let-through');
    expect(verdict?.reason).toContain('cannot read a quoted --label');
    expect(verdict?.reason).toContain('--action="issue create" --summary="has no <flag or field>"');
  });

  test('lets two types through, since rafa takes one', () => {
    const verdict = judgeLine('gh issue create -t x -l type:spec -l type:bug');
    expect(verdict?.decision).toBe('let-through');
    expect(verdict?.reason).toContain('asks --type for two values');
  });

  test('takes a label repeated with the same value once', () => {
    expect(mapIssueCreate(['-l', 'type:spec', '-l', 'type:spec,module:x']).flags).toEqual(['--type=spec', '--module=x']);
  });

  test('maps every type and priority rafa takes', () => {
    for (const type of ['code', 'bug', 'spike', 'adr', 'chore', 'package-api', 'epic', 'spec']) {
      expect(mapIssueCreate(['-l', `type:${type}`]).flags).toEqual([`--type=${type}`]);
    }
    for (const priority of ['urgent', 'high', 'medium', 'low']) {
      expect(mapIssueCreate(['-l', `priority:${priority}`]).flags).toEqual([`--priority=${priority}`]);
    }
  });
});

describe('repoOf and repoFlagOf', () => {
  test.each([
    ['open-tomato/rafa', 'open-tomato/rafa'],
    ['Open-Tomato/Rafa', 'open-tomato/rafa'],
    ['github.com/open-tomato/rafa', 'open-tomato/rafa'],
    ['git@github.com:open-tomato/rafa.git', 'open-tomato/rafa'],
    ['https://github.com/open-tomato/rafa.git\n', 'open-tomato/rafa'],
    ['ssh://git@github.com/open-tomato/rafa', 'open-tomato/rafa'],
  ])('reads %s as %s', (named, repo) => {
    expect(repoOf(named)).toBe(repo);
  });

  test.each(['rafa', '', '""'])('reads %p as no repository', (named) => {
    expect(repoOf(named)).toBeNull();
  });

  test.each([
    [['issue', 'list', '-R', 'a/b'], 'a/b'],
    [['issue', 'list', '-Ra/b'], 'a/b'],
    [['pr', 'view', '3', '--repo', 'a/b'], 'a/b'],
    [['pr', 'view', '3', '--repo=a/b'], 'a/b'],
    [['pr', 'view', '3'], undefined],
  ])('finds the repository in %p', (words, repo) => {
    expect(repoFlagOf(words)).toBe(repo);
  });
});

describe('judgeLine: gh naming a repository', () => {
  const OWN = 'open-tomato/rafa';

  test.each([
    'gh issue list -R other/repo',
    'gh issue view 12 --repo other/repo',
    'gh issue create -Rother/repo --title x',
    'gh pr view 3 --repo other/repo',
    'gh pr checks 3 --repo=github.com/other/repo',
    'gh pr list -R other/repo',
    'gh pr merge 3 -R other/repo',
  ])('lets %s through, which rafa cannot answer', (line) => {
    expect(judgeLine(line, OWN)).toBeNull();
  });

  test.each([
    ['gh issue list -R open-tomato/rafa', 'rafa issue list'],
    ['gh issue view 12 --repo Open-Tomato/Rafa', 'rafa issue show 12'],
    ['gh pr view 3 --repo=github.com/open-tomato/rafa', 'rafa pr show 3'],
    ['gh pr checks 3 -Ropen-tomato/rafa', 'rafa pr show 3'],
  ])('denies %s, naming the project\'s own repository, with %s', (line, rafa) => {
    const verdict = judgeLine(line, OWN);
    expect(verdict?.decision).toBe('deny');
    expect(verdict?.reason).toContain(rafa);
  });

  test('hands gh pr merge on the project\'s own repository over', () => {
    expect(judgeLine('gh pr merge 41 -R open-tomato/rafa', OWN)?.reason).toContain('`rafa pr merge 41` is the user\'s to run');
  });

  test('denies a gh line naming no repository with the project\'s repository known', () => {
    expect(judgeLine('gh issue list', OWN)?.reason).toContain('rafa issue list');
  });

  test('denies a gh line naming no repository with the project\'s repository unread', () => {
    expect(judgeLine('gh pr view 3', null)?.reason).toContain('rafa pr show 3');
  });

  test('lets a named repository through when the project\'s repository is unread', () => {
    expect(judgeLine('gh issue list -R open-tomato/rafa', null)).toBeNull();
  });

  test('lets a repository named in quotes through, its name unreadable', () => {
    expect(judgeLine('gh issue list --repo "open-tomato/rafa"', OWN)).toBeNull();
  });
});

describe('jsonFieldsOf', () => {
  test.each([
    [['pr', 'view', '41', '--json', 'state,closingIssuesReferences'], ['state', 'closingIssuesReferences']],
    [['pr', 'view', '41', '--json=number,title'], ['number', 'title']],
    [['pr', 'view', '41', '--json', '""'], []],
    [['pr', 'view', '41', '--json'], []],
    [['pr', 'view', '41', '--json', '--jq', '.state'], []],
    [['pr', 'view', '41'], undefined],
  ])('reads %p as %p', (words, fields) => {
    expect(jsonFieldsOf(words)).toEqual(fields);
  });
});

describe('judgeLine: gh pr view --json', () => {
  test.each([
    ['gh pr view 41 --json closingIssuesReferences', 'rafa pr show 41'],
    ['gh pr view 41 --json=number,closingIssuesReferences,statusCheckRollup', 'rafa pr show 41'],
    ['gh pr view 41 --json state --jq .state', 'rafa pr show 41'],
    ['gh pr view --json headRefName,url', 'rafa pr show --output=json'],
  ])('denies %s, every field answered, naming %s', (line, rafa) => {
    const verdict = judgeLine(line);
    expect(verdict?.decision).toBe('deny');
    expect(verdict?.reason).toContain(rafa);
  });

  test('denies a line asking for every field in the table', () => {
    expect(judgeLine(`gh pr view 41 --json ${PR_SHOW_ANSWERED_FIELDS.join(',')}`)?.decision).toBe('deny');
  });

  test('lets a field rafa pr show lacks through, naming it and ending with the report offer', () => {
    const verdict = judgeLine('gh pr view 41 --json someFieldRafaLacks');
    expect(verdict?.decision).toBe('let-through');
    expect(verdict?.reason).toContain('does not answer the --json field someFieldRafaLacks.');
    expect(verdict?.reason).toContain('rafa issue list --module=cli-gap --search="pr show someFieldRafaLacks"');
    expect(verdict?.reason).toContain('rafa issue create --type=bug --module=cli-gap --action="pr show" --summary="has no someFieldRafaLacks" --cause=cli:new-context --reproduce="<the gh line>"');
    expect(verdict?.reason).toContain('rafa issue create --type=debt --module=cli-gap --action="pr show" --summary="has no someFieldRafaLacks" --cause=cli:new-context --reproduce="<the gh line>"');
    expect(verdict?.reason.endsWith(reportOffer('rafa pr show', ['someFieldRafaLacks']))).toBe(true);
  });

  test('names only the fields rafa pr show lacks among several', () => {
    const reason = judgeLine('gh pr view 41 --json number,isDraft,milestone')?.reason ?? '';
    expect(reason).toContain('the --json fields isDraft, milestone.');
    expect(reason).not.toContain('fields number');
    expect(reason).toContain('once for each one named');
    expect(reason.endsWith(reportOffer('rafa pr show', ['isDraft', 'milestone']))).toBe(true);
  });

  test('lets a quoted field list through, which it cannot read', () => {
    const verdict = judgeLine('gh pr view 41 --json "closingIssuesReferences"');
    expect(verdict?.decision).toBe('let-through');
    expect(verdict?.reason).toContain('cannot read the --json fields');
    expect(verdict?.reason).toContain('rafa issue list --module=cli-gap');
  });

  test('keeps the deny for gh pr view with no --json', () => {
    expect(judgeLine('gh pr view 41')?.decision).toBe('deny');
  });

  test('lets the line through on another repository before reading its fields', () => {
    expect(judgeLine('gh pr view 41 --json someFieldRafaLacks -R other/repo', 'open-tomato/rafa')).toBeNull();
  });
});

describe('boardCommandsOf', () => {
  test('keeps quoted text as one word with its quotes dropped', () => {
    expect(boardCommandsOf('gh api graphql -f query=\'{ a { comments } }\' --json "body,title"')).toEqual([
      ['gh', 'api', 'graphql', '-f', 'query={ a { comments } }', '--json', 'body,title'],
    ]);
  });

  test('splits on separators outside quotes only, and drops env assignments', () => {
    expect(boardCommandsOf('FOO=1 rafa issue comment 3 --body="a; gh issue view 4 --comments" && gh pr view 5 -c | tail')).toEqual([
      ['rafa', 'issue', 'comment', '3', '--body=a; gh issue view 4 --comments'],
      ['gh', 'pr', 'view', '5', '-c'],
      ['tail'],
    ]);
  });
});

describe('judgeLine: board reads past the comment gate', () => {
  const OWN = 'open-tomato/rafa';
  const GRAPHQL = 'gh api graphql -f query=\'{ repository(owner: "a", name: "b") { issue(number: 1) { comments(first: 5) { nodes { body } } } } }\'';

  test.each([
    ['gh issue view 202 --comments', 'rafa issue show 202 --comments'],
    ['gh issue view #202 -c', 'rafa issue show 202 --comments'],
    ['gh issue view --comments', 'rafa issue show <n> --comments'],
    ['gh pr view 41 --comments', 'rafa pr show 41 --comments'],
    ['gh pr view --comments', 'rafa pr show --comments'],
    ['gh issue view 202 --json title,body', 'rafa issue show 202 --comments'],
    ['gh issue view 202 --json "comments"', 'rafa issue show 202 --comments'],
    ['gh issue list --json number,body', 'rafa issue show <n> --comments'],
    ['gh pr view 41 --json reviews', 'rafa pr show 41 --comments'],
    ['gh pr view 41 --json=number,comments', 'rafa pr show 41 --comments'],
    ['gh pr view 41 --json body --jq .body', 'rafa pr show 41 --body'],
    ['gh pr view --json "title,body"', 'rafa pr show --body'],
    ['gh pr view 41 --json body,reviews', 'rafa pr show 41 --body --comments'],
    ['gh pr view 41 --comments --json body', 'rafa pr show 41 --body --comments'],
    ['gh issue view 202 --comments -R open-tomato/rafa', 'rafa issue show 202 --comments'],
    ['gh api repos/{owner}/{repo}/issues/202/comments', 'rafa issue show 202 --comments'],
    ['gh api /repos/open-tomato/rafa/pulls/41/reviews/', 'rafa pr show 41 --comments'],
    ['gh api --paginate -H "Accept: application/json" repos/:owner/:repo/pulls/41/comments', 'rafa pr show 41 --comments'],
    ['gh api https://api.github.com/repos/open-tomato/rafa/issues/5/comments?per_page=100', 'rafa issue show 5 --comments'],
    ['gh api repos/Open-Tomato/Rafa/issues/comments/123', 'rafa pr show <n> --comments'],
    ['cd x && gh api repos/open-tomato/rafa/issues/7/comments | jq .', 'rafa issue show 7 --comments'],
    [GRAPHQL, 'rafa issue show <n> --comments'],
    ['gh api graphql -F query="{ node(id: 1) { ... on PullRequest { reviews(first: 1) { totalCount } } } }"', 'rafa pr show <n> --comments'],
  ])('denies %s, naming %s', (line, rafa) => {
    const verdict = judgeLine(line, OWN);
    expect(verdict?.decision).toBe('deny');
    expect(verdict?.reason).toContain(`\`${rafa}\``);
    expect(verdict?.reason).toContain('past rafa\'s comment gate');
    expect(verdict?.reason).toContain('Do not retry the read another way');
  });

  test('names the -R line for another repository in a GraphQL refusal', () => {
    expect(judgeLine(GRAPHQL, OWN)?.reason).toContain('`gh issue view <n> -R <owner>/<repo> --comments`');
  });

  test('names the fields asked that hold board text, and no other', () => {
    const reason = judgeLine('gh issue view 3 --json title,body,comments', OWN)?.reason ?? '';
    expect(reason).toContain('The --json list asks for body, comments, which hold board text');
    expect(reason).not.toContain('asks for title');
  });

  test.each([
    'gh issue view 202 --comments -R other/repo',
    'gh issue view 202 -c --repo=github.com/other/repo',
    'gh pr view 41 --comments --repo other/repo',
    'gh issue view 202 --json body -R other/repo',
    'gh pr view 41 --json reviews,comments -Rother/repo',
    'gh api repos/other/repo/issues/1/comments',
    'gh api repos/open-tomato/rafa/issues/202',
    'gh api repos/open-tomato/rafa/pulls/41/files',
    'gh api graphql -f query=\'{ viewer { login } }\'',
    'rafa issue comment 3 --body="see gh issue view 4 --comments; gh api x/comments"',
    'rafa issue show 202 --comments',
    'echo gh issue view 202 --comments',
  ])('lets %s through', (line) => {
    expect(judgeLine(line, OWN)).toBeNull();
  });

  test('keeps the plain deny for a view asking for no board text', () => {
    expect(judgeLine('gh issue view 202', OWN)?.reason).toContain('`rafa issue show 202`');
    expect(judgeLine('gh issue view 202', OWN)?.reason).not.toContain('comment gate');
    expect(judgeLine('gh pr view 41 --json title,state', OWN)?.reason).not.toContain('comment gate');
  });

  test('counts a gh api path naming a repository as another one when the project\'s repository is unread', () => {
    expect(judgeLine('gh api repos/open-tomato/rafa/issues/1/comments', null)).toBeNull();
    expect(judgeLine('gh api repos/{owner}/{repo}/issues/1/comments', null)?.decision).toBe('deny');
  });

  test('judgeBoardRead leaves a gh issue or gh pr line to the caller\'s repository judge', () => {
    const words = ['issue', 'view', '202', '--comments'];
    expect(judgeBoardRead(words, OWN, () => true)).toBeNull();
    expect(judgeBoardRead(words, OWN, () => false)?.decision).toBe('deny');
  });

  test('refuses each board text field on its own', () => {
    expect(BOARD_TEXT_FIELDS).toEqual(['body', 'comments', 'reviews']);
    for (const field of BOARD_TEXT_FIELDS) {
      expect(judgeLine(`gh issue view 9 --json ${field}`, OWN)?.reason).toContain(`\`${gatedReadLine('issue', '9')}\``);
    }
  });

  test.each([
    ['gh pr view 41 --json body', 'rafa pr show 41 --body', ['body']],
    ['gh api repos/open-tomato/rafa/pulls/41/comments', 'rafa pr show 41 --comments', ['comments']],
  ])('refuses %s naming %s, each of whose flags pr show declares', (line, rafa, named) => {
    const verdict = judgeLine(line, OWN);
    expect(verdict?.decision).toBe('deny');
    expect(verdict?.reason).toContain(`\`${rafa}\``);
    const show = describeRegistry(CORE_REGISTRY, '0.0.0').subjects
      .find((held) => held.name === 'pr')?.actions.find((action) => action.name === 'show');
    const declared = (show?.flags ?? []).map((flag) => flag.name);
    for (const flag of named) expect(declared).toContain(flag);
    expect(rafa.split(' ').filter((word) => word.startsWith('--'))).toEqual(named.map((flag) => `--${flag}`));
  });

  test('every gated read line it names is a rafa show line declaring --comments', () => {
    const document = describeRegistry(CORE_REGISTRY, '0.0.0');
    for (const subject of ['issue', 'pr'] as const) {
      const show = document.subjects.find((held) => held.name === subject)?.actions.find((action) => action.name === 'show');
      expect((show?.flags ?? []).map((flag) => flag.name), subject).toContain('comments');
      expect(gatedReadLine(subject, '1')).toBe(`rafa ${subject} show 1 --comments`);
    }
  });
});

describe('reportOffer', () => {
  test('names the duplicate search, the ask-once rule and the breaking question before both report lines', () => {
    const offer = reportOffer('rafa issue create', ['--epic']);
    const search = offer.indexOf('rafa issue list --module=cli-gap --search="issue create --epic"');
    const ask = offer.indexOf('ask the person once');
    const question = offer.indexOf('does the missing line make something break, beyond a step done by hand?');
    const fields = '--module=cli-gap --action="issue create" --summary="has no --epic" --cause=cli:new-context --reproduce="<the gh line>" --body=';
    const bug = offer.indexOf(`If it breaks, run \`rafa issue create --type=bug ${fields}`);
    const debt = offer.indexOf(`if not, run \`rafa issue create --type=debt ${fields}`);
    expect(search).toBeGreaterThan(-1);
    expect(ask).toBeGreaterThan(search);
    expect(question).toBeGreaterThan(ask);
    expect(bug).toBeGreaterThan(question);
    expect(debt).toBeGreaterThan(bug);
  });

  test('keeps the search free of a --type, so it finds a report of either type', () => {
    const search = /`(rafa issue list [^`]+)`/.exec(reportOffer('rafa pr show', ['x']))?.[1] ?? '';
    expect(search).toBe('rafa issue list --module=cli-gap --search="pr show x"');
  });

  test('carries a placeholder when no single gap is named', () => {
    expect(reportOffer('rafa pr show', [])).toContain('--action="pr show" --summary="has no <flag or field>"');
  });
});

describe('the hook process', () => {
  const run = async (input: string, cwd?: string): Promise<string> => {
    const env = { ...process.env };
    delete env.CLAUDE_PROJECT_DIR;
    const proc = Bun.spawn(['bun', HOOK], { stdin: new Blob([input]), stdout: 'pipe', stderr: 'pipe', cwd, env });
    const out = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    return out;
  };

  test('prints a PreToolUse deny for a gh command rafa replaces', async () => {
    const out = JSON.parse(await run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh pr checks 442' } })));
    expect(out.hookSpecificOutput.hookEventName).toBe('PreToolUse');
    expect(out.hookSpecificOutput.permissionDecision).toBe('deny');
  });

  test('prints a let-through as additionalContext with no permission decision', async () => {
    const out = JSON.parse(await run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh pr view 41 --json someFieldRafaLacks' } })));
    expect(out.hookSpecificOutput.hookEventName).toBe('PreToolUse');
    expect(out.hookSpecificOutput.permissionDecision).toBeUndefined();
    expect(out.hookSpecificOutput.permissionDecisionReason).toBeUndefined();
    expect(out.hookSpecificOutput.additionalContext).toContain('someFieldRafaLacks');
    expect(out.hookSpecificOutput.additionalContext).toContain('rafa issue list --module=cli-gap');
  });

  test('prints the translated rafa line for a gh issue create that maps', async () => {
    const out = JSON.parse(await run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh issue create --label type:spec --body-file spec.md' } })));
    expect(out.hookSpecificOutput.permissionDecision).toBe('deny');
    expect(out.hookSpecificOutput.permissionDecisionReason).toContain('rafa issue create --type=spec --body-file=spec.md');
  });

  test('prints a PreToolUse deny for gh issue view --comments, naming the gated rafa line', async () => {
    const out = JSON.parse(await run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh issue view 202 --comments' } })));
    expect(out.hookSpecificOutput.permissionDecision).toBe('deny');
    expect(out.hookSpecificOutput.permissionDecisionReason).toContain('`rafa issue show 202 --comments`');
  });

  test('prints nothing for a command it lets through', async () => {
    expect(await run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'rafa pr show 442' } }))).toBe('');
  });

  test('prints nothing for input that is not JSON, and still exits 0', async () => {
    expect(await run('not json')).toBe('');
  });

  describe('with the project\'s repository read from origin', () => {
    let dir = '';
    const bash = (command: string): string => JSON.stringify({ tool_name: 'Bash', tool_input: { command } });

    beforeAll(async () => {
      dir = await mkdtemp(join(tmpdir(), 'rafa-hook-repo-'));
      await Bun.$`git init -q ${dir}`.quiet();
      await Bun.$`git -C ${dir} remote add origin git@github.com:open-tomato/rafa.git`.quiet();
    });

    afterAll(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    test('denies a gh line naming the origin repository', async () => {
      const out = JSON.parse(await run(bash('gh pr view 3 --repo open-tomato/rafa'), dir));
      expect(out.hookSpecificOutput.permissionDecision).toBe('deny');
      expect(out.hookSpecificOutput.permissionDecisionReason).toContain('rafa pr show 3');
    });

    test('prints nothing for a gh line naming another repository', async () => {
      expect(await run(bash('gh pr view 3 --repo other/repo'), dir)).toBe('');
    });

    test('denies a gh api comments path under the origin repository', async () => {
      const out = JSON.parse(await run(bash('gh api repos/open-tomato/rafa/issues/3/comments'), dir));
      expect(out.hookSpecificOutput.permissionDecision).toBe('deny');
      expect(out.hookSpecificOutput.permissionDecisionReason).toContain('`rafa issue show 3 --comments`');
    });

    test('prints nothing for a gh api comments path under another repository', async () => {
      expect(await run(bash('gh api repos/other/repo/issues/3/comments'), dir)).toBe('');
    });

    test('prints nothing for gh issue view --comments naming another repository', async () => {
      expect(await run(bash('gh issue view 202 --comments -R other/repo'), dir)).toBe('');
    });
  });
});

describe('the installer', () => {
  test('copies every file the tooling hook imports beside it', async () => {
    const hook = await Bun.file(HOOK).text();
    const installer = await Bun.file(`${import.meta.dir}/rafa-hookify/install.ts`).text();
    const imported = [...hook.matchAll(/from '\.\/([^']+)'/g)].map((match) => match[1] ?? '');
    expect(imported).toEqual(['board-read-rules']);
    for (const name of imported) {
      expect(installer).toContain(`{ from: '${name}.ts', to: '.claude/hooks/${name}.ts' }`);
    }
  });
});

describe('drift from what rafa describe says', () => {
  const document = describeRegistry(CORE_REGISTRY, '0.0.0');
  const entry = (subject: string, name: string) => document.subjects
    .find((held) => held.name === subject)?.actions.find((action) => action.name === name);

  test('every rafa issue create flag the hook writes is a flag of that command', () => {
    const declared = (entry('issue', 'create')?.flags ?? []).map((flag) => flag.name);
    expect(declared.length).toBeGreaterThan(0);
    expect(ISSUE_CREATE_FLAGS.filter((flag) => !declared.includes(flag))).toEqual([]);
  });

  test('every flag of the gap report\'s two rafa issue create lines is a flag of that command', () => {
    const declared = (entry('issue', 'create')?.flags ?? []).map((flag) => flag.name);
    const lines = [...reportOffer('rafa pr show', ['x']).matchAll(/`(rafa issue create [^`]+)`/g)].map((match) => match[1] ?? '');
    expect(lines.map((line) => /--type=([a-z]+)/.exec(line)?.[1])).toEqual(['bug', 'debt']);
    for (const line of lines) {
      const written = [...line.matchAll(/--([a-z-]+)=/g)].map((match) => match[1] ?? '');
      expect(written).toEqual(['type', 'module', 'action', 'summary', 'cause', 'reproduce', 'body']);
      expect(written.filter((flag) => !declared.includes(flag))).toEqual([]);
    }
  });

  test('every --type the hook maps a type: label onto is a type rafa issue create takes', () => {
    const type = (entry('issue', 'create')?.flags ?? []).find((flag) => flag.name === 'type');
    expect(JSON.stringify(type)).toContain('debt');
    expect(ISSUE_CREATE_TYPES).toContain('debt');
  });

  test('every mapped flag of a full gh issue create line is a flag of that command', () => {
    const declared = (entry('issue', 'create')?.flags ?? []).map((flag) => flag.name);
    const mapping = mapIssueCreate(['-t', 'x', '-F', 'b.md', '-l', 'type:bug,module:cli,priority:high']);
    expect(mapping.unmapped).toEqual([]);
    const written = mapping.flags.map((flag) => flag.replace(/^--/, '').split('=')[0]);
    expect(written.filter((flag) => !declared.includes(flag))).toEqual([]);
  });

  test('pr show describes the json fields the hook builds its answer table on', () => {
    const description = entry('pr', 'show')?.description ?? '';
    for (const field of PR_SHOW_JSON_FIELDS) expect(description).toContain(`\`${field}\``);
    expect(PR_SHOW_JSON_FIELDS).toContain('detail');
    expect(PR_SHOW_JSON_FIELDS).toContain('checks');
  });

  test('every field the hook says pr show answers is read into the detail, the checks or the closes', async () => {
    const source = await Bun.file(`${import.meta.dir}/../../packages/rafa-pr/src/pr/gh.ts`).text();
    const detail = /const SUMMARY_FIELDS = '([^']*)'/.exec(source)?.[1].split(',') ?? [];
    const more = /const DETAIL_FIELDS = `[^,]*,([^`]*)`/.exec(source)?.[1].split(',') ?? [];
    const readIn = new Set([...detail, ...more.filter((field) => !field.startsWith('$')), 'statusCheckRollup', 'closingIssuesReferences']);
    expect(detail.length).toBeGreaterThan(0);
    expect(PR_SHOW_ANSWERED_FIELDS.filter((field) => !readIn.has(field))).toEqual([]);
  });

  test.each([
    ['gh pr view 41 --json closingIssuesReferences', 'deny', 'rafa pr show 41'],
    ['gh pr view 41 --json someFieldRafaLacks', 'let-through', 'rafa issue list --module=cli-gap'],
  ])('definition of done: %s is a %s', (line, decision, text) => {
    const verdict = judgeLine(line, 'open-tomato/rafa');
    expect(verdict?.decision).toBe(decision as 'deny' | 'ask' | 'let-through');
    expect(verdict?.reason).toContain(text);
  });

  test.each([
    'gh issue list -R other/repo',
    'gh pr view 3 --repo other/repo',
  ])('definition of done: %s passes with no verdict', (line) => {
    expect(judgeLine(line, 'open-tomato/rafa')).toBeNull();
  });
});
