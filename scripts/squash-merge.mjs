#!/usr/bin/env node

/**
 * `squash:merge` — squash-merge a pull request with the message main should
 * keep: the PR title and number, and the branch's one commit message as the
 * body, word for word. Run by `squash-merge.yml` when someone comments
 * `/squash`, so no merge dialog can empty the body or move its trailers. See
 * docs/ci.md#merging.
 *
 * It refuses, saying why in a comment on the pull request, unless
 * `commenterRefusal` and `squashMergeVerdict` in commit-rules.mjs find
 * nothing. It merges only the head and title the pull request had when
 * `/squash` was posted (`SQUASH_AT`, `PR_TITLE`): the head is the latest push
 * to its branch before then, from the repository activity API.
 *
 * `squash:wait` (`--wait`) runs first, so a `/squash` posted before the
 * required checks finish merges once they pass. It polls until no required
 * check is running, and refuses for the same reasons as the merge. It reads
 * the commenter's permission with `GH_TOKEN` only to refuse early: the merge
 * reads it again with `MERGE_TOKEN`, and decides.
 *
 * After merging, it closes the issues the message's closing footers name,
 * which GitHub does not.
 *
 * `GH_TOKEN` reads the pull request, comments on it and closes the issues.
 * `MERGE_TOKEN`, a PAT, checks the commenter's permission and merges: a merge
 * made with `GITHUB_TOKEN` starts no workflows, and the release gate needs CI
 * to run on the commit. `DRY_RUN=1` prints the verdict and message instead, using
 * `GH_TOKEN` throughout.
 *
 * Usage:
 *   GITHUB_REPOSITORY=owner/name PR_NUMBER=<n> COMMENTER=<login> \
 *     DRY_RUN=1 npx nx squash:merge
 */

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import {
  closedIssues,
  commenterRefusal,
  headWhenPosted,
  pullRequestAgentSignal,
  squashMergeVerdict,
  squashMessage,
  toCommit,
} from "./commit-rules.mjs";

const { GITHUB_REPOSITORY: repo, PR_NUMBER: number, COMMENTER: login } = process.env;
const dryRun = process.env.DRY_RUN === "1";
const wait = process.argv.includes("--wait");
const mergeToken = dryRun ? undefined : process.env.MERGE_TOKEN;
// How long the wait polls for, and how often. CI takes about ten minutes.
const WAIT_MINUTES = 45;
const POLL_SECONDS = 60;
if (!repo || !/^\d+$/.test(number ?? "") || !login) {
  console.error("::error::GITHUB_REPOSITORY, a numeric PR_NUMBER and COMMENTER are all required.");
  process.exit(1);
}
if (!dryRun && !wait && !mergeToken) {
  console.error(
    "::error::MERGE_TOKEN is empty. Store a PAT as SQUASH_MERGE_TOKEN; see docs/ci.md#merging.",
  );
  process.exit(1);
}
// Without these the pin would fall back to the pull request as it is now,
// and merge what was pushed or retitled after `/squash`.
if (!dryRun && !(process.env.SQUASH_AT && process.env.PR_TITLE)) {
  console.error("::error::SQUASH_AT and PR_TITLE, from the `/squash` comment, are required.");
  process.exit(1);
}

const gh = (args, token) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: token ? { ...process.env, GH_TOKEN: token } : process.env,
  });
const api = (path, token) => JSON.parse(gh(["api", path], token));
const errorText = (error) => String(error.stderr || error.message).trim();
// Each page as the API returns it: an array for a list, an object for a search.
const pagesOf = (path) => JSON.parse(gh(["api", "--paginate", "--slurp", path]));

/** Log each reason as an error, and write `text` to the run summary. */
function report(reasons, text) {
  for (const reason of reasons) console.log(`::error::${reason}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text.join("\n")}\n`);
  }
}

/** Comment on the pull request, or only log the text on a dry run. */
function comment(text) {
  if (dryRun) console.log(text);
  else gh(["pr", "comment", number, "--repo", repo, "--body", text]);
}

/** A comment's text: a bold heading, then one bullet for each reason. */
const notice = (heading, reasons) => [heading, "", ...reasons.map((r) => `- ${r}`)];

/** Report on the pull request and the run summary, then stop. */
function refuse(heading, reasons) {
  const text = notice(`**\`/squash\` did not merge:** ${heading}`, reasons);
  report(reasons, text);
  comment(text.join("\n"));
  process.exit(1);
}

// The commenter's permission first, so a refusal reads nothing else. Only the
// merge's read, with `MERGE_TOKEN`, can let a merge through. The wait reads it
// with `GH_TOKEN` to refuse before waiting, and goes on if it cannot.
const permissionPath = `repos/${repo}/collaborators/${login}/permission`;
if (wait) {
  let permission;
  try {
    ({ permission } = api(permissionPath));
  } catch (error) {
    console.log(
      `::warning::Could not read ${login}'s permission; the merge checks it. ${errorText(error)}`,
    );
  }
  const refusal = permission && commenterRefusal(login, permission);
  if (refusal) refuse("it is not ready.", [refusal]);
} else {
  const { permission } = api(permissionPath, mergeToken);
  const refusal = commenterRefusal(login, permission);
  if (refusal) refuse("it is not ready.", [refusal]);
}

const readPr = () => api(`repos/${repo}/pulls/${number}`);
let pr = readPr();

/**
 * The head the pull request had when `/squash` was posted, from the pushes
 * to its branch in whichever repository holds it. The run starts about a
 * minute later, so `pr.head` may already be a later push.
 */
