#!/usr/bin/env node

/**
 * `coverage-summary` — merge every package's `coverage/coverage-summary.json`
 * (emitted by the vitest `json-summary` reporter, wired in
 * `vitest.config.base.ts`) into a single markdown table.
 *
 * Self-contained coverage reporting for PRs — no external service. Run after
 * `npx nx run-many -t test` in CI; the output is:
 *
 *   1. printed to stdout,
 *   2. written to `coverage/coverage-summary.md`,
 *   3. appended to `$GITHUB_STEP_SUMMARY` when present, so coverage also shows
 *      on the Actions run page, and
 *   4. written as data to `coverage/coverage-data.json`, which CI uploads for
 *      `coverage-comment.yml`.
 *
 * With `--from`, it renders the table from such a data file instead of the
 * packages: `coverage-comment.yml` builds the PR comment that way (see
 * docs/ci.md#coverage-reporting).
 *
 * Per-package pass/fail is already enforced by each `vitest.config.ts`'s
 * `perFile` thresholds during `npx nx run-many -t test`; this script only *reports*, it
 * does not gate.
 *
 * Usage:
 *   node scripts/coverage-summary.mjs                     # default output paths
 *   node scripts/coverage-summary.mjs --out=path.md       # custom markdown path
 *   node scripts/coverage-summary.mjs --from=data.json --out=comment.md --commit=<sha>
 */

import { readFileSync, readdirSync, writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCoverageData, renderCoverageTable } from "./coverage-table.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = join(repoRoot, "packages");

function arg(name) {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
}

const fromPath = arg("from");
const outPath = arg("out") ?? join(repoRoot, "coverage", "coverage-summary.md");
const commit = arg("commit");

// Discover packages that actually produced a coverage summary. Packages with
// no vitest run (or excluded from coverage) are simply absent — reported as a
// skipped count so silent gaps are visible.
function collect() {
  const packages = [];
  const skipped = [];
  for (const name of readdirSync(packagesDir).sort()) {
    const summaryPath = join(packagesDir, name, "coverage", "coverage-summary.json");
    let raw;
    try {
      raw = readFileSync(summaryPath, "utf8");
    } catch {
      skipped.push(name);
      continue;
    }
    // parseCoverageData drops the summary's other fields, pct among them.
    packages.push({ name, total: JSON.parse(raw).total });
  }
  return { packages, skipped };
}

const data = parseCoverageData(fromPath ? JSON.parse(readFileSync(fromPath, "utf8")) : collect());
if (!fromPath) {
  const dataPath = join(repoRoot, "coverage", "coverage-data.json");
  mkdirSync(dirname(dataPath), { recursive: true });
  writeFileSync(dataPath, `${JSON.stringify(data, null, 2)}\n`);
}

const markdown = renderCoverageTable(data, commit);
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, markdown);
process.stdout.write(markdown);

if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
}
