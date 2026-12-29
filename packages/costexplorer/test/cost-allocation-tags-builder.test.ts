import { describe, expect, it } from "vitest";
import { Lazy, RemovalPolicy, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { buildFixture, newStack, tagsPerResource } from "@composurecdk/cdk-testing";
import { assertCopyPreservesState } from "@composurecdk/core/testing";
import { createCostAllocationTagsBuilder } from "../src/cost-allocation-tags-builder.js";

const ACTIVATION = "Custom::CostAllocationTags";

const synth = buildFixture(createCostAllocationTagsBuilder, "CostAllocationTags");

describe("CostAllocationTagsBuilder", () => {
  it("throws when no key is named", () => {
    expect(() => synth()).toThrow(/name the tag keys to activate with activate\(\)/);
  });

  it("throws on an empty key", () => {
    expect(() => createCostAllocationTagsBuilder().activate([""])).toThrow(
      /cost allocation tag key/,
    );
  });

  it("passes an unresolved key through without validating it", () => {
    const { template } = synth((b) => b.activate([Lazy.string({ produce: () => "team" })]));
    template.hasResourceProperties(ACTIVATION, { TagKeys: ["team"] });
  });

  it("activates each key once, sorted, across calls", () => {
    const { template } = synth((b) =>
      b.activate(["team", "env"]).activate(["aws:createdBy", "team"]),
    );
    template.hasResourceProperties(ACTIVATION, {
      TagKeys: ["aws:createdBy", "env", "team"],
    });
  });

  it("keeps keys active by default", () => {
    const { template } = synth((b) => b.activate(["team"]));
    template.hasResourceProperties(ACTIVATION, { Deactivate: "false" });
  });

  it("deactivates keys with RemovalPolicy.DESTROY", () => {
    const { template } = synth((b) => b.activate(["team"]).removalPolicy(RemovalPolicy.DESTROY));
    template.hasResourceProperties(ACTIVATION, { Deactivate: "true" });
  });

  it("grants the handler only UpdateCostAllocationTagsStatus, and doesn't backfill, by default", () => {
    const { template } = synth((b) => b.activate(["team"]));
    template.hasResourceProperties(ACTIVATION, { BackfillMonths: Match.absent() });
    template.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: [
          { Action: "ce:UpdateCostAllocationTagsStatus", Effect: "Allow", Resource: "*" },
        ],
      },
    });
  });

  it("grants StartCostAllocationTagBackfill, and passes the months, with backfill", () => {
    const { template } = synth((b) => b.activate(["team"]).backfill({ months: 12 }));
    template.hasResourceProperties(ACTIVATION, { BackfillMonths: "12" });
    template.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: [
          {
            Action: ["ce:UpdateCostAllocationTagsStatus", "ce:StartCostAllocationTagBackfill"],
            Effect: "Allow",
            Resource: "*",
          },
        ],
      },
    });
  });

  it.each([-1, 13, 1.5])("throws on backfill months %d", (months) => {
    expect(() => synth((b) => b.activate(["team"]).backfill({ months }))).toThrow(
      /backfill months must be a whole number from 0 to 12/,
    );
  });

  it("runs the handler inline on the current Node.js LTS, logging to its own log group", () => {
    const { template, result } = synth((b) => b.activate(["team"]));
    template.hasResourceProperties("AWS::Lambda::Function", {
      Runtime: "nodejs24.x",
      Code: { ZipFile: Match.stringLikeRegexp("UpdateCostAllocationTagsStatusCommand") },
    });
    template.resourceCountIs("AWS::Logs::LogGroup", 1);
    expect(result.logGroup.node.id).toBe("CostAllocationTagsLogs");
  });

  it("applies builder tags to the log group", () => {
    const { template } = synth((b) => b.activate(["team"]).tag("owner", "finops"));
    expect(tagsPerResource(template, "AWS::Logs::LogGroup")).toEqual([
      [{ Key: "owner", Value: "finops" }],
    ]);
  });

  it("copy() preserves the keys", () => {
    assertCopyPreservesState({
      factory: createCostAllocationTagsBuilder,
      configure: (b) => b.activate(["team"]),
      mutate: (b) => b.activate(["env"]),
      build: (b) => b.build(newStack(), "CostAllocationTags"),
      inspect: (r) =>
        Object.values(Template.fromStack(Stack.of(r.activation)).findResources(ACTIVATION)).map(
          (resource) => (resource as { Properties: { TagKeys: string[] } }).Properties.TagKeys,
        ),
    });
  });
});