function headWhenSquashPosted(postedAt) {
  const head = pr.head.repo?.full_name;
  if (!head) refuse("it is not ready.", ["The pull request's head repository was deleted."]);
  const ref = encodeURIComponent(`refs/heads/${pr.head.ref}`);
  let activity;
  try {
    activity = pagesOf(`repos/${head}/activity?ref=${ref}&per_page=100`).flat();
  } catch (error) {
    refuse("it is not ready.", [`Could not read the pushes to \`${head}\`: ${errorText(error)}`]);
  }
  const sha = headWhenPosted(activity, postedAt);
  if (!sha) {
    refuse("it is not ready.", [
      `GitHub has recorded no push to \`${pr.head.ref}\` before \`/squash\` was posted at ${postedAt}.`,
    ]);
  }
  return sha;
}

// Only a dry run can lack SQUASH_AT or PR_TITLE, and it then judges the
// pull request as it is now.
const { SQUASH_AT: postedAt, PR_TITLE: postedTitle } = process.env;
const pinned = {
  sha: postedAt ? headWhenSquashPosted(postedAt) : pr.head.sha,
  title: postedTitle || pr.title,
};
// Read once: the commits belong to the pinned head, and a push moves it,
// which refuses. The ruleset is the source of truth for which checks must
// pass, so a check added there is required here too without a change here.
const commits = pagesOf(`repos/${repo}/pulls/${number}/commits`).flat().map(toCommit);
const requiredChecks = api(`repos/${repo}/rules/branches/${encodeURIComponent(pr.base.ref)}`)
  .filter((rule) => rule.type === "required_status_checks")
  .flatMap((rule) => rule.parameters.required_status_checks.map((check) => check.context));
const agentSignal = pullRequestAgentSignal({ body: pr.body, headRef: pr.head.ref });

/**
 * Poll the pull request until no required check is running, and return it.
 * Refuse as soon as anything else is in the way, or when the checks have
 * not finished after `minutes`: the merge passes 0, so it never waits.
 */
async function settle(minutes) {
  const deadline = Date.now() + minutes * 60_000;
  let said = false;
  for (;;) {
    const checkRuns = pagesOf(`repos/${repo}/commits/${pr.head.sha}/check-runs?per_page=100`);
    const { refusals, waiting } = squashMergeVerdict({
      pr,
      requiredChecks,
      checkRuns: checkRuns.flatMap((page) => page.check_runs),
      commits,
      agentSignal,
      pinned,
    });
    if (refusals.length > 0) refuse("it is not ready.", refusals);
    if (waiting.length === 0) return pr;
    if (Date.now() >= deadline) {
      refuse(
        minutes
          ? `its required checks did not finish within ${minutes} minutes.`
          : "it is not ready.",
        waiting,
      );
    }
    if (!said) {
      const run = `${process.env.GITHUB_SERVER_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`;
      const heading =
        `**\`/squash\` is waiting** for the required checks on \`${pinned.sha.slice(0, 7)}\`, ` +
        "and merges once they pass. It stops if a check fails, a commit is pushed or the title " +
        "changes. To stop it, mark the pull request as a draft, add the `blocked` label, or " +
        `cancel [the run](${run}).`;
      comment(notice(heading, waiting).join("\n"));
      said = true;
    }
    await sleep(POLL_SECONDS * 1000);
    pr = readPr();
  }
}

if (wait) {
  await settle(WAIT_MINUTES);
  console.log(`The required checks passed on ${pinned.sha.slice(0, 7)}.`);
  process.exit(0);
}
await settle(0);

const { subject, body } = squashMessage(pr.title, pr.number, commits);
const issues = closedIssues(body, repo);
if (dryRun) {
  console.log(`Would squash ${pinned.sha.slice(0, 7)} as:\n\n${subject}\n\n${body}`);
  console.log(`\nWould close: ${issues.map((n) => `#${n}`).join(", ") || "nothing"}`);
  process.exit(0);
}

try {
  const merged = JSON.parse(
    gh(
      [
        "api",
        "--method",
        "PUT",
        `repos/${repo}/pulls/${number}/merge`,
        "-f",
        "merge_method=squash",
        "-f",
        `sha=${pinned.sha}`,
        "-f",
        `commit_title=${subject}`,
        "-f",
        `commit_message=${body}`,
      ],
      mergeToken,
    ),
  );
  console.log(`Merged #${number} as ${merged.sha}: ${subject}`);
} catch (error) {
  // gh prints the API's reason: a push since the checks ran, a conflict, or a
  // token without the Workflows permission for a PR that changes a workflow.
  refuse("GitHub rejected the merge.", [errorText(error)]);
}

/** Whether the issue is closed now, or `false` if it cannot be read. */
function isClosed(issue) {
  try {
    return api(`repos/${repo}/issues/${issue}`).state === "closed";
  } catch {
    return false;
  }
}

// The merge has landed, so a failure here is reported, not refused: the run
// fails so it shows, and the issue is left for a person to close.
for (const issue of issues) {
  try {
    const { state, pull_request: isPullRequest } = api(`repos/${repo}/issues/${issue}`);
    if (isPullRequest || state !== "open") continue;
    gh([
      "api",
      "--method",
      "PATCH",
      `repos/${repo}/issues/${issue}`,
      "-f",
      "state=closed",
      "-f",
      "state_reason=completed",
    ]);
    console.log(`Closed #${issue}.`);
  } catch (error) {
    // A description that also names the issue makes GitHub close it as the
    // merge lands. When that close falls between the read and the write
    // above, the write fails with HTTP 422, but the issue is closed.
    if (isClosed(issue)) {
      console.log(`#${issue} was already closed.`);
      continue;
    }
    const reason = `Merged, but could not close #${issue}: ${errorText(error)}`;
    report([reason], [reason]);
    process.exitCode = 1;
  }
}
