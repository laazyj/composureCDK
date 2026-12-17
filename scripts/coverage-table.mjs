/**
 * The coverage table's data and its markdown, kept apart from
 * `coverage-summary.mjs`'s file handling so `coverage-comment.yml` can rebuild
 * the PR comment from numbers rather than post markdown a PR's CI wrote.
 *
 * `parseCoverageData` is the trust boundary: it accepts only the shape below,
 * and returns a fresh object holding nothing else. Package names are limited
 * to the characters a `packages/` directory uses, and every other value is a
 * count, so the rendered table can carry no HTML, link, mention or hidden
 * marker whatever the artifact held.
 *
 *   { "packages": [{ "name": "core", "total": { "<metric>": { "covered": 9, "total": 10 }, … } }, …],
 *     "skipped": ["examples", …] }
 */

const METRICS = ["statements", "branches", "functions", "lines"];

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

function fail(message) {
  throw new Error(`Invalid coverage data: ${message}`);
}

function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseName(value, where) {
  if (typeof value !== "string" || !NAME.test(value)) fail(`${where} is not a package name`);
  return value;
}

function parseCount(value, where) {
  if (!Number.isSafeInteger(value) || value < 0) fail(`${where} is not a count`);
  return value;
}

function parseMetric(value, where) {
  if (!isObject(value)) fail(`${where} is not an object`);
  const covered = parseCount(value.covered, `${where}.covered`);
  const total = parseCount(value.total, `${where}.total`);
  if (covered > total) fail(`${where} covers more than its total`);
  return { covered, total };
}

/** Validate untrusted coverage data, returning a copy holding only known fields. */
export function parseCoverageData(data) {
  if (!isObject(data)) fail("not an object");
  if (!Array.isArray(data.packages)) fail("packages is not an array");
  if (!Array.isArray(data.skipped)) fail("skipped is not an array");
  return {
    packages: data.packages.map((pkg, i) => {
      if (!isObject(pkg) || !isObject(pkg.total)) fail(`packages[${i}] is not a package`);
      return {
        name: parseName(pkg.name, `packages[${i}].name`),
        total: Object.fromEntries(
          METRICS.map((m) => [m, parseMetric(pkg.total[m], `packages[${i}].total.${m}`)]),
        ),
      };
    }),
    skipped: data.skipped.map((name, i) => parseName(name, `skipped[${i}]`)),
  };
}

// Absolute-percentage buckets for the at-a-glance marker. Per-package
// thresholds live in each vitest.config.ts and are enforced by the test run
// itself — these are just a visual cue, not a gate.
function marker(pct) {
  if (pct >= 90) return "🟢";
  if (pct >= 75) return "🟡";
  return "🔴";
}

// 0/0 means the tests measured no code at all, which is not 0% coverage.
function pct({ covered, total }) {
  return total === 0 ? null : (covered / total) * 100;
}

function pctCell(metric) {
  const p = pct(metric);
  return p === null ? "⚠️ n/a (nothing measured)" : `${marker(p)} ${p.toFixed(2)}%`;
}

/**
 * Render parsed coverage data as the markdown table, headed by `commit`, the
 * full SHA the data was measured on, when given.
 */
export function renderCoverageTable({ packages, skipped }, commit) {
  const lines = ["## Coverage", ""];
  if (commit !== undefined) {
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`Not a full commit SHA: ${commit}`);
    lines.push(`Measured on commit ${commit}.`, "");
  }
  if (packages.length === 0) {
    lines.push(
      "No `coverage/coverage-summary.json` files found — did the test run produce coverage?",
    );
  } else {
    // Overall coverage = sum of covered / sum of total across packages, per
    // metric (a plain average of percentages would over-weight tiny packages).
    const overall = Object.fromEntries(
      METRICS.map((m) => [
        m,
        {
          covered: packages.reduce((sum, { total }) => sum + total[m].covered, 0),
          total: packages.reduce((sum, { total }) => sum + total[m].total, 0),
        },
      ]),
    );
    const overallLines = pct(overall.lines);
    const headline = overallLines === null ? "n/a" : `${overallLines.toFixed(2)}%`;

    lines.push(`Overall line coverage: **${headline}** across ${packages.length} package(s).`);
    lines.push("");
    lines.push("| Package | Statements | Branches | Functions | Lines |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const { name, total } of packages) {
      lines.push(`| ${name} | ${METRICS.map((m) => pctCell(total[m])).join(" | ")} |`);
    }
    lines.push(`| **Total** | ${METRICS.map((m) => pctCell(overall[m])).join(" | ")} |`);
    if (skipped.length > 0) {
      lines.push("");
      lines.push(`_No coverage reported for: ${skipped.join(", ")}._`);
    }
  }
  lines.push("");
  return lines.join("\n");
}
