## Moves

A rename is stated once, as one entry in a record of moves. Everything else
reads that entry: a check, a message, a suggestion. A file that names the new
name needs no edit for it, and nothing repeats the old one in a second place.

rafa ships its own record, `src/moves/rafa-moves.json`. A project keeps one of
its own as the `moves` list of its config, in the same format. Nothing in
this page refuses, rewrites or migrates a project's files yet: the checks that
read the record are #999 to #1002 of epic #997, and until they land no check
refuses an old name.

**The analogy.** A street was renamed. New maps use the new name; a letter
kept in the archive keeps the old address, because that was the address when
it was sent. The record is the town's list of renamed streets, with the dates,
so a reader of an old letter can tell which name was in use on the day.

### The entry

An entry holds these fields. `old` and `new` are the two names, `kind` is what
they name, and the three versions say when the old name was in use and from
when it is refused.

| Field | Meaning |
|---|---|
| `old` | the name before the move |
| `new` | the name after it |
| `kind` | `path` (a file or a folder) or `config-key` |
| `validFrom` | the first version the old name was valid in |
| `validTo` | the first version with the new name; the old name is valid below it |
| `owner` | who keeps the entry; a text, never empty |
| `expires` | the major version the old name is refused from |
| `stage` | optional, `warn` or `refuse`; read only for a project with no version |

The old name was valid from `validFrom` up to, not including, `validTo`. Two
entries whose intervals only touch are one name used twice in turn, and both
are kept.

A project's entry, with neutral names:

```yaml
moves:
  - old: notes
    new: journal
    kind: path
    validFrom: "1.0.0"
    validTo: "1.1.0"
    owner: "@example/docs"
    expires: "2.0.0"
```

### What the reader refuses

The readers in `packages/rafa/src/core/config/config-moves.ts` refuse an entry
that breaks one of these, and name its place, such as `moves[1].expires`:

- `expires` is not `X.0.0` with X of 1 or more: no minor, no patch, no
  prerelease, no build tail. A break belongs to a major version.
- `expires` is lower than `validTo`: a name cannot be refused before the new
  one exists.
- `owner` is empty, or `kind` is neither `path` nor `config-key`.
- Two entries of one kind and one old name have intervals that overlap. The
  later of the two in the list is refused.
- A `writtenFor` that is a word such as `latest` rather than one version.

The two folder moves in rafa's record satisfy all of these. rafa's record is
read by the same reader, and an entry there that does not load fails the test
suite, since no command should run on half a record.

### Rafa's record and a project's

Both are read against a version. The entry is the same; the context differs.

| Record | Condition | Stage |
|---|---|---|
| rafa's | a pin is set and the entry's `validTo` is after it | `valid` |
| rafa's | otherwise | `warn` below `expires`, `refuse` from it, by the installed rafa version |
| a project's | the project has a version | `warn` below `expires`, `refuse` from it, by that version |
| a project's | the project has no version | the entry's own `stage`, else `warn` |

`warn` until `expires`, `refuse` from it. Versions compare by semver
precedence, so a prerelease of the expiry, `1.0.0-rc.1`, is below it and
still reads `warn`. The reader is `src/moves/stage.ts`; `moveStage` reads
what it is given and nothing else.

`dangerous.movesWarnOnly` turns every `refuse` into `warn`, the one written by
hand included. It changes nothing that reads `valid`.

### The pin

The pin is `writtenFor`, the rafa version a project was written for. It is read
against rafa's record alone: an old name whose `validTo` is after the pin reads
as `valid`, and it keeps doing so past its expiry. A pin is a choice, so
nothing refuses it; `rafa doctor` warns when the pin's major is a major below
the installed rafa, in `src/moves/pin.ts`. The warning reads:

```text
writtenFor is 0.5.0, a major behind the installed rafa 1.0.0. While it
stands, every name rafa moved after 0.5.0 still reads as valid under its
old spelling; move this project to the new names, then raise writtenFor in
its config to 1.0.0.
```

The pin compares the major alone, since an expiry is always a major version. A
pin above the installed version gets no warning, and neither does a project
that pins none.

