<!-- eslint-disable markdown/no-multiple-h1 -->
# Plan: Resolve CI test failure

```rafa:plan
stub: resolve-ci-test
issue: "1771"
spec: .rafa/specs/rafa-20-pr-commands.md
```

```rafa:context
The `bun test` step in CI failed, and every failing case below was read as caused by this pull request's change: each one fails when run alone at the pull request's head and passes at its base. This plan routes the repair task to the build-error-resolver agent with those cases and the CI log excerpt.

The failing cases, each as its test file then its describe names and case name:

{FAILING_CASES}

This triage already read the failing job's log, and the excerpt below is what it read; do not fetch it again.

{FAILING_LOG}
```

## Description

This plan resolves a pull request whose `bun test` step failed on cases the change itself reached. The repair fixes the change, never a test's expectation, unless the change's spec asks for that expectation to change; a test edited to agree with broken code is not a repair.

# Stage: Resolve

- [ ] Reproduce every failing case the context names by running its test file alone, then repair the pull request's change so each case passes, never editing a test's expectation unless the change's spec asks for it, and run the failing test files from the checkout root and from the folder of each package the change touches before you finish {agent=build-error-resolver}
