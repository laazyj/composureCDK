import { describe, expect, it } from "vitest";
import { Template } from "aws-cdk-lib/assertions";
import { newStack } from "@composurecdk/cdk-testing";
import {
  createDeclarativePolicyBuilder,
  declarative,
  type DeclarativePolicyContent,
} from "../src/index.js";

/** The policy's `Content` as CloudFormation receives it. */
function synthContent(content: DeclarativePolicyContent): unknown {
  const stack = newStack();
  createDeclarativePolicyBuilder().name("P").content(content).detached().build(stack, "Policy");
  const [policy] = Object.values(
    Template.fromStack(stack).findResources("AWS::Organizations::Policy"),
  );
  return (policy as { Properties: { Content: unknown } }).Properties.Content;
}

describe("declarative.s3", () => {
  it.each(["all", "none"] as const)("assigns %s to all four settings at once", (value) => {
    const content = declarative.s3({ blockPublicAccess: value });
    expect(content.type).toBe("S3_POLICY");
    expect(content.document).toEqual({
      s3_attributes: { public_access_block_configuration: { "@@assign": value } },
    });
  });
});

describe("declarative.raw", () => {
  it("sends the document as written, empty lists included", () => {
    // AWS requires both Inspector lists, even when one is empty.
    const document = {
      inspector: {
        enablement: {
          ec2_scanning: {
            enable_in_regions: { "@@assign": ["eu-west-2"] },
            disable_in_regions: { "@@assign": [] },
          },
        },
      },
    };
    const content = declarative.raw("INSPECTOR_POLICY", document);
    expect(content.type).toBe("INSPECTOR_POLICY");
    expect(synthContent(content)).toEqual(document);
  });

  it("allows a type this package doesn't know", () => {
    expect(declarative.raw("FUTURE_POLICY", {}).type).toBe("FUTURE_POLICY");
  });

  it("rejects the types that hold IAM statements, saying what to use", () => {
    expect(() => declarative.raw("SERVICE_CONTROL_POLICY", {})).toThrow(
      /hold IAM statements.*Use createServiceControlPolicyBuilder\(\)/,
    );
    expect(() => declarative.raw("RESOURCE_CONTROL_POLICY", {})).toThrow(
      /hold IAM statements.*use CDK's CfnPolicy/,
    );
  });
});