### A project with no version

A project's version is the `version` of the manifest that `release.versionFile`
names, else the highest root release tag. A project with neither reads its
entries at `warn` until a person writes `stage: refuse` on one. The reader
does not guess from a failed listing of tags: a project outside git is the
case where git refuses to list them.

### `rafa moves propose`

`rafa moves propose [<base>]` reads git and suggests entries. It compares the
merge base of the base branch with HEAD, `pr.base` when no base is given, and
answers one entry per rename it sees, through `git diff --name-status -z
--find-renames`. It prints and writes nothing.

- Only a rename counts. A copy, an added file and a deleted file suggest
  nothing.
- A folder is one entry when every file it held was renamed to one new folder
  with its path kept below, and HEAD holds no file under the old name.
- A move the project's record already holds is left out.
- The versions are counted from the project's version, or from `0.0.0` when it
  has none: `validFrom` is `0.0.0`, `validTo` the next minor, `expires` the
  next major.

What a person fills in: `owner` is left empty, since the reader refuses an
empty one, and `expires` is only a proposal. Read every entry before it goes
into the config, because git pairs files by content and can pair two that are
not each other's.

### The rewriter port

`src/moves/rewriter.ts` holds the port: a `MoveRewriter` takes a text and an
entry and answers the text with the old name replaced by the new one. There is
one rewriter per kind. rafa registers the path rewriter (`PATH_REWRITER`) for
`path`, and none for `config-key`, since a key is spelled one way in YAML,
another in TypeScript and a third in prose.

The registry is a value. `createRewriterRegistry()` starts empty, and
`register` answers a new registry, so one caller's registration reaches no
other. A second rewriter for a kind throws. Asking for a kind with none answers
a sentence naming the kind. No command rewrites a file yet.

### The failure message

A check that meets an old name prints one message, from `src/moves/failure.ts`,
so a rename reads the same wherever it is found. It has up to four lines:

```text
The path "notes" moved to "journal".
Moved in commit 1f0c5be2a6d14f1b8f1f3e0b7f6f0c9d2a3b4c5
To fix it, run: git mv notes journal
To be warned instead of stopped, set in the rafa config: dangerous: { movesWarnOnly: true }
```

The commit comes from the project's git and is left out when none is found,
as in a shallow clone or for rafa's own two moves in another project. A config
key, and a path with a line break in it, get no command: the line says what to
rename instead. The fourth line is the same in YAML and in TypeScript.

### `dangerous.movesWarnOnly`

`dangerous: { movesWarnOnly: true }` in the config is the way out for a project
that cannot rename yet. It turns each refusal into a warning and leaves the
rest of the stage table as it reads. The key is in `src/config/shape.ts`, and
the scaffold comment names it.

### The expiry

An old name is refused from its `expires`, on the version a reader is given.
For rafa's record that is the installed rafa, unless the pin keeps the name
valid. A project whose pin sits at or past `validTo` meets the refusal from
`expires` on, and a project with `dangerous.movesWarnOnly` meets a warning.
An expiry that fails the build is what is meant to keep the record from
growing unread. The build check that already does this is
`src/tests/moves-record.test.ts`: it fails once `package.json` reaches the
`expires` of an old name `PRE_INIT_DIRS` still reads. The other checks that
read the record are #999 to #1002.

### Why majors only

Refusing an old name breaks a project still using it, and a break belongs to a
major version. So `expires` is always `X.0.0`, and a move made before `1.0.0`
expires at `1.0.0`.

### Rejected alternatives

- A daily replay of the record, which re-applies every entry to the files on
  each run. The record is read where a name is used, not replayed.
- A rule that every entry needs a live consumer. An entry with no check reading
  it is kept, since the record is the list of renames, not the list of checks.
- Names stored as stable IDs in place of paths. Prose that names an ID is
  harder to read than a folder name, and a reader of a path needs the path.

### Another list

`scripts/codemod/moves/` is another list: the source moves of this repository,
held by `src/tests/moved-paths.sweep.test.ts`. No project ever named them, so
they are no entries of this record.
