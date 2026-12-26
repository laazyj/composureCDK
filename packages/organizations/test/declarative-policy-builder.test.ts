import { describe, expect, it, vi } from "vitest";
import { Match, Template } from "aws-cdk-lib/assertions";
import { buildFixture, newStack, tagsPerResource } from "@composurecdk/cdk-testing";
import { compose, ref } from "@composurecdk/core";
import { assertCopyPreservesState } from "@composurecdk/core/testing";
import {
  createDeclarativePolicyBuilder,
  declarative,
  type DeclarativePolicyContent,
  type IDeclarativePolicyBuilder,
  type PolicyTarget,
  target,
} from "../src/index.js";

const ROOT = target.root("r-ab12");
const OU = target.ou("ou-ab12-cdef3456");

const blockPublic = () => declarative.s3({ blockPublicAccess: "all" });

const buildAndSynth = buildFixture(
  () => createDeclarativePolicyBuilder().name("Baseline"),
  "Baseline",
);

/** A minimal valid builder, for tests that vary one thing. */
const valid = (b: IDeclarativePolicyBuilder) => b.content(blockPublic()).attachTo([OU]);

describe("DeclarativePolicyBuilder", () => {
  it("creates one policy, of the content's type and document", () => {
    const { template, result } = buildAndSynth((b) =>
      valid(b).description("Org baseline").attachTo([ROOT]),
    );

    template.resourceCountIs("AWS::Organizations::Policy", 1);
    template.hasResourceProperties("AWS::Organizations::Policy", {
      Name: "Baseline",
      Description: "Org baseline",
      Type: "S3_POLICY",
      TargetIds: ["ou-ab12-cdef3456", "r-ab12"],
      Content: { s3_attributes: { public_access_block_configuration: { "@@assign": "all" } } },
    });
    expect(result.policy.cfnResourceType).toBe("AWS::Organizations::Policy");
  });

  it("resolves content and targets from refs", () => {
    const stack = newStack();
    compose(
      {
        ou: { build: () => ({ id: OU }) },
        guardrail: { build: () => ({ arn: "arn:aws:bedrock:::guardrail/g1" }) },
        policy: createDeclarativePolicyBuilder()
          .name("Guardrail")
          .content(
            ref("guardrail", (r: { arn: string }) =>
              declarative.raw("BEDROCK_POLICY", { identifier: { "@@assign": r.arn } }),
            ),
          )
          .attachTo([ref("ou", (r: { id: PolicyTarget }) => r.id)]),
      },
      { ou: [], guardrail: [], policy: ["ou", "guardrail"] },
    ).build(stack, "Org");

    Template.fromStack(stack).hasResourceProperties("AWS::Organizations::Policy", {
      Type: "BEDROCK_POLICY",
      TargetIds: [OU],
      Content: { identifier: { "@@assign": "arn:aws:bedrock:::guardrail/g1" } },
    });
  });

  describe("validation", () => {
    it("requires content", () => {
      expect(() => buildAndSynth((b) => b.attachTo([OU]))).toThrow(/content\(\.\.\.\) must be set/);
    });

    it.each([
      ["a hand-written object", { type: "S3_POLICY", document: {} }],
      ["a bare policy document", { s3_attributes: {} }],
      ["a string", "all"],
      ["null", null],
    ])("rejects %s as content", (_, value) => {
      const content = value as unknown as DeclarativePolicyContent;
      expect(() => buildAndSynth((b) => b.content(content).attachTo([OU]))).toThrow(
        /no declarative\.\* function made.*use declarative\.raw\(type, document\)/,
      );
    });

    it("rejects a ref that resolves to something else", () => {
      const stack = newStack();
      const content = ref("other", (r: object) => r as DeclarativePolicyContent);
      expect(() =>
        valid(createDeclarativePolicyBuilder().name("P"))
          .content(content)
          .build(stack, "P", { other: {} }),
      ).toThrow(/no declarative\.\* function made/);
    });

    it("accepts content made by another copy of the package", async () => {
      vi.resetModules();
      const other = await import("../src/index.js");
      expect(other.declarative.s3).not.toBe(declarative.s3);

      const { template } = buildAndSynth((b) =>
        b.content(other.declarative.s3({ blockPublicAccess: "none" })).attachTo([OU]),
      );
      template.hasResourceProperties("AWS::Organizations::Policy", { Type: "S3_POLICY" });
    });

    it("requires a name", () => {
      expect(() => valid(createDeclarativePolicyBuilder()).build(newStack(), "P")).toThrow(
        /DeclarativePolicyBuilder "P": name\(\.\.\.\) must be set/,
      );
    });

    it("throws when there are no targets, unless detached", () => {
      expect(() => buildAndSynth((b) => b.content(blockPublic()))).toThrow(/no targets/);

      const { template } = buildAndSynth((b) => b.content(blockPublic()).detached());
      template.hasResourceProperties("AWS::Organizations::Policy", { TargetIds: Match.absent() });
    });

    it("measures the document against its type's size quota", () => {
      const pad = { pad: "x".repeat(3_000) };
      const withContent = (type: string) => () =>
        buildAndSynth((b) => b.content(declarative.raw(type, pad)).attachTo([OU]));

      expect(withContent("AISERVICES_OPT_OUT_POLICY")).toThrow(
        /AISERVICES_OPT_OUT_POLICY policies allow at most 2500\. Split the settings/,
      );
      expect(withContent("TAG_POLICY")).not.toThrow();
    });
  });

  it("applies builder tags to the policy", () => {
    const { template } = buildAndSynth((b) => valid(b).tag("project", "sandbox"));
    expect(Object.values(tagsPerResource(template, "AWS::Organizations::Policy"))[0]).toEqual(
      expect.arrayContaining([{ Key: "project", Value: "sandbox" }]),
    );
  });

  it("copy() preserves content, targets and detachment", () => {
    const build = (b: IDeclarativePolicyBuilder) => b.build(newStack(), "P");

    assertCopyPreservesState({
      factory: () => createDeclarativePolicyBuilder().name("P").attachTo([OU]),
      configure: (b) => b.content(blockPublic()),
      mutate: (b) => b.content(declarative.s3({ blockPublicAccess: "none" })),
      build,
      inspect: (r) => r.policy.content as unknown,
    });
    assertCopyPreservesState({
      factory: () => createDeclarativePolicyBuilder().name("P").content(blockPublic()),
      configure: (b) => b.attachTo([ROOT]),
      mutate: (b) => b.attachTo([OU]),
      build,
      inspect: (r) => r.policy.targetIds,
    });
    assertCopyPreservesState({
      factory: () => createDeclarativePolicyBuilder().name("P").content(blockPublic()),
      configure: (b) => b.detached(),
      mutate: (b) => b.description("changed"),
      build,
      inspect: (r) => r.policy.description,
    });
  });
});
