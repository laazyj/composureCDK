#!/usr/bin/env node

/**
 * Generates `packages/core/docs/policies.md`: the index of every policy the
 * library publishes (see docs/architecture.md#policies).
 *
 * A policy is a function exported from a published package's entry whose name
 * ends in `Policy` (ADR-0002). The guides and rules don't name each one, so
 * they don't change when a policy is added. They point here instead. The file
 * ships in `@composurecdk/core`, which is released with every other package,
 * so the copy a consumer has installed lists the policies of their version.
 *
 * Each row is read from the built output: the export itself, the first
 * sentence of its TSDoc, and the heading of its section in the package README.
 * A policy without a short summary or a README section fails the run, so the
 * index can't hold an entry nobody documented. Because it reads `dist`, run
 * `npx nx run-many -t build` first.
 *
 * - default: write the index.
 * - `--check`: regenerate in memory and exit non-zero if the committed file is
 *   stale. Run by `npx nx catalogue:check`, which `npx nx verify` and CI run.
 *
 * Usage:
 *   node scripts/gen-policy-catalogue.mjs
 *   node scripts/gen-policy-catalogue.mjs --check
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { format, resolveConfig } from "prettier";

import { published, repositoryUrl } from "./published-packages.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = join(REPO_ROOT, "packages", "core", "docs", "policies.md");
const RELATIVE_OUTPUT = "packages/core/docs/policies.md";

/** What a policy's export is named. */
export const POLICY_NAME = /^[a-z][A-Za-z0-9]*Policy$/;

/** The longest summary the index takes, so a row stays one line of intent. */
const MAX_SUMMARY = 200;

/**
 * The first sentence of the TSDoc on `export declare function <name>(` in a
 * declaration file, with `{@link}` tags reduced to their text, or `undefined`
 * when the function isn't declared there or has no comment.
 */
export function summaryOf(dts, name) {
  const at = dts.indexOf(`export declare function ${name}(`);
  if (at === -1) return undefined;
  const before = dts.slice(0, at).trimEnd();
  if (!before.endsWith("*/")) return undefined;
  const comment = before.slice(before.lastIndexOf("/**") + 3, -2);

  const paragraph = [];
  for (const line of comment.split("\n").map((l) => l.replace(/^\s*\*?\s?/, "").trim())) {
    if (line.startsWith("@") || (line === "" && paragraph.length > 0)) break;
    if (line !== "") paragraph.push(line);
  }
  const text = paragraph
    .join(" ")
    .replace(/\{@link\s+(?:[^|}]*\|\s*)?([^}]*)\}/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return /^.+?[.!?](?=\s|$)/.exec(text)?.[0];
}

/** The anchor GitHub gives a heading. */
export function slug(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/**
 * The anchor of the README heading that documents `name`: one whose text,
 * ignoring case, spaces and backticks, is the policy's name. So both
 * `## tagPolicy` and `## Topic Policy Conflict Policy` count.
 */
export function anchorOf(readme, name) {
  const wanted = name.toLowerCase();
  for (const match of readme.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const heading = match[1];
    if (heading.replace(/[`\s]/g, "").toLowerCase() === wanted) return slug(heading);
  }
  return undefined;
}

function declarationFiles(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(".d.ts"))
    .map((e) => join(e.parentPath, e.name));
}

async function discover() {
  const entries = [];
  const problems = [];
  for (const { dir, manifest } of published()) {
    const distIndex = join(dir, "dist", "esm", "index.js");
    if (!existsSync(distIndex)) {
      throw new Error(
        `Missing build output for ${manifest.name} (${distIndex}). Run \`npx nx run-many -t build\` first.`,
      );
    }
    const exports = await import(pathToFileURL(distIndex).href);
    const names = Object.keys(exports)
      .filter((k) => POLICY_NAME.test(k) && typeof exports[k] === "function")
      .sort();
    if (names.length === 0) continue;

    const declarations = declarationFiles(join(dir, "dist", "esm")).map((f) =>
      readFileSync(f, "utf8"),
    );
    const readme = readFileSync(join(dir, "README.md"), "utf8");
    for (const name of names) {
      const summary = declarations.map((d) => summaryOf(d, name)).find((s) => s !== undefined);
      const anchor = anchorOf(readme, name);
      const where = `${manifest.name}'s ${name}`;
      if (summary === undefined) {
        problems.push(`${where} has no TSDoc summary sentence.`);
      } else if (summary.length > MAX_SUMMARY) {
        problems.push(
          `${where}: the first sentence of its TSDoc is ${String(summary.length)} characters; ` +
            `keep it to ${String(MAX_SUMMARY)}, and put the detail in the sentences after it.`,
        );
      }
      if (anchor === undefined) {
        problems.push(`${where} has no section in ${manifest.name}'s README headed with its name.`);
      }
      entries.push({ package: manifest.name, dir: basename(dir), name, summary, anchor });
    }
  }
  if (problems.length > 0) {
    throw new Error(`Cannot index the library's policies:\n  ${problems.join("\n  ")}`);
  }
  return entries;
}

export function render(entries, repository) {
  const rows = entries
    .sort((a, b) => a.package.localeCompare(b.package) || a.name.localeCompare(b.name))
    .map(
      (e) =>
        `| \`${e.package}\` | [\`${e.name}\`](${repository}/blob/main/packages/${e.dir}/README.md#${e.anchor}) | ${e.summary.replace(/[\\|]/g, "\\$&")} |`,
    );

  return [
    "<!-- GENERATED by scripts/gen-policy-catalogue.mjs — do not edit. Run `npx nx catalogue`. -->",
    "",
    "# ComposureCDK policies",
    "",
    "A policy applies one rule to every matching construct under a scope, including the",
    "resources builders create internally. LAYER-5 in the [agent rules](agent-rules.md)",
    "says where to install one.",
    "",
    "This file ships in `@composurecdk/core`, so your installed copy,",
    "`node_modules/@composurecdk/core/docs/policies.md`, lists the policies of your version.",
    "Each policy is exported by the package in its row. That package's README, installed with",
    "it, says how to configure the policy in your version; the links below go to `main` on",
    "GitHub, which may be ahead of it.",
    "",
    "| Package | Policy | What it does |",
    "| --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

async function main() {
  const check = process.argv.includes("--check");
  const entries = await discover();
  const config = await resolveConfig(OUTPUT);
  const content = await format(render(entries, repositoryUrl()), {
    ...config,
    parser: "markdown",
  });

  if (check) {
    const current = existsSync(OUTPUT) ? readFileSync(OUTPUT, "utf8") : "";
    if (current !== content) {
      console.error(
        `${RELATIVE_OUTPUT} is out of date (${String(entries.length)} policies found). ` +
          "Run `npx nx catalogue` and commit the result.",
      );
      process.exit(1);
    }
    console.log(`${RELATIVE_OUTPUT} is up to date (${String(entries.length)} policies).`);
    return;
  }

  writeFileSync(OUTPUT, content);
  console.log(`Wrote ${RELATIVE_OUTPUT} (${String(entries.length)} policies).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
