import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { anchorOf, POLICY_NAME, render, slug, summaryOf } from "./gen-policy-catalogue.mjs";

const dts = (comment) =>
  [
    'import { type IConstruct } from "constructs";',
    comment,
    "export declare function examplePolicy(scope: IConstruct): void;",
    "",
  ].join("\n");

describe("POLICY_NAME", () => {
  it("matches a function named for a policy, and nothing else", () => {
    assert.ok(POLICY_NAME.test("tagPolicy"));
    assert.ok(POLICY_NAME.test("topicPolicyConflictPolicy"));
    assert.ok(!POLICY_NAME.test("TagPolicyConfig"));
    assert.ok(!POLICY_NAME.test("createManagedPolicyBuilder"));
    assert.ok(!POLICY_NAME.test("SERVICE_CONTROL_POLICY_QUOTAS"));
  });
});

describe("summaryOf", () => {
  it("returns the first sentence of the declaration's TSDoc", () => {
    const comment = [
      "/**",
      " * Fails synth when a tag is invalid. It checks every tag,",
      " * however it was set.",
      " *",
      " * More detail.",
      " */",
    ].join("\n");
    assert.equal(summaryOf(dts(comment), "examplePolicy"), "Fails synth when a tag is invalid.");
  });

  it("joins a sentence that wraps, and keeps dots inside it", () => {
    const comment = [
      "/**",
      " * Checks `Tags.of(...).add(...)` and an L1's tags",
      " * prop alike.",
      " */",
    ].join("\n");
    assert.equal(
      summaryOf(dts(comment), "examplePolicy"),
      "Checks `Tags.of(...).add(...)` and an L1's tags prop alike.",
    );
  });

  it("reduces {@link} tags to their text", () => {
    const comment = [
      "/**",
      " * Registers an {@link https://example.com/aspects | Aspect} on {@link Stack}.",
      " */",
    ].join("\n");
    assert.equal(summaryOf(dts(comment), "examplePolicy"), "Registers an Aspect on Stack.");
  });

  it("stops at the first block tag", () => {
    const comment = ["/**", " * Does a thing", " * @param scope - the scope.", " */"].join("\n");
    assert.equal(summaryOf(dts(comment), "examplePolicy"), undefined);
  });

  it("returns nothing for an undocumented or missing declaration", () => {
    assert.equal(summaryOf(dts(""), "examplePolicy"), undefined);
    assert.equal(summaryOf(dts("/** Documented. */"), "otherPolicy"), undefined);
  });

  it("returns nothing for a summary with no full stop, such as one ending in a colon", () => {
    const comment = ["/**", " * Checks these rules:", " *", " * - one.", " */"].join("\n");
    assert.equal(summaryOf(dts(comment), "examplePolicy"), undefined);
  });
});

describe("slug", () => {
  it("makes the anchor GitHub gives a heading", () => {
    assert.equal(slug("organizationsPolicy"), "organizationspolicy");
    assert.equal(slug("Topic Policy Conflict Policy"), "topic-policy-conflict-policy");
  });
});

describe("anchorOf", () => {
  it("finds the heading named for the policy, at any level and in any case", () => {
    const readme = [
      "# @composurecdk/sns",
      "",
      "## Topic Access Policy",
      "",
      "### `alarmActionsPolicy`",
      "",
      "## Topic Policy Conflict Policy",
    ].join("\n");
    assert.equal(anchorOf(readme, "alarmActionsPolicy"), "alarmactionspolicy");
    assert.equal(anchorOf(readme, "topicPolicyConflictPolicy"), "topic-policy-conflict-policy");
  });

  it("ignores a mention that isn't a heading", () => {
    assert.equal(anchorOf("Install `tagPolicy` on the app.\n", "tagPolicy"), undefined);
  });
});

describe("render", () => {
  it("sorts rows by package then name, linking each README section and escaping summaries", () => {
    const out = render(
      [
        { package: "@x/b", dir: "b", name: "zPolicy", summary: "Z.", anchor: "zpolicy" },
        { package: "@x/a", dir: "a", name: "aPolicy", summary: "A | B \\ C.", anchor: "apolicy" },
      ],
      "https://github.com/o/r",
    );
    const rows = out.split("\n").filter((l) => l.startsWith("| `@x/"));
    assert.deepEqual(rows, [
      "| `@x/a` | [`aPolicy`](https://github.com/o/r/blob/main/packages/a/README.md#apolicy) | A \\| B \\\\ C. |",
      "| `@x/b` | [`zPolicy`](https://github.com/o/r/blob/main/packages/b/README.md#zpolicy) | Z. |",
    ]);
  });
});
