import { describe, expect, it } from "vitest";
import { ManagedPolicy, PolicyStatement } from "aws-cdk-lib/aws-iam";
import { Bucket } from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";
import { assertUntaggable } from "../src/assert-untaggable.js";
import { newStack } from "../src/stack.js";

function policy(scope: Construct, id: string): ManagedPolicy {
  return new ManagedPolicy(scope, id, {
    statements: [new PolicyStatement({ actions: ["s3:GetObject"], resources: ["*"] })],
  });
}

describe("assertUntaggable", () => {
  it("passes when tagging the result reaches no resource", () => {
    const stack = newStack();
    assertUntaggable({ policy: policy(stack, "Policy") });
  });

  it("fails naming each resource the tag reaches, through nested plain objects", () => {
    const stack = newStack();
    const result = {
      policy: policy(stack, "Policy"),
      extras: { bucket: new Bucket(stack, "B"), name: "skipped", missing: null },
    };
    expect(() => {
      assertUntaggable(result);
    }).toThrow(/AWS::S3::Bucket B/);
  });

  it("ignores resources outside the result", () => {
    const stack = newStack();
    new Bucket(stack, "Unrelated");
    assertUntaggable(policy(stack, "Policy"));
  });

  it("fails when the result holds no CloudFormation resource", () => {
    const stack = newStack();
    expect(() => {
      assertUntaggable({ scope: new Construct(stack, "Empty"), list: [policy(stack, "P")] });
    }).toThrow(/nothing to check/);
  });
});
