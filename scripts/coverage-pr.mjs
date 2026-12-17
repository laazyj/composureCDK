#!/usr/bin/env node

/**
 * `coverage-pr` — pick the pull request `coverage-comment.yml` may comment on,
 * from pull requests GitHub gave it: `workflow_run.pull_requests`, or the REST
 * API's open pull requests from the run's head branch. Never from the artifact,
 * which a PR's own CI wrote. See docs/ci.md#coverage-reporting.
 *
 * Reads the candidates as JSON on stdin and the CI run from the environment
 * (HEAD_SHA, HEAD_BRANCH, HEAD_REPO_ID, REPO_ID, SOURCE). With exactly one
 * match it writes `number=<n>` to $GITHUB_OUTPUT. Otherwise it warns and
 * writes nothing, so the comment is skipped and the run stays green.
 */

import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Numbers of the pull requests whose head is exactly the commit, branch and
 * repository CI ran on, and whose base is this repository. Both candidate
 * sources carry `head.repo.id` and `base.repo.id`; neither carries a repo's
 * full name in `workflow_run.pull_requests`.
 */
export function matchingPullRequests(prs, { sha, branch, headRepoId, baseRepoId }) {
  return prs
    .filter(
      (pr) =>
        pr.head?.sha === sha &&
        pr.head?.ref === branch &&
        pr.head?.repo?.id === headRepoId &&
        pr.base?.repo?.id === baseRepoId &&
        Number.isSafeInteger(pr.number),
    )
    .map((pr) => pr.number);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { HEAD_SHA, HEAD_BRANCH, HEAD_REPO_ID, REPO_ID, SOURCE, GITHUB_OUTPUT } = process.env;
  const numbers = matchingPullRequests(JSON.parse(readFileSync(0, "utf8")), {
    sha: HEAD_SHA,
    branch: HEAD_BRANCH,
    headRepoId: Number(HEAD_REPO_ID),
    baseRepoId: Number(REPO_ID),
  });
  if (numbers.length === 1) {
    console.log(`Commenting on #${numbers[0]}, found in ${SOURCE}.`);
    appendFileSync(GITHUB_OUTPUT, `number=${numbers[0]}\n`);
  } else {
    console.log(
      `::warning::${numbers.length} pull requests in ${SOURCE} have head ${HEAD_SHA} on ${HEAD_BRANCH}, so the comment has no single target. Not commenting.`,
    );
  }
}
