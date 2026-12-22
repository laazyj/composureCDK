import { describe, expect, it } from "vitest";
import { RemovalPolicy } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { buildFixture, newStack, TEST_ACCOUNT, tagsPerResource } from "@composurecdk/cdk-testing";
import { compose, ref } from "@composurecdk/core";
import {
  createOrganizationalUnitBuilder,
  createServiceControlPolicyBuilder,
  scpGuardrails,
  type OrganizationalUnitBuilderResult,
  type PolicyTarget,
  target,
} from "../src/index.js";

const ROOT = target.root("r-ab12");
const OU_TYPE = "AWS::Organizations::OrganizationalUnit";

const buildAndSynth = buildFixture(
  () => createOrganizationalUnitBuilder().name("Sites").parent(ROOT),
  "Sites",
);

const ouTarget = (key: string) => ref(key, (r: OrganizationalUnitBuilderResult) => r.target);

describe("OrganizationalUnitBuilder", () => {
  it("creates one OU under its parent, retained on delete and on replacement", () => {
    const { template } = buildAndSynth();

    expect(template.findResources(OU_TYPE)).toEqual({
      Sites: {
        Type: OU_TYPE,
        Properties: { Name: "Sites", ParentId: "r-ab12" },
        DeletionPolicy: "Retain",
        UpdateReplacePolicy: "Retain",
      },
    });
  });

  it("deletes the OU when removalPolicy is DESTROY", () => {
    const { template } = buildAndSynth((b) => b.removalPolicy(RemovalPolicy.DESTROY));

    const [ou] = Object.values(template.findResources(OU_TYPE));
    expect([ou.DeletionPolicy, ou.UpdateReplacePolicy]).toEqual(["Delete", "Delete"]);
  });

  it("gives its Ref as the target, for policies and child OUs by ref", () => {
    const stack = newStack();
    const { sites } = compose(
      {
        sites: createOrganizationalUnitBuilder().name("Sites").parent(ROOT),
        prod: createOrganizationalUnitBuilder().name("Prod").parent(ouTarget("sites")),
        baseline: createServiceControlPolicyBuilder()
          .name("SitesBaseline")
          .addStatements([scpGuardrails.denyLeaveOrganization()])
          .attachTo([ouTarget("sites")]),
      },
      { sites: [], prod: ["sites"], baseline: ["sites"] },
    ).build(stack, "Org");
    const template = Template.fromStack(stack);
    const sitesRef = { Ref: stack.getLogicalId(sites.organizationalUnit) };

    template.hasResourceProperties(OU_TYPE, { Name: "Prod", ParentId: sitesRef });
    template.hasResourceProperties("AWS::Organizations::Policy", { TargetIds: [sitesRef] });
  });

  it("applies builder tags to the OU", () => {
    const { template } = buildAndSynth((b) => b.tag("project", "sites"));
    expect(Object.values(tagsPerResource(template, OU_TYPE))).toEqual([
      [{ Key: "project", Value: "sites" }],
    ]);
  });

  describe("validation", () => {
    it("requires a name and a parent", () => {
      expect(() => createOrganizationalUnitBuilder().parent(ROOT).build(newStack(), "Ou")).toThrow(
        'OrganizationalUnitBuilder "Ou": name(...) must be set.',
      );
      expect(() => createOrganizationalUnitBuilder().name("Sites").build(newStack(), "Ou")).toThrow(
        /OrganizationalUnitBuilder "Ou": parent\(\.\.\.\) must be set/,
      );
    });

    it("rejects an empty name and one over 128 characters", () => {
      expect(() => buildAndSynth((b) => b.name(""))).toThrow(/Name "" is shorter than the 1-/);
      expect(() => buildAndSynth((b) => b.name("x".repeat(129)))).toThrow(
        /Name "x+" exceeds the 128-character limit/,
      );
    });

    it("rejects an account as the parent, including one cast past target.*", () => {
      expect(() => buildAndSynth((b) => b.parent(target.account(TEST_ACCOUNT)))).toThrow(
        /ParentId.*a root ID .* or an organizational unit ID/,
      );
      expect(() => buildAndSynth((b) => b.parent("ou-1" as PolicyTarget))).toThrow(/ParentId/);
    });
  });
});
