import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCoverageData, renderCoverageTable } from "./coverage-table.mjs";

const metric = (covered, total) => ({ covered, total });
const pkg = (name, covered = 9, total = 10) => ({
  name,
  total: {
    statements: metric(covered, total),
    branches: metric(covered, total),
    functions: metric(covered, total),
    lines: metric(covered, total),
  },
});

describe("parseCoverageData", () => {
  it("keeps only the known fields", () => {
    const data = {
      packages: [{ ...pkg("core"), body: "<!-- x -->", total: { ...pkg("core").total, pct: 1 } }],
      skipped: ["examples"],
      comment: "<!-- marker -->",
    };
    assert.deepEqual(parseCoverageData(data), { packages: [pkg("core")], skipped: ["examples"] });
  });

  for (const [why, name] of [
    ["an HTML comment", "<!-- Sticky Pull Request Comment coverage -->"],
    ["a link", "[core](https://example.com)"],
    ["a mention", "@someone"],
    ["a newline", "core\n## Approved"],
    ["a table cell break", "core | 100%"],
    ["an empty name", ""],
  ]) {
    it(`rejects a package name holding ${why}`, () => {
      assert.throws(() => parseCoverageData({ packages: [pkg(name)], skipped: [] }), {
        message: /packages\[0\]\.name is not a package name/,
      });
      assert.throws(() => parseCoverageData({ packages: [], skipped: [name] }), {
        message: /skipped\[0\] is not a package name/,
      });
    });
  }

  for (const [why, value] of [
    ["a string", "9"],
    ["a fraction", 9.5],
    ["a negative", -1],
    ["missing", undefined],
  ]) {
    it(`rejects a count that is ${why}`, () => {
      const bad = pkg("core");
      bad.total.lines.covered = value;
      assert.throws(() => parseCoverageData({ packages: [bad], skipped: [] }), {
        message: /packages\[0\]\.total\.lines\.covered is not a count/,
      });
    });
  }

  it("rejects more covered than total", () => {
    assert.throws(() => parseCoverageData({ packages: [pkg("core", 11, 10)], skipped: [] }), {
      message: /covers more than its total/,
    });
  });

  it("rejects a missing list", () => {
    assert.throws(() => parseCoverageData({ packages: [] }), { message: /skipped/ });
    assert.throws(() => parseCoverageData([]), { message: /not an object/ });
  });
});

describe("renderCoverageTable", () => {
  it("totals packages by summed counts, not averaged percentages", () => {
    const table = renderCoverageTable({
      packages: [pkg("core", 1, 1), pkg("iam", 0, 3)],
      skipped: [],
    });
    assert.match(table, /Overall line coverage: \*\*25\.00%\*\* across 2 package\(s\)\./);
    assert.match(table, /\| \*\*Total\*\* \| 🔴 25\.00% \|/);
  });

  it("names the commit it measured when given one", () => {
    const commit = "282b27c".padEnd(40, "0");
    const table = renderCoverageTable({ packages: [pkg("core")], skipped: [] }, commit);
    assert.ok(table.startsWith(`## Coverage\n\nMeasured on commit ${commit}.\n\n`));
    assert.doesNotMatch(renderCoverageTable({ packages: [pkg("core")], skipped: [] }), /commit/);
  });

  it("rejects a commit that is not a full lowercase SHA", () => {
    for (const commit of ["282b27c", "282B27C".padEnd(40, "0"), "<!-- x -->"]) {
      assert.throws(() => renderCoverageTable({ packages: [], skipped: [] }, commit), {
        message: /Not a full commit SHA/,
      });
    }
  });

  it("marks a metric that measured nothing as n/a", () => {
    const table = renderCoverageTable({ packages: [pkg("core", 0, 0)], skipped: ["examples"] });
    assert.match(table, /\| core \| ⚠️ n\/a \(nothing measured\) \|/);
    assert.match(table, /Overall line coverage: \*\*n\/a\*\*/);
    assert.match(table, /_No coverage reported for: examples\._/);
  });
});
