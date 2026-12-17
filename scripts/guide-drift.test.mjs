import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { changedRules, citations, report, ruleEntries, touchedLines } from "./guide-drift.mjs";

const catalogue = (alarmText) =>
  [
    "# Principles",
    "",
    "## Alarms",
    "",
    "### LAYER-5: Install policy once",
    "",
    "Alarm routing is ALARM-3's.",
    "",
    "### ALARM-3: Decide where alarms go once",
    "",
    alarmText,
    "",
    "## Dependencies",
    "",
    "Not part of a rule: ALARM-3.",
  ].join("\n");

describe("ruleEntries", () => {
  it("takes each entry from its heading to the next heading, at any level", () => {
    const entries = ruleEntries(catalogue("Route on the App."));
    assert.deepEqual([...entries.keys()], ["LAYER-5", "ALARM-3"]);
    assert.deepEqual(entries.get("LAYER-5"), {
      start: 5,
      end: 8,
      text: "### LAYER-5: Install policy once\n\nAlarm routing is ALARM-3's.",
    });
    assert.equal(entries.get("ALARM-3").end, 12);
  });
});

describe("changedRules", () => {
  it("finds a rule whose text changed, and no other", () => {
    assert.deepEqual(changedRules(catalogue("Route on the App."), catalogue("Route by ref.")), [
      { id: "ALARM-3", removed: false },
    ]);
  });

  it("finds an added rule", () => {
    assert.deepEqual(changedRules("", catalogue("x")), [
      { id: "LAYER-5", removed: false },
      { id: "ALARM-3", removed: false },
    ]);
  });

  it("finds a removed or renumbered rule, so the lines still citing it are listed", () => {
    const renumbered = catalogue("x").replace("ALARM-3:", "ALARM-11:");
    assert.deepEqual(changedRules(catalogue("x"), renumbered), [
      { id: "ALARM-11", removed: false },
      { id: "ALARM-3", removed: true },
    ]);
  });

  it("ignores a change outside every rule", () => {
    assert.deepEqual(changedRules(catalogue("x"), `${catalogue("x")}\nMore prose.`), []);
  });
});

describe("touchedLines", () => {
  it("reads the new-file lines from each hunk, with and without a count", () => {
    const diff = [
      "@@ -3 +3 @@",
      "-a",
      "+b",
      "@@ -10,0 +11,2 @@",
      "+c",
      "+d",
      "@@ -20,2 +22,0 @@",
    ].join("\n");
    assert.deepEqual([...touchedLines(diff)], [3, 11, 12]);
  });
});

describe("citations", () => {
  const text = [
    "- **LAYER-5** Route alarms (ALARM-3).",
    "- **ALARM-30** Another rule.",
    "- **ALARM-3** Route once.",
  ].join("\n");

  it("lists each line citing a changed rule, and whether it was touched", () => {
    assert.deepEqual(citations("rules.md", text, ["ALARM-3"], new Set([3])), [
      {
        id: "ALARM-3",
        path: "rules.md",
        line: 1,
        text: "- **LAYER-5** Route alarms (ALARM-3).",
        touched: false,
      },
      {
        id: "ALARM-3",
        path: "rules.md",
        line: 3,
        text: "- **ALARM-3** Route once.",
        touched: true,
      },
    ]);
  });

  it("leaves out a rule's own entry", () => {
    const own = new Map([["ALARM-3", { start: 3, end: 3 }]]);
    assert.deepEqual(
      citations("rules.md", text, ["ALARM-3"], new Set(), own).map((c) => c.line),
      [1],
    );
  });
});

describe("report", () => {
  it("says so when no rule changed", () => {
    assert.equal(report([], []), "No rule in the catalogue changed on this branch.\n");
  });

  it("lists the lines the branch left alone first, escaping table pipes", () => {
    const markdown = report(
      [{ id: "ALARM-3", removed: false }],
      [
        { id: "ALARM-3", path: "a.md", line: 1, text: "changed line", touched: true },
        { id: "ALARM-3", path: "b.md", line: 2, text: "left | alone", touched: false },
      ],
    );
    assert.match(
      markdown,
      /\| \*\*not changed\*\* \| b\.md:2 \| left \\\| alone \|\n\| changed \| a\.md:1 \|/,
    );
  });

  it("says when nothing else cites a changed rule", () => {
    assert.match(
      report([{ id: "ALARM-3", removed: false }], []),
      /### ALARM-3\n\nNo other line cites it\./,
    );
  });

  it("marks a removed rule", () => {
    const markdown = report(
      [{ id: "ALARM-3", removed: true }],
      [{ id: "ALARM-3", path: "a.md", line: 1, text: "see ALARM-3", touched: false }],
    );
    assert.match(markdown, /\*\*ALARM-3 \(removed\)\*\* changed or were removed/);
    assert.match(markdown, /### ALARM-3 \(removed\)\n\n\| On this branch/);
  });
});
