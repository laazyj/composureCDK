# Continuous Integration

CI/CD pipeline for ComposureCDK: how the workflows chain, how to bootstrap AWS and npm access, and how to cut a release.

## Pipeline overview

Each arrow below means "causes the thing under it"; the text beside it is the trigger that carries it. `coverage-comment.yml` and `release-notify.yml` hang off CI and Release as `workflow_run` listeners rather than links in the chain.

```
Every PR, every push to main, and weekly
  ci.yml ──workflow_run──► coverage-comment.yml   (sticky coverage comment)

Cutting a release
  release-prepare.yml            workflow_dispatch, by hand
    │ pushes release/vX.Y.Z with the PAT, opens the release PR
    ▼
  deploy-test.yml                push: release/**    ◄── the release gate,
    │ uses: ci.yml, then deploys and smoke-tests         a check on the PR
    │ workflow_run, pass or fail
    ▼
  sandbox-cleanup.yml            (also a nightly cron safety net)

    ··········· squash-merge the release PR ···········

  release-tag.yml                workflow_run: CI or Deploy Test, chore(release) commits
    │ once CI passed the commit on main and Deploy Test passed its tree,
    │ pushes tag vX.Y.Z with the PAT (else re-pushes release/vX.Y.Z to deploy it)
    ▼
  release.yml                    push: tags v*.*.* — GitHub Release, then npm
    │ workflow_run
    ▼
  release-notify.yml             (comments on the issues the release addressed)
```

`deploy-test.yml` also runs standalone via `workflow_dispatch`.

