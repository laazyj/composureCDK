import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { TEMPLATE_TEXT_FIELDS } from "../src/policies/template-text-fields.js";

// `import.meta` is banned in `src/` (it has no CommonJS emit) but tests are
// never published, and this needs a path relative to the package rather than
// the working directory the runner happens to use.
const README = join(dirname(fileURLToPath(import.meta.url)), "..", "README.md");

/**
 * The README's "What it checks" table, as one `[type, fields]` entry per
 * resource type it names. A row may list several types sharing the same
 * fields; each must be spelled in full, so the reverse check below catches a
 * shorthand like `Stage` rather than guessing its namespace.
 */
function documentedFields(): [string, string[]][] {
  const section = readFileSync(README, "utf8").split("### What it checks")[1]?.split("\n### ")[0];
  if (!section) throw new Error('README has no "What it checks" section');

  const codeSpans = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  return section
    .split("\n")
    .filter((line) => line.startsWith("| `"))
    .flatMap((line) => {
      const [, types = "", fields = ""] = line.split("|");
      return codeSpans(types).map((type): [string, string[]] => [type, codeSpans(fields).sort()]);
    });
}

/**
 * Nothing else keeps the README's table in step with the registry the policy
 * actually reads, and it has drifted before: a type checked but not listed
 * leaves consumers unaware their text is policed.
 */
describe("templateTextPolicy field documentation", () => {
  const documented = documentedFields();

  it.each(Object.entries(TEMPLATE_TEXT_FIELDS))(
    "%s is listed in the README with its fields",
    (type, fields) => {
      expect(documented.filter(([t]) => t === type).map(([, f]) => f)).toEqual([
        [...fields].sort(),
      ]);
    },
  );

  it("lists each type once, and none the registry lacks", () => {
    expect(documented.map(([type]) => type).sort()).toEqual(
      Object.keys(TEMPLATE_TEXT_FIELDS).sort(),
    );
  });
});
