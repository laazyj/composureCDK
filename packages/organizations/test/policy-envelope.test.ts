import { describe, expect, it } from "vitest";
import { Aws, Fn, Lazy, Token } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { newStack } from "@composurecdk/cdk-testing";
import { PolicyEnvelope } from "../src/policy-envelope.js";
import { target } from "../src/target.js";

/** Synthesises a policy of `type` whose content is plain JSON, not a `PolicyDocument`. */
function synth(type: string, content: object): Template {
  const stack = newStack();
  const envelope = new PolicyEnvelope();
  envelope.attachTo([target.ou("ou-ab12-cdef3456")]);
  envelope.build(
    stack,
    "Policy",
    {},
    {
      label: "TestBuilder",
      name: "Test",
      description: undefined,
      type,
      content,
      plural: "test policies",
      parts: "settings",
    },
  );
  return Template.fromStack(stack);
}

/** Content that is `length` characters once minified. */
const contentOf = (length: number) => ({
  pad: "x".repeat(length - JSON.stringify({ pad: "" }).length),
});

describe("PolicyEnvelope", () => {
  it("passes plain JSON content through", () => {
    const content = { services: { default: { "@@assign": "optOut" } } };
    synth("AISERVICES_OPT_OUT_POLICY", content).hasResourceProperties(
      "AWS::Organizations::Policy",
      { Type: "AISERVICES_OPT_OUT_POLICY", Content: content },
    );
  });

  it("measures content against its own type's size quota", () => {
    expect(() => synth("AISERVICES_OPT_OUT_POLICY", contentOf(2_500))).not.toThrow();
    expect(() => synth("AISERVICES_OPT_OUT_POLICY", contentOf(2_501))).toThrow(
      /is 2501 characters; test policies allow at most 2500\. Split the settings across/,
    );
    expect(() => synth("TAG_POLICY", contentOf(2_501))).not.toThrow();
  });

  it("skips the size check for a type AWS documents no quota for", () => {
    expect(() => synth("GUARDDUTY_POLICY", contentOf(50_000))).not.toThrow();
  });

  it.each<[string, object]>([
    ["string", { nested: [{ region: `in-${Aws.REGION}` }] }],
    ["object", { nested: [{ arn: Fn.getAtt("Topic", "TopicArn") }] }],
    ["number", { nested: [{ days: Token.asNumber({ Ref: "Days" }) }] }],
    ["list", { nested: [{ regions: Token.asList({ Ref: "Regions" }) }] }],
    ["key", { [Lazy.string({ produce: () => "key" })]: 1 }],
  ])("skips the size check when plain content holds a %s token", (_, content) => {
    expect(() => synth("TAG_POLICY", { ...contentOf(50_000), ...content })).not.toThrow();
  });

  it("links the size error to the page that lists every type's quota", () => {
    expect(() => synth("S3_POLICY", contentOf(10_001))).toThrow(
      /userguide\/orgs_manage_policies\.html/,
    );
  });
});