- **`ci.yml`** — runs the `verify` gates (format, typecheck, build, `check:exports`, lint, test, …) in a **Verify** job on Node 24, the workflow checks (actionlint, zizmor, `ci:covers-verify`) in a **Workflows** job, [dependency review](#dependency-review) and a [guide rules](#guide-rules) report on pull requests, the packed packages through a **Consumer** job per Node version (see [Consumer compatibility](#consumer-compatibility)), and the aws-cdk-lib floor shards. A final **CI** job is the one [required check](#required-checks). It runs on every PR whatever its base (see [Stacked pull requests](#stacked-pull-requests)), every push to `main`, and weekly, to catch drift when nothing merges (new zizmor advisories, runner image changes). Also `workflow_call`-able. Quality gate for everything downstream. The steps are the same nx targets `npx nx verify` depends on locally — so CI executes the gate, it does not _define_ it (see [ADR-0007](adr/0007-dual-esm-cjs-publishing.md)). **Verify** also reports test coverage on PRs (see [Coverage reporting](#coverage-reporting)). It holds no write scopes, so it stays callable from `deploy-test.yml`.
- **`pr-policy.yml`** — checks on the PR itself: no `blocked` label, a Conventional Commit title (see [Pull request titles](#pull-request-titles)), and the commits it squashes into (see [Commits](#commits)).
- **`coverage-comment.yml`** — `workflow_run` listener on CI. Posts the coverage table as a sticky PR comment (see [Coverage reporting](#coverage-reporting)).
- **`deploy-test.yml`** — calls CI as a pre-deploy sanity check (Workflows and Verify only — see [Trimming CI for deploy-test](#trimming-ci-for-deploy-test)), then deploys all example stacks to the `sandbox` environment via OIDC, runs `scripts/smoke-test.mjs`, and exits. Teardown runs separately in `sandbox-cleanup.yml` so developer feedback lands in ~10 min instead of waiting on CloudFront propagation. Runs on demand via `workflow_dispatch`, and automatically on any push to `release/**` — **that is the release gate**, and it lands as a check on the release PR next to CI. A release branch is the only ref holding exactly what is being released, version bumps and changelog included; `main`'s HEAD is a different tree, and tag time is too late to gate anything.
- **`release-prepare.yml`** — manual `workflow_dispatch`, from `main` only. It requires CI to have passed the commit (the same check the release gate below applies, from [`scripts/release-gate.mjs`](../scripts/release-gate.mjs)), versions through [`scripts/release-version.mjs`](../scripts/release-version.mjs) (which skips the `nx verify` pre-version command), runs `nx release changelog` and formats it with `nx prettier:write`, pushes branch `release/vX.Y.Z`, opens a PR titled `chore(release): vX.Y.Z`. The PR is the integration point that lets release coexist with branch protection on `main`; pushing the branch is also what starts the deploy gate above.
- **`release-tag.yml`** — `workflow_run` listener on CI and Deploy Test. For a `chore(release): vX.Y.Z` commit on `main` (squash-merge required) it runs the release gate, [`scripts/release-gate.mjs`](../scripts/release-gate.mjs), and tags the commit once CI has passed that exact commit and Deploy Test has passed a commit with the same tree (see [Creating a release](#creating-a-release)). The tag is pushed authenticated with `RELEASE_PR_TOKEN` (a PAT) so it triggers `release.yml`'s `push: tags` workflow — pushes authenticated with the default `GITHUB_TOKEN` do not fire downstream triggers.
- **`release.yml`** — triggered by `v*.*.*` tag pushes (from release-tag.yml or a manual `git push origin vX.Y.Z`). Creates the GitHub Release from the matching `CHANGELOG.md` section, then runs `npx nx release publish` to npm with provenance, authenticated via [npm trusted publishers](https://docs.npmjs.com/trusted-publishers/) (OIDC) in the `npm` environment. Trust is configured against this workflow file (`release.yml`), so both the automated chain and the manual escape hatch resolve to the same OIDC `job_workflow_ref` claim.
- **`squash-merge.yml`** — on a `/squash` comment, squash-merges the pull request with the message `main` should keep (see [Merging](#merging)).
- **`commits-audit.yml`** — on every push to `main`, checks each pushed commit landed with its PR's commit message and kept its agent attribution, and opens an issue when it did not (see [Auditing main](#auditing-main)).
- **`release-notify.yml`** — `workflow_run` listener on Release. Comments on the issues the release addressed (see [Release notifications](#release-notifications)).
- **`security-headers-drift.yml`** — weekly, and on `workflow_dispatch`. Compares `SECURITY_HEADERS_BEHAVIOR` in `@composurecdk/cloudfront` with CloudFront's live managed policy, through OIDC in the `sandbox` environment (see [Security headers drift](#security-headers-drift)).

## Required checks

The `main` ruleset requires two checks: **CI**, the last job in `ci.yml`, and **PR policy**, the last job in `pr-policy.yml`, which needs **Not blocked** (no `blocked` label), **PR title** (see [Pull request titles](#pull-request-titles)) and **Commits** (see [Commits](#commits)). Both work the same way; what follows describes **CI**. It needs every other job, runs even when one fails, and passes only if each finished as `success` or `skipped`.

Because the ruleset names that one check, jobs, Node versions and CDK floors can be added or removed without editing the ruleset. A new job joins the requirement through the `needs:` list of **CI**. `npx nx ci:covers-verify` fails if any job in `ci.yml` is missing from that list, since such a job would run but never block a merge.

`skipped` counts as passing so that a caller can opt out of jobs (`deploy-test.yml` skips the floor shards, for example), and so that a job with nothing to do on an event can skip it, as **Dependency review** does on `push`. A job skipped because something it needs failed still fails **CI**, through that job's own result.

The ruleset does **not** require a branch to be up to date before merging, so a PR that falls behind (a Dependabot PR after another merge, say) still auto-merges. That makes each commit on `main` a tree no PR check ran on, which is safe because CI runs on every commit on `main` and is never cancelled there, and nothing is released until CI has passed the exact commit being tagged (see [Creating a release](#creating-a-release)).

## Pull request titles

Versions and the changelog come from the Conventional Commit subjects on `main` (see [Versioning](#versioning)). PRs are merged by squash only, and the squash commit's subject is always the PR title, so the title is the one place a subject has to be right:

- **The PR title check** (in `pr-policy.yml`) fails a PR whose title is not a Conventional Commit with one of nx release's default types. It re-runs when the title is edited, so fixing the title fixes the check.
- **The repository allows squash merges only**, and sets the squash subject to the PR title (`PR_TITLE`) and the body to the PR's commit messages. With the default (`COMMIT_OR_PR_TITLE`), a single-commit PR lands under its commit subject, which this check never sees.

The PR's commit messages become the squash commit's body. They do not set its subject, but nx reads the body too, so they are checked as well: see [Commits](#commits).

## Commits

The **Commits** job in `pr-policy.yml` checks the commit a PR will land as, against the contract in [CONTRIBUTING.md](../CONTRIBUTING.md#how-a-pull-request-lands) and [AGENTS.md](../AGENTS.md#commits-and-pull-requests) ([#718](https://github.com/laazyj/composureCDK/issues/718)). It runs [`scripts/commits-check.mjs`](../scripts/commits-check.mjs) (`npx nx commits:check`) over the PR's commits, read through the API, so a stacked PR is judged on its own commits. The rules live in [`scripts/commit-rules.mjs`](../scripts/commit-rules.mjs). It fails when:

- **The branch has more than one commit**, or holds a merge commit or a `fixup!`/`squash!`/`amend!` commit. The squash body is every commit message on the branch, so extra commits are what used to be groomed out by hand at merge. Fold them into one and `git push --force-with-lease`. A change that wants two release-notes entries is two PRs.
- **The body changes how nx reads the title.** The job builds the squash commit GitHub will make (title, ` (#N)`, body) and parses it with nx's own `parseGitCommit`. A `BREAKING CHANGE:` in a body under a title without `!` would make the release breaking, and a quoted `This reverts commit <40-char sha>.` would re-type the entry as a revert. Both fail, because they change the release without the title showing it.
- **An agent commit lacks its attribution block.** A commit is an agent's if it is authored or co-authored from an address nx treats as a coding agent's (nx's own `isAiAgentAuthor`, the list it keeps out of the changelog's "Thank You"), or if it has an `Agent-Session:` line, which covers agents nx does not know. Such a commit must end with a final paragraph of trailers holding a `Co-authored-by:` line for the agent, with no model or version in the name. For Claude, that line is exactly `Co-authored-by: Claude <noreply@anthropic.com>`. A commit an agent authored, or that names a session, must also carry `Agent-Session:` in that paragraph: the session URL, or `<tool> <version>; model <model> <version>`. The old `Claude-Session:` key fails. A person's commit that only credits an agent as co-author needs no session.
- **The pull request says an agent wrote it, but a commit isn't attributed.** A local session can commit under a person's identity and leave the trailers off, which the commit-level test above cannot see (#731 did). So the PR itself counts too: a head branch starting `claude/` or `copilot/`, or a description with a line starting `🤖 Generated with`. Every commit in such a PR needs the full block, `Agent-Session:` included. The check re-runs on `edited`, so a description edit is picked up.

It needs `npm ci`, unlike the title check, because it loads nx's commit parser and agent list instead of copying them, so it agrees with `nx release` across nx upgrades. It joins **PR policy**, so the ruleset needs no change, and re-runs on `edited` like the title check, because the title is half of what it compares.

Dependabot and release PRs are held to the same rules. Neither carries agent attribution, and each is one commit. If a bumped package's release notes in a Dependabot body ever trip the nx comparison, the failure is real: that body would have changed the release.

## Merging

Merge a pull request by commenting `/squash` on it, from the web or the mobile app. [`squash-merge.yml`](../.github/workflows/squash-merge.yml) runs [`scripts/squash-merge.mjs`](../scripts/squash-merge.mjs) (`npx nx squash:merge`), which merges with the message **Commits** checked: the PR title and ` (#N)` as the subject, and the branch's one commit message, word for word, as the body.

The merge buttons build that message in the client, and each client changes it. The web dialog moves `Co-authored-by` lines to the end of the body, stranding `Agent-Session` a paragraph above, and whoever merges can edit or empty it there. The mobile app sends an empty body. #711, #760 and #761 landed with no body that way, which dropped their attribution and their `Closes`/`Refs` footers from the release notes. No setting forbids the buttons, so `/squash` is the convention rather than a rule.

The script refuses, with a comment on the pull request saying why, unless:

- the commenter has write or admin access;
- the pull request is open, not a draft, and targets the default branch, so a stacked pull request waits until the one below it has merged and it is retargeted;
- every check the base branch's ruleset requires has passed on the head commit (read from the ruleset, so a newly required check counts without a change here). This is checked again rather than left to the ruleset because the token's owner may be able to bypass it;
- its commits pass the **Commits** rules;
- no commit was pushed and the title did not change after `/squash` was posted.

It merges only the head and title the pull request had when `/squash` was posted. The title comes from the comment's event. The head does not, and the run starts about a minute after the comment, so it takes the latest push to the head branch before the comment from the [repository activity API](https://docs.github.com/en/rest/repos/repos#list-repository-activities), which records each push with the time GitHub received it. A head that has moved since is refused. Check runs cannot say when a head was pushed: a workflow that can write checks sets a run's start time, and a commit pushed elsewhere first, such as to another pull request, already has runs from before the comment. For a pull request from a fork, the pushes are read from the fork, and `/squash` refuses if they cannot be read.

The merge is pinned to that SHA, so a push after the checks makes GitHub reject it. Re-run a refused merge by commenting `/squash` again.

The [coverage comment](#coverage-reporting) is not a required check, and its listener only starts once **CI** has finished. So a `/squash` that waits for **CI** merges before that commit's table posts, while the comment still shows the previous commit's. The table names the commit it measured: check it is the head before relying on the numbers.

After it merges, `/squash` closes the issues named in the commit's closing footers (`Closes #N`, `Fixes #N`, `Resolves #N`, one per line or comma-separated), as completed. GitHub does not do this itself: when a pull request merges, it closes only the issues the pull request's _description_ names, and ignores the squash commit's message. #25, #601, #779 and #780 stayed open that way. Only footer lines count, so `Refs #N` or an issue mentioned mid-sentence closes nothing. When the description also names the issue, GitHub closes it as the merge lands, and `/squash` counts that as closed. A failure to close fails the run after the merge, and leaves the issue for a person.

A pull request's description can still close an issue on its own. GitHub reads a closing keyword next to an issue number anywhere in the description, including in prose about another PR: the bottom of a stack that says "the last PR closes #708" closes #708 when _it_ merges (#708 and #647 closed early that way). Put the closing footer in the commit, and in the description write "#708 is closed by the last PR in the stack", or put the keyword in a code span, which GitHub ignores.

It merges with a PAT stored as `SQUASH_MERGE_TOKEN`, because a merge made with `GITHUB_TOKEN` starts no workflows, and the release gate needs CI to run on the commit it lands. Create a fine-grained PAT scoped to this repository with **Contents**, **Pull requests** and **Workflows** read and write. A pull request that changes a workflow cannot be merged without **Workflows**. The PAT is held only in the merge step's environment, and the job restores no dependency cache, as in `release.yml` (see [Auditing the workflows](#auditing-the-workflows)). Its owner is recorded as the merger, and the commits audit assigns its issues to them.

To see what `/squash` would do without merging, run it with `DRY_RUN=1`. It judges the pull request as it is now, unless you give `SQUASH_AT` (the comment's time, as `2026-12-17T14:33:00Z`) and `PR_TITLE`:

```sh
GITHUB_REPOSITORY=laazyj/composureCDK PR_NUMBER=760 COMMENTER=laazyj DRY_RUN=1 npx nx squash:merge
```

### Merging when the checks pass

`/squash` can be posted as soon as you have reviewed, before CI finishes. When the only thing in the way is a required check still running, it comments that it is waiting, polls every minute, and merges once every required check has passed. It merges the title and the head the pull request had when `/squash` was posted. A push or a changed title after that, a failed check, or anything else above refuses it as usual, with a comment. So does a wait longer than 45 minutes.

To stop a waiting `/squash`, mark the pull request as a draft, add the `blocked` label, or cancel its run from the link in the comment. A second `/squash` waits for the first run to finish, so it adds nothing while one is waiting.

The wait is a step in the same job rather than a queue another workflow picks up later. Nothing that asks for a merge is stored, so there is nothing to forge: who asked comes from the `issue_comment` event itself, and the wait step does not hold the PAT. The wait step reads whether the commenter can merge with `GITHUB_TOKEN`, and refuses before waiting if they cannot. That answer can only refuse: only the merge step's read, with the PAT, lets a merge through, and if the wait step cannot read it, it waits anyway.

## Auditing main

**Commits** runs before merge, so it cannot see a merge made with the buttons rather than `/squash` (see [Merging](#merging)), where the body can be edited or emptied. That is how 6afccc7 (#711) landed with no attribution, though all five of its PR commits were Claude's, and how #760 lost its `Closes #735`. [`commits-audit.yml`](../.github/workflows/commits-audit.yml) closes the gap after merge: on every push to `main` it runs [`scripts/commits-audit.mjs`](../scripts/commits-audit.mjs) (`npx nx commits:audit`) for each pushed commit.

It finds the commit's merged PR and that PR's commits through the API, and applies two rules from [`scripts/commit-rules.mjs`](../scripts/commit-rules.mjs).

**The body** (`squashBodyProblems`), for every merged pull request, whether or not an agent took part. The commit's body must be the one `/squash` would have written: `squashMessage` of the PR's commits, so the branch's one commit body word for word, or GitHub's bulleted list for several. A difference is reported, and so is each `Closes`, `Fixes`, `Resolves` or `Refs` footer it dropped, because that is the link the release notes lose. It allows only what the web dialog does without anyone touching it, so a default button merge is not a finding:

- trailing whitespace and runs of blank lines;
- `Co-authored-by:` lines anywhere in the body (the dialog moves them all to the end), and extra ones for the PR's commit authors (the dialog adds them). A co-author line the PR's commits carried must still be there, and one nobody's commit credits is reported as added;
- for a PR with one commit, that commit's subject as the body's first line. The dialog keeps it when the commit's subject is not the PR title, as on 5baf18c (#752), a grouped Dependabot bump.

The title plays no part, so a title edited after merge does not matter; the subject on `main`, less its ` (#N)`, is taken as the title it merged with.

- **Release pull requests** (`chore(release): vX.Y.Z`) need no exception. Their commit has no body, and the dialog's `Co-authored-by: github-actions[bot]` is a commit author's line, as on 90bf811.
- **Dependabot pull requests** are checked like any other. A button merge keeps Dependabot's body (with its commit subject on top, for a grouped update whose title differs) and adds `Co-authored-by: dependabot[bot]`, which passes; an emptied one is reported, though it costs the release notes nothing, because the rule cannot tell a body that mattered from one that did not.
- **A direct push** has no pull request to compare against, so it gets only the attribution rule below, applied to its own message. The ruleset is what stops direct pushes; this does not.

**Agent attribution** (`mainCommitProblems`). If any of the commits, or the pull request itself, shows a coding agent took part (by the same tests as **Commits**), the commit on `main` must:

- end with a `Co-authored-by:` trailer for every agent address involved, for example `Co-authored-by: Claude <noreply@anthropic.com>`;
- carry every `Agent-Session:` line its PR's commits named, or at least one if an agent authored commits that named none.

It reads session lines anywhere in the body, not only in the final trailer paragraph, because the web dialog strands `Agent-Session` one paragraph above the co-author lines it moves, and failing every default merge for that layout would make the audit noise.

The two rules sit alongside each other rather than the body rule replacing the attribution rule's layout allowances. The body rule says _that_ a message was edited; the attribution rule says _which_ attribution the edit lost, which is what the issue needs to record, and it is the only rule a direct push gets. An agent's dropped co-author line is left to the attribution rule, so it is reported once. With that one exception, a commit that passes the body rule kept everything its pull request's commits said, so the attribution rule's layout allowances never let an edit through unreported: they only stop it reporting the web dialog's own layout twice.

A finding fails the run, so the commit shows red on `main`, and opens one issue per commit, assigned to whoever merged it. History on `main` is not rewritten, so the issue is the record: note there what the commit lost (the session(s) behind the change, the issues it closes or refers to), close by hand any issue a dropped `Closes` footer would have closed, then close the issue. The issue search keys on the full SHA, so a re-run never opens a duplicate.

It is a workflow of its own rather than a job in `ci.yml`. The release gate needs **CI** green on the commit being tagged, and a finding about an earlier commit must not block a release. It runs `npm ci`, like **Commits**, because it recognises agents by nx's own list.

To audit older commits by hand, pass their SHAs. It only reports unless `OPEN_ISSUES=1` is set too:

```sh
GITHUB_REPOSITORY=laazyj/composureCDK SHAS="6afccc7 54035d9" npx nx commits:audit
```

## Stacked pull requests

`ci.yml` and `pr-policy.yml` run on every pull request whatever its base branch, so a PR stacked on another PR's branch gets the same checks as one against `main` ([#359](https://github.com/laazyj/composureCDK/issues/359)). They used to filter `pull_request` on `branches: [main]` — and that filter matches the _base_, not the head. A stacked PR therefore got no check runs at all, which GitHub shows as `blocked` against an empty check list — indistinguishable from CI about to start.

Branch protection, not the trigger, decides what `main` requires. A PR onto another branch pays runner minutes for checks nothing strictly requires, which is the price of it having any signal before it is retargeted.

Two things still need a push once the bottom of a stack merges and the next PR is retargeted onto `main`:

- **Retargeting does not re-run CI.** Changing a PR's base fires `pull_request: edited`, which `ci.yml` does not listen for, so the PR keeps CI's checks from its old base. That is deliberate: `edited` also fires on title and body edits, and a run that skipped its jobs there would overwrite a real result — and skipped satisfies a required check. (`pr-policy.yml` does listen for `edited`, but its checks always run in full, so a re-run only ever re-evaluates.) Push (or merge `main` into the branch) after retargeting to get a `synchronize` run against the new base.
- **CodeQL runs through GitHub's default setup**, configured in the repository's code-security settings rather than a workflow file here, and it only analyses PRs targeting the default branch. A stacked PR gets no CodeQL result until it targets `main` and receives a push — the same push as above covers it.

## nx task cache

CI does not carry nx's task cache between runs. Each job starts cold, and the cache helps only within a job: once **Typecheck** has built every package, later steps reuse those builds. Since nx 20, nx refuses cached artifacts its own local database did not record, so restoring nx's cache directory with `actions/cache` never produced a hit, and it crowded the npm caches out of the repository's Actions cache.

The ways around that are worse than a cold build. `NX_REJECT_UNKNOWN_LOCAL_CACHE=0` trusts artifacts written by another run, which is the poisoning risk [zizmor](#auditing-the-workflows) guards against. `@nx/shared-fs-cache` is deprecated over a cache-poisoning CVE. Nx Cloud or a self-hosted cache server would add an external service, which we have decided against for now ([#576](https://github.com/laazyj/composureCDK/issues/576)).

## Coverage reporting

Coverage is reported on PRs without any external service (no Codecov/Coveralls account, no secrets, no data leaving GitHub). It is a reporting layer only — the actual gate is each package's `perFile` thresholds in `vitest.config.ts`, enforced by `npx nx run-many -t test`. Coverage counts every `src/**/*.ts` file (`vitest.config.base.ts`), so a file no test loads shows up at 0% and fails its threshold, rather than dropping out of the report.

How it fits together:

- **`vitest.config.base.ts`** emits the `json-summary` reporter alongside `text`, so every `npx nx run-many -t test` writes `packages/<pkg>/coverage/coverage-summary.json`. `nx.json` lists `{projectRoot}/coverage` in the `test` target's `outputs`, so a cached test run still restores the summary files.
- **[`scripts/coverage-summary.mjs`](../scripts/coverage-summary.mjs)** (`npx nx coverage:summary`) merges every package's summary into one markdown table — per-package and an overall total computed as summed-covered / summed-total, not an average of percentages. It writes `coverage/coverage-summary.md`, prints to stdout, and appends to `$GITHUB_STEP_SUMMARY` when set. It also writes the counts behind the table to `coverage/coverage-data.json`. With `--from=<file>` it renders the table from such a file instead of scanning the packages. The validation and rendering live in [`scripts/coverage-table.mjs`](../scripts/coverage-table.mjs).
- **`ci.yml`'s Verify job** builds the summary after its `Test` step (so it lands on the Actions run page), and — on `pull_request` events — uploads `coverage-data.json` as a `coverage-summary` artifact. It uploads no markdown and no PR number: see the **Fork PRs** note below. These are steps on that job, not a job of their own, which would repeat the whole build → typecheck → test chain for identical output.
- **[`coverage-comment.yml`](../.github/workflows/coverage-comment.yml)** listens for CI's `workflow_run` completion, downloads that artifact, finds the PR from the event ([`scripts/coverage-pr.mjs`](../scripts/coverage-pr.mjs)), renders the table with the default branch's copy of the script, and posts it as a sticky PR comment via `marocchino/sticky-pull-request-comment` (keyed `header: coverage`, so it updates in place instead of adding a comment per push).

Notes:

- **Why two workflows.** `ci.yml` is `workflow_call`-able from `deploy-test.yml`, and GitHub only ever _narrows_ permissions down a reusable-workflow chain. A job inside `ci.yml` declaring `pull-requests: write` therefore fails validation for any caller that lacks that scope — statically, at parse time, regardless of whether the posting step's `if:` would ever let it run. Keeping `ci.yml` at `contents: read` makes it callable from anywhere; the write scope lives only in `coverage-comment.yml`.
- **Fork PRs** now get a comment too. `workflow_run` executes in the base-repo context with a writable `GITHUB_TOKEN`, which the old in-line comment step could not obtain. That token posts as `github-actions[bot]`, and the artifact comes from a CI run of the PR's own code, so the listener trusts nothing in it:
  - **Which PR.** The PR comes from the event, never the artifact. The listener takes the PRs in `workflow_run.pull_requests`, which GitHub fills for a same-repo PR, and reads each one live from the REST API. For a fork PR that list is empty, so it asks the API for PRs from the run's head repository and branch. Either way `coverage-pr.mjs` keeps only PRs, open or merged, whose head is still exactly `workflow_run.head_sha`, from that repository and branch, into this one, and the listener comments only when that leaves exactly one. A merged PR counts: this listener is not a required check, so a `/squash` can land before it runs, and a merged PR's head never moves, so its table is final. A PR closed without merging does not, so it cannot make a live PR at the same commit ambiguous. None (the PR was closed without merging, or pushed again) or several (two PRs share a head branch) skips the comment with a warning, and the run stays green. Reading the PRs live, not from the event's snapshot, is what stops a stale run replacing a newer table: CI runs for one PR can finish out of order, and the sticky comment keeps whichever posts last, but a run that finishes after a newer push finds no PR still at its commit.
  - **What it says.** The artifact holds counts, not markdown. The listener checks out its three scripts from the default branch, never the PR, and they rebuild the table from those counts. `parseCoverageData` accepts only package names of lowercase letters, digits and hyphens, and whole-number counts, and drops every other field. So the comment can carry no HTML, hidden marker, link or mention, and automation that trusts the bot's comments cannot be fooled by one a PR wrote. The one other thing in it is the commit the table measured: `workflow_run.head_sha` from the event, which GitHub links to the commit (see [Merging](#merging) for why). Data that fails the check fails the listener's run. Only a tampered artifact, or a PR that changes the data's shape, produces such data: the default branch's renderer reads the old shape until that PR merges.
- `coverage-comment.yml` must exist on the **default branch** to fire; `workflow_run` always dispatches the default-branch copy. Changes to it are not exercised by the PR that introduces them.
- The summary and upload steps run with `if: always()`, so when a package dips below its threshold and fails `npx nx run-many -t test`, reviewers still see the table (with the offending package flagged). The job status still reflects the failure — the gate is unchanged. Because they now share a job with the earlier gates, `Build coverage summary` additionally requires `Test` to have concluded `success` or `failure`: a typecheck or lint failure skips `Test`, and a push-over-push cancels it mid-run, and either way there is no complete set of `coverage-summary.json` files to merge — the reporting steps should stay quiet rather than fail a second time on the same root cause. The upload step keys off `Build coverage summary` succeeding, so the artifact never ships without its data. (Guarding only on `!= 'skipped'` once let a cancelled `Test` through, uploading an artifact without the table and failing the listener.)
- **A missing artifact is a normal outcome, not a failure of the listener.** A cancelled CI run (push-over-push) or one that fails an earlier gate in Verify uploads nothing, so `coverage-comment.yml` tolerates the download (`continue-on-error`) and gates its later steps on that step's `outcome` and on `coverage-data.json` being present: no table, no comment, run stays green. Hard-failing there would report the same root cause a second time, as a separate red run alongside the CI failure that caused it. The listener is deliberately **not** gated on `workflow_run.conclusion == 'success'` — a coverage threshold miss fails `Test` but still uploads the table, and that is exactly the run whose comment reviewers want.

## Linting the workflows

`npx nx actionlint` runs [actionlint](https://github.com/kjanat/actionlint) over `.github/workflows/`. It is chained into `npx nx verify` (so the husky `pre-push` hook catches it), fires from `lint-staged` in `pre-commit` whenever a workflow file is staged, and runs in CI as the **Lint workflows** step of the **Workflows** job. Same nx target in all three places — CI executes the gate, it does not define it.

Workflow files are the case that most needs a local gate, because CI is least able to check them: a `workflow_run` listener always dispatches the _default-branch_ copy, and an edit to a trigger is not exercised until it next fires. `actionlint` is often the only pre-merge signal a workflow change gets.

Three things make this reliable rather than decorative:

- **actionlint is a pinned devDependency** — [`@kjanat/actionlint`](https://www.npmjs.com/package/@kjanat/actionlint), a maintained fork of [rhysd/actionlint](https://github.com/rhysd/actionlint) that parses GitHub's `$/` self-repository `uses:` syntax ([#574](https://github.com/laazyj/composureCDK/issues/574)). Return to upstream once it releases `$/` support (rhysd/actionlint#711, #732). [`scripts/actionlint.mjs`](../scripts/actionlint.mjs) resolves it from the installed package rather than from `PATH`.
- **A missing shellcheck fails the run.** actionlint treats shellcheck as optional: it shells out only if it finds it and reports a clean run when it does not — and it does the same for an explicit `-shellcheck=` path that resolves to nothing. Both exit `0` with no output. That matters more than it sounds, because _every finding this repo has ever had came from shellcheck rather than actionlint's own checks_, so a missing shellcheck does not weaken the gate, it empties it. The script therefore probes shellcheck first and refuses to lint until it has proven it runs.
- **A missing shellcheck is a red build, not a skipped one.** CI relies on the GitHub-hosted `ubuntu-latest` image shipping shellcheck; nothing installs it. If that image ever drops it, the probe above exits non-zero and **Lint workflows** fails on every PR with the install hint — loudly, which is the point. That is why there is no `apt-get` step buying a network dependency to pre-empt a failure that already describes itself.

shellcheck comes from `PATH` rather than npm because the packages that vendored its binary cost ~97 transitive dependencies — including the abandoned `decompress`, which has no fixed release for [GHSA-mp2f-45pm-3cg9](https://github.com/advisories/GHSA-mp2f-45pm-3cg9) — and pinned nothing in return: they resolved the _latest_ shellcheck at install time, so two clones a month apart already disagreed. The script enforces a **minimum of 0.9.0** instead, and names the version it found when it rejects one. Contributors need `shellcheck >= 0.9` on `PATH`; note that Debian bullseye and Ubuntu 20.04 still package 0.7.x.

The whole run takes ~300ms, so it is simply always run rather than cached or path-filtered: nx's own overhead on a cache _hit_ exceeds the cost of doing the work, and a path filter is one more thing to drift. It is one of the plain `node scripts/*.mjs` gates on the `workspace-root` project, like `catalogue:check` and `cdk-floors:check` — all of them `cache: false` for the same reason.

Suppress a false positive with a `# shellcheck disable=SCxxxx` comment inside the `run:` block, and say why — for instance SC2016 on a single-quoted `node -e` script, where the quotes are load-bearing and "fixing" the finding would let the shell expand the script's `${…}` template placeholders.

## Auditing the workflows

`npx nx zizmor` runs [zizmor](https://docs.zizmor.sh) over the repository. zizmor is a security linter for GitHub Actions: it looks for template injection, over-broad permissions, credentials left on disk, cache poisoning, dangerous triggers, and a Dependabot config with no cooldown. actionlint asks whether a workflow is valid; zizmor asks whether it is safe. Like actionlint, it is chained into `npx nx verify`, fires from `lint-staged` when a workflow or `.github/dependabot.yml` is staged, and runs in CI as the **Audit workflows** step.

It differs from actionlint in one way: **locally it is optional.** zizmor ships as a release binary rather than an npm package, so [`scripts/zizmor.mjs`](../scripts/zizmor.mjs) looks for it on `PATH`. If it is not there, the script prints how to install it and passes, so a contributor who never touches a workflow is not blocked. **In CI a missing zizmor fails the step.** The script refuses to skip when `CI` is set, so the gate cannot go hollow the way actionlint does without shellcheck (see [Linting the workflows](#linting-the-workflows)).

- **CI pins the version, and Dependabot updates it.** The **Install zizmor** step installs zizmor from PyPI into a virtualenv, using a hash-pinned lock: [`scripts/zizmor/requirements.txt`](../scripts/zizmor/requirements.txt), compiled with `uv pip compile --generate-hashes` from `requirements.in` beside it. `pip --require-hashes` refuses any wheel whose hash is not in the lock. Dependabot's `uv` ecosystem bumps the pin and regenerates the lock, with the same seven-day cooldown as everything else. The lock lives under `scripts/`, beside the `scripts/zizmor.mjs` wrapper, not `.github/`, because Dependabot's service rejected every `uv` pull request for it there with `400 invalid or unauthorized changes`; it appears to let only the `github-actions` ecosystem change files under `.github/` ([#651](https://github.com/laazyj/composureCDK/issues/651)). To change the version by hand, edit `requirements.in` and rerun the command in its header. A local zizmor may be newer or older than CI's, so it can disagree with CI; CI's result is the one that counts.
- **Only CI runs the online audits.** zizmor checks for impostor commits and for actions with known vulnerabilities only when it has a GitHub token. **Audit workflows** passes `GH_TOKEN`, and the weekly CI run picks up new advisories even when nothing merges. Local runs are `--offline` whatever is in your environment, so `verify` does not call the GitHub API on every push. Run `GH_TOKEN=$(gh auth token) zizmor .` by hand to get the online audits locally.
- **It runs in the Workflows job**, alongside **Lint workflows** and `ci:covers-verify`, once per run rather than once per Node version.

Fix a finding in preference to suppressing it. When one is intended, suppress it on the flagged line with `# zizmor: ignore[<audit>]` and give the reason in a comment beside it. A workflow that pushes with git gives the credentials only to the step that pushes, as `release-prepare.yml` does, rather than setting `persist-credentials: true`.

**`release.yml`, `deploy-test.yml`, `release-prepare.yml` and `squash-merge.yml` restore no dependency cache**, following zizmor's `cache-poisoning` audit. Each job holds credentials (npm publishing, AWS, or a PAT), and a poisoned cache written by another ref would run with them. They set `package-manager-cache: false` on `actions/setup-node`. Dropping `cache: npm` is not enough, because setup-node can turn caching on by itself unless told not to. Other credentialed jobs keep `cache: npm`. zizmor does not flag them, and `npm ci` checks every package against the lockfile's integrity hashes, which limits what a poisoned cache can do.

`.github/dependabot.yml` gives both ecosystems a seven-day `cooldown`, so a new release waits a week before Dependabot proposes it. A compromised or broken release is then more likely to have been yanked before it lands here. Security updates are not delayed. zizmor's `dependabot-cooldown` audit fails on anything shorter.

## Consumer compatibility

The packages promise to work for consumers on Node 20, 22, 24 and 26, under both `require()` and `import` ([ADR-0007](adr/0007-dual-esm-cjs-publishing.md)). Two jobs check that against what npm would actually ship, using [`scripts/consumer-compat.mjs`](../scripts/consumer-compat.mjs):

- **Package** builds the workspace and `npm pack`s every publishable package. Testing the tarball rather than the workspace catches a file missing from `files`, or an `exports` entry pointing at nothing. It fails if a packed package is missing from `@composurecdk/module-compat`'s `peerDependencies`, which is the list the checks load. It builds separately from **Verify** so that the Consumer jobs wait only for a build, not for Verify's lint and tests.
- **Consumer (Node N)** installs the tarballs into a fresh, empty project, with their external peers (`aws-cdk-lib`, `constructs`, `eslint`, the Neptune alpha) at the versions `package-lock.json` pins. It then runs [`@composurecdk/module-compat`](../packages/module-compat/README.md)'s `check.mjs` against that install. Nothing from the workspace is installed and `check.mjs` is plain Node, so this runs on Node 20, which the dev toolchain (vitest) does not support. npm checks the peer ranges strictly, with no `--legacy-peer-deps`, as it would for a consumer. A peer range no consumer can satisfy is a bug, and this is where it shows up ([#580](https://github.com/laazyj/composureCDK/issues/580)).

The same `check.mjs` runs against the workspace build in `npx nx test module-compat`, so `verify` keeps a fast, offline version of these checks. `npx nx consumer:check` runs the full version locally on your Node. It installs from the npm registry, so it is not part of `verify`.

## Dependency review

The **Dependency review** job runs on every pull request. It compares the dependency graph of the PR's base and head, npm packages and GitHub Actions alike, and fails if the PR introduces a known vulnerability of **moderate** severity or worse. Dependabot only reports a vulnerability after it has merged; this stops one arriving through a PR.

**Introduces** means an added package version has an advisory that no removed version of that package had. [`actions/dependency-review-action`](https://github.com/actions/dependency-review-action) can't express this: it fails on any added version with an advisory, including a bump between two versions that share one, which blocks upgrades that leave the risk unchanged. So the action runs with `warn-only` and still reports every advisory in the job summary, and [`scripts/dependency-review.mjs`](../scripts/dependency-review.mjs) decides the result.

| Change in the PR                                             | Result |
| ------------------------------------------------------------ | ------ |
| Package moves to a version with the same advisory            | Passes |
| Package moves to a version with a different advisory         | Fails  |
| New package, or a new copy alongside the old one, with one   | Fails  |
| Upgrade closes a severe advisory but introduces a lesser one | Fails  |
| Package the PR doesn't touch                                 | Passes |

- **Development dependencies count**: nearly every dependency here is one, and they run in CI.
- **Vulnerabilities already on `main`** are left to Dependabot's alerts and security updates.
- **To accept a specific advisory**, add its GHSA ID to `ALLOWED_GHSAS` in [`scripts/net-new-advisories.mjs`](../scripts/net-new-advisories.mjs), with a comment saying why.
- **Skipped on `push`**, which has no base to compare; see [Required checks](#required-checks).
- **Workspace packages are left out of the license report**: the graph names them by lockfile path (`pkg:npm/packages/acm`), which has no license, so the job allows every workspace member in `package-lock.json` through `allow-dependencies-licenses`. `licenses:check` in **Verify** covers their licenses.
- **No OpenSSF Scorecard on release PRs**: a `release/**` PR only bumps this repo's own packages, which have no score; the third-party changes it ships were scored in the PRs that added them.

## Guide rules

A pull request that changes what a guide rule says has to change each line that restates it ([AGENTS.md](../AGENTS.md#changing-a-guide-rule)), and some are easy to miss: a line under another rule, a package README, or a rubric check that still passes but no longer tests what the rule now means.

The **Guide rules** job runs [`scripts/guide-drift.mjs`](../scripts/guide-drift.mjs) on every pull request. It finds each rule whose entry in the [catalogue of principles](guide/principles.md) the PR changes or removes, and lists every line in the repo that cites the rule by ID, the catalogue's other entries included. It leaves out changelogs, ADRs and `scripts/`, where an ID is history, generated or test data. Each line is marked by whether the PR changed it. The list is in the job summary, with a notice on the run when any line wasn't changed.

- **It reports only.** A line the PR didn't change is often still right, and only a reader can tell. The [`guide-rule-ids` test](../scripts/guide-rule-ids.test.mjs) in **Verify** is the gate on rule IDs.
- **Not part of `verify`**, because it compares a branch with its base rather than checking the tree.
- **Skipped on `push`**, which has no base to compare; see [Required checks](#required-checks).
- **Locally**, `npx nx guide:drift` prints the same report for the working tree against its merge base with `origin/main`. Pass `-- --base <ref>` to compare with another base.

## Security headers drift

`@composurecdk/cloudfront` exports `SECURITY_HEADERS_BEHAVIOR`, the headers of CloudFront's managed `SecurityHeadersPolicy` (`67f7725c-6f97-4210-82d7-5512b31e9d03`) written out as data, and its `responseHeaders` option builds a custom policy from it. It is a snapshot. If AWS changes the managed policy, a distribution left on the default attaches the managed policy and follows the change, but one that extends the headers keeps the old copy, and nothing else would say so.

[`security-headers-drift.yml`](../.github/workflows/security-headers-drift.yml) checks weekly, and on demand from **Actions → Security Headers Drift → Run workflow**. It runs `npx nx run @composurecdk/cloudfront:security-headers:drift`, which runs [`scripts/security-headers-drift.mjs`](../scripts/security-headers-drift.mjs):

1. It renders `SECURITY_HEADERS_BEHAVIOR` into a `ResponseHeadersPolicy` in a throwaway stack, and reads the template's `SecurityHeadersConfig`. Going through CDK, rather than mapping fields by hand, puts it in the CloudFormation shape, which is also the API's.
2. It reads the live policy with `aws cloudfront get-response-headers-policy`, and takes `ResponseHeadersPolicy.ResponseHeadersPolicyConfig.SecurityHeadersConfig`.
3. It normalizes both, since the two shapes say the same thing differently: keys are sorted (the API lists `XSSProtection` first), an empty object counts as absent (the API returns `"ContentSecurityPolicy": {}` for a header the policy does not set, where CDK leaves the key out), and so does a `false` or `null` flag. It then exits non-zero with one `::error::` line for each field that differs.

**A failed run is the alert.** Fix it by updating `SECURITY_HEADERS_BEHAVIOR` in `packages/cloudfront/src/defaults.ts`, with its tests and README, to match the [AWS page](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-response-headers-policies.html#managed-response-headers-policies-security). Changing what extended distributions send is a behaviour change, so say so in that PR.

- **A workflow of its own**, not a job in `ci.yml`, because it needs AWS credentials, which pull request runs must not have. For the same reason it is not part of `verify`.
- **It authenticates like `sandbox-cleanup.yml`**: the `sandbox` environment, OIDC through `vars.AWS_ROLE_ARN`, and `id-token: write`. Scheduled runs are on `main`, which the environment's [deployment branches](#3-configure-the-github-environment) allow; so does a dispatch from `main`. If the environment requires reviewers, each scheduled run waits for one. It builds before it configures credentials, so no build step runs with them.
- **The role needs `cloudfront:GetResponseHeadersPolicy`**, granted on `*` because a managed policy has no ARN in this account. The OIDC stack is deployed by hand: redeploy it ([Deploy the OIDC stack](#2-deploy-the-oidc-stack)) after pulling the statement in, or the job fails with `AccessDenied`.
- **Locally**, run the same target with credentials that allow that action. `-- --from-file <response.json>` compares against a saved `get-response-headers-policy` response instead. The comparison itself is unit-tested in `scripts/security-headers-drift.test.mjs`, which the `workspace-root` `test` target runs, against a real response from the sandbox account in `scripts/security-headers-drift.fixture.json`.

## Trimming CI for deploy-test

`ci.yml` takes one `workflow_call` input, `pre-deploy`. It defaults to `false`, which is the full run, so `push` and `pull_request`, which carry no inputs, are untouched. `deploy-test.yml` passes `true`, which skips **Package**, the **Consumer** jobs that need it, and the floor shards, leaving **Workflows**, **Verify** and **CI**.

What is skipped cannot tell you whether the examples deploy. The Consumer jobs prove that consumers can load the packages on each supported Node ([ADR-0007](adr/0007-dual-esm-cjs-publishing.md)); the floor shards pin `aws-cdk-lib` down to each package's declared minimum ([ADR-0008](adr/0008-aws-cdk-lib-version-floors.md)). A deploy runs from the workspace on Node 24 against the installed `aws-cdk-lib`, and touches neither. What is kept is the whole `verify` chain, including `validate` (synth + CloudFormation Validate), which is the part that can.

## Versioning

Fixed versioning across all packages — when any package changes, all bump together, so `@composurecdk/apigateway@0.5.0` always works with `@composurecdk/core@0.5.0`. `@composurecdk/examples`, `@composurecdk/cdk-testing` and `@composurecdk/module-compat` are versioned alongside the rest but marked `"private": true`, so they are never published. Every other package sets `"publishConfig": { "access": "public" }` instead. Each package sets exactly one of the two: [`scripts/published-packages.mjs`](../scripts/published-packages.mjs) is the one list of published packages the workspace scripts use, and it fails if a package sets both or neither.

Bumps are derived from [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) since the previous tag:

| Commit shape                          | Version bump |
| ------------------------------------- | ------------ |
| `fix: …`                              | Patch        |
| `feat: …`                             | Minor        |
| Any type with `!` (e.g. `feat!: …`)   | Major        |
| `BREAKING CHANGE:` footer in the body | Major        |

Scopes are optional and do not affect the bump.

The workspace changelog is rendered by [`scripts/changelog-renderer.cjs`](../scripts/changelog-renderer.cjs), a subclass of nx's default renderer. One of its changes: a breaking-change note in the **Breaking Changes** section ends before the first paragraph made only of trailers and issue references. nx's own renderer stops at a `Co-authored-by:` line, which GitHub's squash moves to the very end of the body, so the `Closes #N` and `Agent-Session:` lines between used to be published in the notes. Preview the result with `npx nx release:dryrun`.

### Creating a release

1. **Preview locally.**

   ```sh
   npx nx release:dryrun
   ```

   Prints the planned version, changelog, and per-package bumps. Safe any time. The script calls `releaseVersion` then `releaseChangelog` via nx's programmatic API — the same path the CI workflow uses as subcommands. `nx release --dry-run` (the top-level command) is intentionally not used; see the comment in [`scripts/release-dryrun.mjs`](../scripts/release-dryrun.mjs) for the nx@22 config-shape constraint that forces this. `nx.json` sets `commit/tag/push` to `false` under both `release.version.git` and `release.changelog.git`, so a non-dry-run local invocation modifies files but does not commit, tag, or push — `git restore` undoes it.

2. **Open the release PR.** Trigger **Actions → Release Prepare → Run workflow**:
   - Leave inputs blank for a normal conventional-commits-driven release.
   - Set `specifier` (e.g. `0.6.1`) to force an exact version.
   - Set `specifier` _and_ tick `bump-peer-deps` for any 0.x minor bump (see below).

   Pushing the `release/vX.Y.Z` branch fires `deploy-test.yml`, so the sandbox deploy starts on its own as soon as the PR exists — allow ~45 min for it alongside CI. The two overlap: the PR's own CI run covers the merge ref, and `deploy-test.yml` calls CI again for the branch tip. On a freshly cut release branch those are the same tree, so expect the trimmed run (see [Trimming CI for deploy-test](#trimming-ci-for-deploy-test)) to run twice per release.

3. **Review and merge.** Squash-merge once **both** CI and **Deploy Test** are green on the PR. Pushing a fix to the branch re-runs both checks. The branch does not need to be up to date with `main`; the gate in the next step covers a merge that lands in between.

   The merge checklist is the enforcement here, not branch protection: required status checks are configured per _base_ branch, so requiring Deploy Test on `main` would block every PR — the check only ever runs on `release/**`.

4. **Tag and publish — automatic.** Merging the release PR _is_ the release decision. What ships is the squash commit on `main`, so that is what [`scripts/release-gate.mjs`](../scripts/release-gate.mjs) gates before `release-tag.yml` tags it:
   - **CI must pass that exact commit**: its latest `ci.yml` run on `main` must have succeeded, so a later weekly run that fails outranks an earlier pass. `ci.yml` never cancels a run on `main`; see its `concurrency` comment. `release-prepare.yml` applies the same check (`--ci-only`) to the commit it cuts from.
   - **Deploy Test must pass a commit with the same tree.** If nothing merged between cutting the branch and merging it, the squash commit has the release branch's tree, so the PR's deploy counts and nothing re-runs. If something did, the gate force-pushes the merged commit to `release/vX.Y.Z`, which runs Deploy Test on exactly what will ship, and tags when that passes.

   The tag invokes `release.yml`, which creates the GitHub Release and publishes to npm. `release-tag.yml` listens to both CI and Deploy Test, so whichever finishes last triggers the tag. A gate that fails (CI or the re-run deploy red on the merged commit) fails the **Release Tag** run and nothing is tagged. Re-run the failed check, or dispatch **Release Tag** with the commit's SHA to re-evaluate. If the failure is real, fix forward and cut a new release.

#### Bumping the minor version in 0.x (breaking change)

SemVer treats the minor segment of a `0.x` version like a major: `^0.1.0` means `>=0.1.0 <0.2.0`. `nx release` therefore cannot auto-update cross-package peer-dep ranges across a 0.x minor bump — `preserveMatchingDependencyRanges` blocks it.

For a 0.x minor bump (e.g. `0.5.x` → `0.6.0`), trigger **Release Prepare** with both inputs:

| Input            | Value   |
| ---------------- | ------- |
| `specifier`      | `0.6.0` |
| `bump-peer-deps` | ✓       |

The workflow rewrites every internal `@composurecdk/*` peer-dep range to `^0.6.0` before versioning, then runs `nx release version --specifier=0.6.0`. All changes land in a single `chore(release): v0.6.0` commit.

Patch releases within the same minor (`0.6.0` → `0.6.1`) need neither input.

#### `RELEASE_PR_TOKEN` (required)

The automated chain depends on a fine-grained PAT stored as repository secret `RELEASE_PR_TOKEN`. Three reasons, all the same underlying rule — per [GitHub's rules][gha-token-rules], anything authenticated with `GITHUB_TOKEN` does not fire downstream workflow triggers:

- **Tag push triggers `release.yml`.** Without the PAT, `release-tag.yml` would tag the commit but `release.yml` would never publish.
- **Release-branch push triggers `deploy-test.yml`.** Without the PAT, the release gate would silently never run — the PR would simply have no Deploy Test check, and a merged commit `release-tag.yml` re-pushes would never deploy.
- **PR auto-CI.** PRs opened by `GITHUB_TOKEN` do not trigger `pull_request` workflows, so CI would not run on the release PR until someone re-opened it. The PAT-opened PR triggers CI normally.

Create a fine-grained PAT (or GitHub App) scoped to this repo with `contents:write` and `pull_requests:write`, store it as `RELEASE_PR_TOKEN`. Track its expiry — when it lapses, `release-prepare.yml` will start failing at **Push release branch**, and `release-tag.yml` at the step that writes the tag or branch.

#### Manual fallback

`release.yml` keeps its `push: tags: v*.*.*` trigger as an escape hatch — pushing a `vX.Y.Z` tag manually (typically by an admin with permission to push tags through branch protection) bypasses the automated chain and goes straight to Release + publish. deploy-test gates the release branch, not the tag or the publish, so a hand-pushed tag skips it entirely: run **Deploy Test** via `workflow_dispatch` first if you take this route.

[gha-token-rules]: https://docs.github.com/en/actions/security-guides/automatic-token-authentication#using-the-github_token-in-a-workflow

### Release notifications

[`release-notify.yml`](../.github/workflows/release-notify.yml) listens for a successful Release run and posts one comment per issue that release addressed:

> Addressed in **v0.9.1** — see the [release notes](https://github.com/laazyj/composureCDK/releases/tag/v0.9.1).
>
> Published to npm as `@composurecdk/*@0.9.1`.

Which issues those are is worked out by [`scripts/release-issue-comments.mjs`](../scripts/release-issue-comments.mjs) (`npx nx release:issue-comments`) from the published release body — see its header for the discovery rules and why the release body, rather than `CHANGELOG.md`, is the source. Every comment carries a hidden `<!-- composurecdk-release: vX.Y.Z -->` marker, so nothing is ever posted twice; issues are commented on whatever their state, since a closed one is exactly the case worth announcing.

Notes:

- **Re-running is safe and is the fix for a partial failure.** The script exits non-zero if any comment fails to post, and the release is already out by then. Re-run the workflow, or trigger it by hand: **Actions → Release Notify → Run workflow**, with the tag (e.g. `v0.9.1`).
- Preview against any past release without posting:

  ```sh
  node scripts/release-issue-comments.mjs --tag=v0.9.1 --repo=laazyj/composureCDK --dry-run
  ```

- Like `coverage-comment.yml`, this workflow must exist on the **default branch** to fire — `workflow_run` always dispatches the default-branch copy, so changes to it are not exercised by the PR that introduces them.

### npm publishing setup

Publishing uses [trusted publishers](https://docs.npmjs.com/trusted-publishers/) (OIDC) — no long-lived npm tokens. Trusted publishers cannot be configured until each package exists on the registry, so the first publish must use token or OTP auth.

**One-time setup:**

1. Create the `@composurecdk` org on [npmjs.com](https://www.npmjs.com).
2. Create a GitHub Environment called `npm` on the repository.
3. Initial publish from a local checkout:

   ```sh
   # Option A: granular access token, type "Automation" (no OTP prompt),
   # scoped to the @composurecdk org.
   npm config set //registry.npmjs.org/:_authToken=YOUR_AUTOMATION_TOKEN
   npx nx release publish
   npm config delete //registry.npmjs.org/:_authToken

   # Option B: OTP from authenticator app
   npm login
   npx nx release publish --otp=CODE
   ```

4. Configure a trusted publisher for each package:

   ```sh
   npm trust github @composurecdk/<name> --file release.yml --repo laazyj/composureCDK --env npm --allow-publish
   ```

   `--allow-publish` is required by npm 11.6+ (`npm trust` no longer defaults to a permission). Use `--allow-publish` to match the release flow, which publishes immediately-installable versions; `--allow-stage-publish` would only permit staged publishes that need a separate promotion step.

**Adding a new package:**

1. Add `"publishConfig": { "access": "public" }` to its `package.json`, and do not mark it `private` ([Versioning](#versioning)).
2. Publish only the new package once. A full `npx nx release publish` also works — nx skips any package whose current version is already on the registry — but naming the project keeps the blast radius to the one package you intend to publish:

   ```sh
   # Option A: automation token
   npm config set //registry.npmjs.org/:_authToken=YOUR_AUTOMATION_TOKEN
   npx nx run @composurecdk/<name>:nx-release-publish
   npm config delete //registry.npmjs.org/:_authToken

   # Option B: OTP
   npx nx run @composurecdk/<name>:nx-release-publish --otp=CODE
   ```

3. Configure its trusted publisher (same `npm trust` command as above).

## Stack naming convention

All example stacks use the `ComposureCDK-` prefix (e.g. `ComposureCDK-MockApiStack`). The deploy-test IAM role scopes permissions via the `aws:cloudformation:stack-name: ComposureCDK-*` tag condition, and the smoke test discovers stacks by prefix — new examples are covered automatically.

## Setting up the sandbox account

One-time setup for the deploy-test workflow.

### 1. Bootstrap CDK

Bootstrap every region the workflow deploys into. Currently:

- The sandbox primary region (whatever `AWS_REGION` is set to on the `sandbox` GitHub environment), and
- `us-east-1`, required by `ComposureCDK-DnsZoneStack` because Route 53 query logging only accepts log groups in that region.

```sh
npx cdk bootstrap aws://ACCOUNT_ID/REGION
npx cdk bootstrap aws://ACCOUNT_ID/us-east-1
```

### 2. Deploy the OIDC stack

`.github/cloudformation/github-oidc-role.yml` creates a GitHub OIDC provider (or references an existing one) and a least-privilege IAM role scoped to `ComposureCDK-*` stacks. The role, managed policy, and OIDC provider are global IAM resources, so this stack only needs to be deployed **once**, regardless of how many regions the workflow targets. The policy's resource ARNs use `*` for the region segment; the security boundary is the `ComposureCDK-` tag-condition / stack-name pattern, not the region.

```sh
aws cloudformation deploy \
  --template-file .github/cloudformation/github-oidc-role.yml \
  --stack-name github-actions-oidc \
  --parameter-overrides GitHubOrg=laazyj RepoName=composureCDK \
  --capabilities CAPABILITY_NAMED_IAM
aws cloudformation update-termination-protection \
  --stack-name github-actions-oidc \
  --enable-termination-protection
```

Termination protection is enabled separately (CFN templates cannot self-protect). Without it, an accidental `delete-stack` on this stack would tear down the role mid-deploy and break every workflow run. Re-runs of `aws cloudformation deploy` are unaffected — termination protection only blocks deletion.

If the account already has a GitHub OIDC provider, pass its ARN to avoid a duplicate:

```sh
aws cloudformation deploy \
  --template-file .github/cloudformation/github-oidc-role.yml \
  --stack-name github-actions-oidc \
  --parameter-overrides \
    GitHubOrg=laazyj \
    RepoName=composureCDK \
    OIDCProviderArn=arn:aws:iam::ACCOUNT_ID:oidc-provider/token.actions.githubusercontent.com \
  --capabilities CAPABILITY_NAMED_IAM
```

Retrieve the `RoleArn` output:

```sh
aws cloudformation describe-stacks \
  --stack-name github-actions-oidc \
  --query 'Stacks[0].Outputs[?OutputKey==`RoleArn`].OutputValue' \
  --output text
```

### 3. Configure the GitHub Environment

Create a GitHub Environment called `sandbox` with:

| Variable       | Value                                          |
| -------------- | ---------------------------------------------- |
| `AWS_ROLE_ARN` | The `RoleArn` output from the OIDC stack       |
| `AWS_REGION`   | The region you bootstrapped (e.g. `eu-west-1`) |

Then restrict **which refs may deploy to it**. This is the control that actually holds the AWS credentials: the trust policy in `github-oidc-role.yml` scopes assumption to `repo:<org>/<repo>:environment:sandbox`, so any workflow that reaches the `sandbox` environment can assume the role. Set the environment's deployment branches to _selected branches and tags_ and allow exactly:

| Pattern     | Type   | Why                                               |
| ----------- | ------ | ------------------------------------------------- |
| `main`      | branch | Manual **Deploy Test** dispatch                   |
| `release/*` | branch | The release gate, on every release-branch push    |
| `v*.*.*`    | tag    | Kept for a hand-pushed tag on the manual fallback |

A wildcard like `*/*` would let any contributor push `anything/x` and obtain sandbox credentials. The flip side of the narrow list: **Deploy Test** can no longer be dispatched from a feature branch — merge to `main` or use a `release/` branch.

Add protection rules (e.g. required reviewers) as desired.

### 3a. Restrict release branches

Because a push to `release/**` now deploys by itself, pair the environment policy with a repository ruleset so contributors cannot create such a branch in the first place:

| Setting | Value                                                    |
| ------- | -------------------------------------------------------- |
| Target  | `refs/heads/release/**`                                  |
| Rules   | Restrict creations, restrict updates, restrict deletions |
| Bypass  | Repository admin                                         |

`release-prepare.yml` and `release-tag.yml` push with `RELEASE_PR_TOKEN`, which acts as its owner — so that owner must hold the bypass, or the workflows fail at the branch push. The two controls are complementary: the ruleset governs who can make a release branch, the environment policy governs what a release branch can reach.

### 4. Trigger the workflow

**Actions → Deploy Test → Run workflow**, select `sandbox`.

## Running locally

```sh
npx nx verify         # all CI checks in one go
npx nx prettier:check  # or run individually
npx nx run-many -t typecheck
npx nx run-many -t build
npx nx run-many -t check:exports
npx nx run-many -t lint
npx nx run-many -t test
```

`npx nx verify` chains the exact targets `ci.yml` runs, so a green `verify`
locally means a green CI. That is enforced rather than maintained: `npx nx
ci:covers-verify` fails if a gate joins `verify` without a matching step in
`ci.yml`. It is one-directional — CI may run more (`coverage:summary`, the
floor shards) — and it checks that a step exists, not that it runs. It also fails if a
job is missing from the **CI** job's `needs` (see [Required checks](#required-checks)). A husky `pre-push` hook runs `npx nx verify`
automatically — a regression cannot reach GitHub without the maintainer seeing
it first. The only checks `verify` cannot reproduce are the Consumer jobs on
other Node versions and the floor shards; `npx nx consumer:check` runs the
former on your Node.

`npx nx run-many -t lint` is `nx run-many -t lint` — a cached nx target like build and
test, so re-running it after an unrelated change fast-succeeds from cache
instead of re-linting the whole tree. Every package is linted in place, and
loose top-level files are linted by the `workspace-root` project (see
[AGENTS.md](../AGENTS.md#build-system)).

`check:exports` runs `attw` + `publint` per package against the built `dist/`,
catching broken or masquerading `exports` maps and dual-package issues. The
`@composurecdk/module-compat` package (run by `npx nx run-many -t test`) spawns `node` to
load every package under both `require()` and `import`, and synthesizes a CDK
app under each module system. Together they enforce the dual-publish standard
([ADR-0007](adr/0007-dual-esm-cjs-publishing.md)).

Deploy examples to your own account:

```sh
npx nx build examples
npx nx deploy examples -- --all
```

Run the smoke test against your environment (needs AWS CLI on `PATH`, credentials configured, region set via `AWS_REGION` / `AWS_DEFAULT_REGION` / `aws configure`):

```sh
node scripts/smoke-test.mjs
```

It verifies all `ComposureCDK-*` stacks are healthy and that each API Gateway endpoint responds. Tear down with:

```sh
npx nx cdk examples -- destroy --all
```

## Security notes

- **OIDC everywhere** — both AWS and npm. No long-lived credentials in GitHub.
- **Environment-scoped trust** — the AWS role restricts assumption to the `sandbox` environment; npm trusted publishers restrict publishing to `release.yml` in the `npm` environment.
- **Tag-based resource scoping** — Lambda, CloudWatch Logs, and IAM permissions use `aws:cloudformation:stack-name` tag conditions limited to `ComposureCDK-*`. The Neptune smoke test's `ssm:SendCommand` is likewise scoped to bastion instances carrying that tag (the `AWS-RunShellScript` document is granted separately). SQS, SNS, and DynamoDB smoke-test access is ARN-scoped to the sandbox account (CloudFormation system tags don't propagate to SQS or SNS in a form IAM evaluates, and DynamoDB does not support tag-based authorization for data-plane actions at all). The fulfilment smoke test's `events:PutEvents` is limited to the default bus and conditioned on the example's own `events:source`. The telemetry-pipeline smoke test's `kinesis:PutRecord` is scoped to streams named `ComposureCDK-*` (a stream's ARN carries its name, and the example sets one with that prefix), and the `kms:GenerateDataKey` its customer-managed key needs is conditioned on `kms:ViaService` being Kinesis and on the encryption context naming a `ComposureCDK-*` stream. Read-only describes that AWS does not support resource-level permissions for — EC2 `Describe*`, `rds:DescribeDBClusters`, `ssm:GetCommandInvocation`, `cloudformation:ListStacks` — are granted on `*`, as is `cloudfront:GetResponseHeadersPolicy`, which reads AWS's managed policies for the [drift check](#security-headers-drift).
- **npm provenance** — published packages include provenance attestations linking them to this repo and workflow run.
- **Action pinning** — all GitHub Actions are pinned by commit SHA, kept current by Dependabot with a seven-day cooldown.
- **Workflow audit** — zizmor checks every workflow and the Dependabot config on each PR (see [Auditing the workflows](#auditing-the-workflows)).
- **Dependency review** — a PR cannot introduce a known vulnerability (see [Dependency review](#dependency-review)).
- **No release code on disk with the PAT** — `release-tag.yml` runs on `workflow_run`, so the commit it is handed is chosen by whatever triggered the run. It never fetches or checks out that commit. It checks out the default branch with `persist-credentials: false`, the gate confirms the commit is on `main`, and the tag and release-branch refs are written through the REST API. `RELEASE_PR_TOKEN` is held only in those two steps' env.
- **Forks cannot start privileged listeners** — `workflow_run` matches by workflow name and runs with this repository's credentials, and a fork's pull request can add a trigger to a workflow of any name. So `sandbox-cleanup.yml`, `release-tag.yml` and `release-notify.yml` run only when the triggering run's `head_repository.id` is this repository's. `coverage-comment.yml` serves fork PRs by design, and trusts nothing they send (see [Coverage reporting](#coverage-reporting)).
- **`@claude` can write** — only an owner or member can start `claude.yml`, but Claude then holds an app token that can push, and reads text by other people. Read an outsider's issue before mentioning `@claude` on it.
- **PAT kept from dependency steps** — `release-prepare.yml` has to run nx, so it installs with `--ignore-scripts` and gives `RELEASE_PR_TOKEN` only to the steps that push the branch and open the PR, never to `.git/config`. Those steps share a runner with the earlier ones, so this narrows the exposure rather than isolating the PAT.
- **Concurrency** — deploy-test uses `cancel-in-progress: false` so an in-flight deployment cannot be interrupted into an inconsistent state.
