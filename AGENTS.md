# Project Instructions

## Architecture

Read [docs/architecture.md](docs/architecture.md) first — it's the primary guide to the library's shape: lifecycle, builders, composition, refs, defaults, public API. For decisions that amend or add detail (and the rationale behind non-obvious patterns), see [docs/adr/](docs/adr/).

**ADRs are for architecturally significant decisions only** — ones that change the library's shape or bind work across packages. An implementation choice localised to one feature, or to a set of features inside a single package, does not get an ADR: document it in the package README and the PR body. Applying an existing pattern to a new service is not a new decision. Read [when to write an ADR](docs/adr/README.md#when-to-write-an-adr) before adding one; the default answer is no.

## Public APIs

Each package is published to npm on its own, so its exports and dependencies are what its consumers get: app authors, and builder authors writing their own builders. Reuse code freely within a package. Across packages, read [Public API](docs/architecture.md#public-api) before adding an export or a dependency: add to a package's public API only what its consumers need or will benefit from, and otherwise copy the code with a comment naming its source.

## Changing a guide rule

The rules for apps are written once, in the [catalogue of principles](docs/guide/principles.md), and restated in the [agent rules](packages/core/docs/agent-rules.md), the [review rubric](packages/core/docs/review-rubric.md), the [audit guide](packages/core/docs/audit.md) and [the guide](docs/guide/architecting-an-app.md). Agents and reviewers read the restatements, not the catalogue.

- **A change to what a rule says changes every line that states it, in the same PR.** That includes a feature PR that changes a rule along the way, and a line under another rule's ID that restates it.
- **Each restatement stands alone.** Copy a definition into the agent rule and rubric check that need it, rather than pointing to the catalogue.
- **`npx nx guide:drift` lists every line citing a rule your branch changes**, and whether you changed it. CI puts the same list in the **Guide rules** job summary on a PR ([docs/ci.md](docs/ci.md#guide-rules)). It reports only: read each line it lists, and change the ones that no longer say what the rule says.

## After making changes

Run the gates after each task, before presenting work for review:

```sh
npx nx run-many -t lint
npx nx prettier:check
npx nx actionlint          # only if you touched .github/workflows/
npx nx zizmor              # only if you touched .github/workflows/ or dependabot.yml
```

Auto-fix with `npx nx run-many -t lint -- --fix` and `npx nx prettier:write`. `actionlint` is separate because eslint does not read workflow files, and a broken workflow is one of the few things CI cannot catch for you; it needs `shellcheck >= 0.9` on `PATH`, which containers often lack — install it rather than skipping the gate. `zizmor` audits the same files for security problems; it skips when not on `PATH`, but CI does not, so fix or suppress its findings with a reason (see [docs/ci.md](docs/ci.md#auditing-the-workflows)). `npx nx verify` runs everything, and the pre-push hook runs it for you. When a task fails, nx prints a `full log:` path; read that file instead of re-running with `--output-style=static`.

## Build system

This is an nx monorepo and **nx is the only task runner**. Packages' targets are derived from their shape by [`tools/package-targets.mjs`](tools/package-targets.mjs); the workspace-wide gates are targets on the `workspace-root` project in [`project.json`](project.json). `npx nx verify` runs the lot, and is what the pre-push hook and CI run. The root `package.json` keeps five scripts (`build`, `test`, `lint`, `format`, `verify`) purely so the familiar commands work; each is a one-line forward to an nx target and nothing more. See [docs/build-system.md](docs/build-system.md) for why it is built this way — read it before changing `nx.json`, `project.json` or the plugin.

**Install dependencies with `npx -y npm@11 ci`**, not `npm install -g npm@11` — the self-upgrade fails in agent sandboxes.

Rules:

- **Never add a `scripts` block to a package.** It silently shadows the derived target and puts the task back behind `npm run`, which is what [#323](https://github.com/laazyj/composureCDK/issues/323) was. A root script is allowed only if it forwards to one nx target verbatim — no flags, no `&&`, no logic. Anything that needs configuration is a target, not a script.
- **The plugin supplies the command; `targetDefaults` in [`nx.json`](nx.json) supply the scheduling** (`dependsOn`, `cache`, `inputs`, `outputs`). A target unique to one package goes in that package's own `project.json`, not behind a conditional in the plugin.
- **The plugin must not import anything the repo builds** — nx loads it during graph construction. This is also why `@nx/eslint` is not used.
- **A new workspace-wide gate** is a target on `workspace-root`, and must be added to `verify`'s `dependsOn` and to `ci.yml`; `npx nx ci:covers-verify` fails otherwise.
- **A new source file outside `packages/`** must be covered by the `workspace-root` `lint` target in the root [`project.json`](project.json); a plain `.mjs` also needs adding to both lists that name it in `eslint.config.mjs`.
- **`sharedGlobals` must stay declared** in `namedInputs`, and `package.json` must stay in `production` — tshy reads its build config from there.

## Publishing & module format

Every publishable package ships dual ESM/CJS, built by `tshy` ([ADR-0007](docs/adr/0007-dual-esm-cjs-publishing.md)). Where a rule names an ESLint rule, you will be told — but knowing why saves a fight with the linter:

- **No `import.meta` or top-level `await` in `src/`** — neither emits to CommonJS (`composurecdk/no-cjs-incompatible-syntax`).
- **Cross-realm identity checks use a `Symbol.for(...)` brand, never `instanceof`** (`composurecdk/no-realm-bound-instanceof`) — the ESM and CJS copies of a package can both load in one process, for a relative import as much as a bare specifier. Brand a CDK L2 you cannot modify by reading its L1 instead (`CfnResource.isCfnResource` + `cfnResourceType`, [ADR-0011](docs/adr/0011-cross-component-relationship-guards.md)).
- **An exported `Error` subclass sets `name` to its class name, and its TSDoc says to catch it by `name`, not `instanceof`** (`composurecdk/error-name-matches-class`) — consumers hit the same realm hazard ([Errors](docs/architecture.md#errors)).
- **A prop re-declared only to widen it to `Resolvable` reads its inner type from CDK's own prop** (`composurecdk/redeclared-prop-must-track-cdk-type`) — `Resolvable<NonNullable<TopicProps["masterKey"]>>`, never `Resolvable<IKey>` — so it tracks the consumer's installed `aws-cdk-lib` ([ADR-0018](docs/adr/0018-re-declared-props-track-cdk-prop-types.md)). Keep the indexed access inline: a named alias puts an unnameable type into the emitted builder type and reintroduces [ADR-0001](docs/adr/0001-builder-type-emission.md)'s TS2883.
- **A new package** must be added to `@composurecdk/module-compat`'s `peerDependencies`, and to `cdk-flags.json`'s `modules` map.

## CDK feature flags

`cdk-flags.json` records a decision for every feature flag `aws-cdk-lib` ships for a service this repo wraps. Each entry is `adopted` (and set in [`packages/examples/cdk.json`](packages/examples/cdk.json)), `declined` or `no-effect`, and each needs a reason. `npx nx cdk-flags:check` fails when a CDK upgrade ships a flag with no entry, when a `recommended` value changes, or when a package has no `modules` entry. See [docs/cdk-feature-flags.md](docs/cdk-feature-flags.md) for what the statuses mean and how `no-effect` is measured.

- **A new package needs a `modules` entry** listing the aws-cdk-lib modules it wraps, `[]` if none. The check fails until it is there.
- **`npx nx cdk-flags:audit` is manual** — it synthesises the whole example app once per flag. Run it after a CDK upgrade, and whenever an example starts exercising something it did not before.

## Commits and pull requests

The log on `main` is what versions and release notes are generated from, and it is the audit record of what an agent changed ([#718](https://github.com/laazyj/composureCDK/issues/718)). Pull requests are squash-merged, by a `/squash` comment ([docs/ci.md](docs/ci.md#merging)): the PR title becomes the commit subject, and the branch's commit messages become its body. The **Commits** check enforces the rules below on every PR ([docs/ci.md](docs/ci.md#commits)), and an audit of each commit pushed to `main` checks that its message, and the attribution in it, survived the merge ([Auditing main](docs/ci.md#auditing-main)).

- **One PR is one release-notes entry, and one commit on its branch.** Fold review changes into that commit (`git commit --amend`, then `git push --force-with-lease`), on your own branch only. Its message _is_ the squash body, so write it for the log: what changed and why. The PR description is for reviewers.
- **Two release-notes entries means two PRs.** Stack the second on the first's branch, and merge from the bottom up. Never merge another PR into your branch, and never revert work on a branch to move it into another PR: open that PR from the right base instead.
- **The body changes the release, not just the log.** nx reads all of it. `BREAKING CHANGE:` makes the release breaking, so write it only alongside `!` in the title. `This reverts commit <sha>.` turns the entry into a revert, so write it only in a revert. nx matches both as plain text, so quoting them in prose counts too: describe them ("a breaking-change footer") instead. Put `Closes #N` in the commit footer: the copy in the PR description never reaches `main`. When several PRs deliver one issue, the earlier ones say `Refs #N` and the last says `Closes #N`, so the release notes link the issue and the release notification reaches it.
- **An agent's commit ends with an attribution block** as its last paragraph, with no blank line inside it. It replaces any attribution format your harness suggests. It applies even when you commit under a person's git identity: a PR on an agent branch, or whose description says it was generated by an agent, fails the **Commits** check without it. It has two trailers:
  - `Co-authored-by:` names the agent and the address its vendor commits from, with no model or version in it. That way GitHub credits it consistently, and nx keeps it out of the release notes' "Thank You" list (nx recognises Anthropic, Amp, Cursor, OpenHands and the Copilot coding agent).
  - `Agent-Session:` identifies the session that produced the commit. Give its URL when the agent has one. Otherwise, give the tool and its version, and the model and its version, as `<tool> <version>; model <model> <version>`.

  For Claude Code in the cloud, the block is:

  ```text
  Co-authored-by: Claude <noreply@anthropic.com>
  Agent-Session: https://claude.ai/code/session_…
  ```

  For an agent with no session URL, it looks like this:

  ```text
  Co-authored-by: ExampleAgent <agent@example.com>
  Agent-Session: ExampleAgent CLI 1.4.2; model example-coder 2026-06
  ```

  For Claude, use exactly `Co-authored-by: Claude <noreply@anthropic.com>`. That is the spelling GitHub's squash dialog writes when Claude authored the branch's commits, so the two de-duplicate instead of doubling. Add one `Agent-Session` line for each session that worked on the commit. The person who merges is recorded as the squash commit's author, which names the accountable human.

## Release artefacts

`CHANGELOG.md` files (root and per-package) are generated by the release process. Never edit them by hand; describe behaviour changes in the PR body and commit message instead, and the release tooling will compose the entry.

## Adding a new example

Examples are simplified real-world applications, not feature showcases — anything that demonstrates one resource or one feature belongs in a package README instead. The bar and the five-step checklist (stack naming, registration, the smoke test, the IAM grant) live in [packages/examples/README.md](packages/examples/README.md#adding-an-example). Read it before adding one.

Two obligations reach outside that package:

- **The smoke test's IAM statement lands in a hand-deployed stack.** Say so in the PR — [`github-oidc-role.yml`](.github/cloudformation/github-oidc-role.yml) must be redeployed before the next `deploy-test` run, or the check fails with `AccessDenied`.
- **Run `npx nx cdk-flags:audit` once it synthesises.** A new stack can make a feature flag that changed nothing start mattering, and the `no-effect` verdicts are measured against these stacks.
