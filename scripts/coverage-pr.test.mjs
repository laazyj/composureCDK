import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchingPullRequests } from "./coverage-pr.mjs";

const run = { sha: "abc", branch: "feat", headRepoId: 5, baseRepoId: 1 };
const pr = (number, { sha = "abc", ref = "feat", head = 5, base = 1 } = {}) => ({
  number,
  head: { sha, ref, repo: head === null ? null : { id: head } },
  base: { repo: { id: base } },
});

describe("matchingPullRequests", () => {
  it("finds the pull request whose head is the run's commit", () => {
    assert.deepEqual(matchingPullRequests([pr(7)], run), [7]);
  });

  for (const [why, other] of [
    ["another commit", { sha: "old" }],
    ["another branch", { ref: "main" }],
    ["another head repository", { head: 6 }],
    ["a deleted head repository", { head: null }],
    ["another base repository", { base: 99 }],
  ]) {
    it(`skips a pull request with ${why}`, () => {
      assert.deepEqual(matchingPullRequests([pr(7, other)], run), []);
    });
  }

  it("returns every match, so the caller can refuse an ambiguous run", () => {
    assert.deepEqual(matchingPullRequests([pr(7), pr(8), pr(9, { sha: "old" })], run), [7, 8]);
  });

  it("skips a number that is not an integer", () => {
    assert.deepEqual(matchingPullRequests([{ ...pr(7), number: "7" }], run), []);
  });
});
