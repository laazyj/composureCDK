import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchingPullRequests } from "./coverage-pr.mjs";

const run = { sha: "abc", branch: "feat", headRepoId: 5, baseRepoId: 1 };
const pr = (number, { state = "open", sha = "abc", ref = "feat", head = 5, base = 1 } = {}) => ({
  number,
  state,
  head: { sha, ref, repo: head === null ? null : { id: head } },
  base: { repo: { id: base } },
});

describe("matchingPullRequests", () => {
  it("finds the pull request whose head is the run's commit", () => {
    assert.deepEqual(matchingPullRequests([pr(7)], run), [7]);
  });

  it("finds a pull request merged before the listener ran", () => {
    const merged = { ...pr(7, { state: "closed" }), merged_at: "2026-12-17T15:04:47Z" };
    assert.deepEqual(matchingPullRequests([merged], run), [7]);
  });

  for (const [why, other] of [
    ["another commit, after a newer push", { sha: "new" }],
    ["a closed state, never merged", { state: "closed" }],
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
