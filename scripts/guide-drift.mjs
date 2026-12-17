#!/usr/bin/env node

/**
 * Reports, for each rule a branch changes in the catalogue of principles,
 * every line in the repo that cites it and whether the branch changed that
 * line. It reports only, and exits 0 unless git fails. See
 * docs/ci.md#guide-rules.
 *
 * Usage:
 *   node scripts/guide-drift.mjs [--base <ref>]
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The source of truth: each rule is a `### ID: …` heading. */
export const CATALOGUE = "docs/guide/principles.md";
/** A rule's heading in the catalogue, capturing its ID. */
export const RULE_HEADING = /^### ([A-Z]+-\d+):/gm;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXCERPT = 120;
/** Where a rule ID is history, test data or generated, not a statement of the rule. */
const NOT_STATEMENTS = [":!*CHANGELOG.md", ":!docs/adr/", ":!scripts/"];

/** Each rule's entry in a catalogue, by ID: from its heading to the next heading of level 1–3. */
export function ruleEntries(catalogue) {
  const entries = new Map();
  let current;
  for (const [index, line] of catalogue.split("\n").entries()) {
    const [heading] = line.matchAll(RULE_HEADING);
    if (heading) entries.set(heading[1], (current = { start: index + 1, lines: [] }));
    else if (/^#{1,3} /.test(line)) current = undefined;
    current?.lines.push(line);
  }
  return new Map(
    [...entries].map(([id, { start, lines }]) => [
      id,
      { start, end: start + lines.length - 1, text: lines.join("\n").trim() },
    ]),
  );
}

/** The rules whose entry was added, changed or removed, as `{ id, removed }`. */
export function changedRules(before, after) {
  const a = ruleEntries(before);
  const b = ruleEntries(after);
  return [...new Set([...b.keys(), ...a.keys()])]
    .filter((id) => a.get(id)?.text !== b.get(id)?.text)
    .map((id) => ({ id, removed: !b.has(id) }));
}

/** The new-file line numbers a zero-context unified diff adds or replaces. */
export function touchedLines(diff) {
  const touched = new Set();
  for (const [, start, count] of diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
    for (let line = Number(start); line < Number(start) + Number(count ?? 1); line++) {
      touched.add(line);
    }
  }
  return touched;
}

/**
 * The lines of one document that cite any of `ids`. `skip` gives, by ID, a
 * range of lines not to count: a rule's own entry, when the document is the
 * catalogue.
 */
export function citations(path, text, ids, touched, skip = new Map()) {
  const pattern = new RegExp(`\\b(?:${ids.join("|")})\\b`, "g");
  return text.split("\n").flatMap((line, index) => {
    const number = index + 1;
    const cited = [...new Set(line.match(pattern))].filter((id) => {
      const own = skip.get(id);
      return !(own && number >= own.start && number <= own.end);
    });
    return cited.map((id) => ({
      id,
      path,
      line: number,
      text: line,
      touched: touched.has(number),
    }));
  });
}

const cell = (text) => {
  const trimmed = text.trim();
  const short = trimmed.length > EXCERPT ? `${trimmed.slice(0, EXCERPT)}…` : trimmed;
  return short.replaceAll("|", "\\|");
};

/** The report as Markdown: one table per changed rule, the lines the branch left alone first. */
export function report(changed, found) {
  if (changed.length === 0) return "No rule in the catalogue changed on this branch.\n";
  const name = ({ id, removed }) => (removed ? `${id} (removed)` : id);
  const sections = changed.map((rule) => {
    const rows = found
      .filter((c) => c.id === rule.id)
      .sort((x, y) => Number(x.touched) - Number(y.touched))
      .map(
        (c) =>
          `| ${c.touched ? "changed" : "**not changed**"} | ${c.path}:${c.line} | ${cell(c.text)} |`,
      );
    const body =
      rows.length === 0
        ? "No other line cites it.\n"
        : `| On this branch | Where | Line |\n| --- | --- | --- |\n${rows.join("\n")}\n`;
    return `### ${name(rule)}\n\n${body}`;
  });
  return [
    "## Guide rules changed on this branch\n",
    `The catalogue entries for ${changed.map((rule) => `**${name(rule)}**`).join(", ")} changed or were removed. Each line below cites one of them. A line the branch didn't change may still be right: check that it says what the rule now says, and cites no removed rule.\n`,
    ...sections,
  ].join("\n");
}

function git(...args) {
  return execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function baseRef(argv) {
  const flag = argv.indexOf("--base");
  if (flag !== -1 && argv[flag + 1]) return argv[flag + 1];
  try {
    return git("merge-base", "HEAD", "origin/main").trim();
  } catch {
    throw new Error("No merge base with origin/main: fetch it, or pass --base <ref>.");
  }
}

/** The tracked files with a line citing one of `ids`, as they are in the working tree. */
function citingFiles(ids) {
  const patterns = ids.flatMap((id) => ["-e", id]);
  try {
    return git("grep", "-l", "-w", "-F", ...patterns, "--", ".", ...NOT_STATEMENTS)
      .split("\n")
      .filter(Boolean);
  } catch (error) {
    if (error.status === 1) return []; // No match.
    throw error;
  }
}

function main(argv) {
  const base = baseRef(argv);
  let before = "";
  try {
    before = git("show", `${base}:${CATALOGUE}`);
  } catch {
    // The catalogue is new on this branch, so every rule in it is.
  }
  const after = readFileSync(join(ROOT, CATALOGUE), "utf8");
  const changed = changedRules(before, after);
  const ids = changed.map((rule) => rule.id);
  const found =
    changed.length === 0
      ? []
      : citingFiles(ids).flatMap((path) =>
          citations(
            path,
            readFileSync(join(ROOT, path), "utf8"),
            ids,
            touchedLines(git("diff", "--unified=0", "--no-color", base, "--", path)),
            path === CATALOGUE ? ruleEntries(after) : undefined,
          ),
        );
  const markdown = report(changed, found);
  process.stdout.write(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  const untouched = found.filter((c) => !c.touched).length;
  if (process.env.GITHUB_ACTIONS && untouched > 0) {
    console.log(
      `::notice title=Guide rules::${untouched} line(s) cite a rule this PR changes and weren't changed. The job summary lists them.`,
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
