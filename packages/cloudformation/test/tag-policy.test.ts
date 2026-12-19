import { describe, it, expect, vi } from "vitest";
import { warnings, withAnnotationMethods } from "@composurecdk/cdk-testing";
import { App, Aws, Lazy, Stack, Stage, TagManager, TagType, Tags } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { CfnBucket } from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";
import { TAG_POLICY_WARNING_NAME, tagPolicy } from "../src/policies/tag-policy.js";

const TOO_LONG = "x".repeat(257);

/** A one-stack app with one bucket in it. */
function tree() {
  const app = new App();
  const stack = new Stack(app, "TestStack");
  const bucket = new CfnBucket(stack, "Bucket");
  return { app, stack, bucket };
}

/**
 * A construct that renders tags through `ITaggableV2`'s `cdkTagManager`, as
 * many current L1s do. Hand-made so the suite reaches that path on this
 * package's aws-cdk-lib floor too, where no L1 implements it yet.
 */
class TaggableV2 extends Construct {
  readonly cdkTagManager = new TagManager(TagType.KEY_VALUE, "Custom::Thing");
}

/** The message synth fails with, or `""`. */
function synthError(app: App): string {
  try {
    app.synth({ force: true });
  } catch (error) {
    return (error as Error).message;
  }
  return "";
}

describe("tagPolicy — throw mode", () => {
  it("fails synth on a value over 256 characters, naming the path, the key and the limit", () => {
    const { app, bucket } = tree();
    tagPolicy(app);
    Tags.of(bucket).add("runner:subnet", TOO_LONG);
    expect(() => app.synth()).toThrow(
      /\[TestStack\/Bucket\] Tag value "x+" exceeds the 256-character limit\. See \S+ \(tag key "runner:subnet"\)/,
    );
  });

  it("sees a tag added below the scope after the policy was installed", () => {
    const { app, stack } = tree();
    tagPolicy(app);
    Tags.of(stack).add("team", TOO_LONG);
    expect(() => app.synth()).toThrow("256-character limit");
  });

  it("fails synth through Template.fromStack, not only app.synth()", () => {
    const { app, stack, bucket } = tree();
    tagPolicy(app);
    Tags.of(bucket).add("team", TOO_LONG);
    expect(() => Template.fromStack(stack)).toThrow("256-character limit");
  });

  it("lists every violation at once, key and value both", () => {
    const { app, stack, bucket } = tree();
    new CfnBucket(stack, "Other", { tags: [{ key: "aws:owner", value: "platform" }] });
    tagPolicy(app);
    Tags.of(bucket).add("k".repeat(129), "a#b");
    Tags.of(bucket).add("team", TOO_LONG);

    const message = synthError(app);
    expect(message).toMatch(/\[TestStack\/Bucket\] Tag key "k+" exceeds the 128-character limit/);
    expect(message).toMatch(/\[TestStack\/Bucket\] Tag value "a#b" is invalid.* \(tag key "k+"\)/);
    expect(message).toMatch(/\[TestStack\/Bucket\] Tag value "x+" exceeds .* \(tag key "team"\)/);
    expect(message).toContain('[TestStack/Other] Tag key "aws:owner" uses reserved "aws:" prefix');
  });

  it("reports a violation once when the tree is synthesised again", () => {
    const { app, bucket } = tree();
    tagPolicy(app);
    expect(synthError(app)).toBe("");
    Tags.of(bucket).add("team", TOO_LONG);
    expect(synthError(app).match(/256-character limit/g)).toHaveLength(1);
  });

  it("skips a key that resolves to a CloudFormation intrinsic, still checking its value", () => {
    const { app, bucket } = tree();
    Tags.of(bucket).add(Aws.STACK_NAME, TOO_LONG);
    tagPolicy(app);
    expect(() => app.synth()).toThrow("256-character limit");
  });

  it("checks tags set through an L1's tags prop", () => {
    const { app, stack } = tree();
    new CfnBucket(stack, "Tagged", { tags: [{ key: "team", value: TOO_LONG }] });
    tagPolicy(app);
    expect(() => app.synth()).toThrow("[TestStack/Tagged]");
  });

  it("checks tags rendered through ITaggableV2", () => {
    const { app, stack } = tree();
    new TaggableV2(stack, "Thing").cdkTagManager.setTag("team", TOO_LONG);
    tagPolicy(app);
    expect(() => app.synth()).toThrow("[TestStack/Thing]");
  });

  it("checks the stack's own tags", () => {
    const { app, stack } = tree();
    stack.tags.setTag("team", TOO_LONG);
    tagPolicy(app);
    expect(() => app.synth()).toThrow("[TestStack] Tag");
  });

  it("checks a Lazy that resolves to a string", () => {
    const { app, bucket } = tree();
    Tags.of(bucket).add("team", Lazy.string({ produce: () => TOO_LONG }));
    tagPolicy(app);
    expect(() => app.synth()).toThrow("256-character limit");
  });

  it("skips a value that resolves to a CloudFormation intrinsic", () => {
    const { app, bucket } = tree();
    Tags.of(bucket).add("stack", `${Aws.STACK_NAME}/${TOO_LONG}`);
    tagPolicy(app);
    expect(() => app.synth()).not.toThrow();
  });

  it("passes a clean tree", () => {
    const { app, bucket } = tree();
    tagPolicy(app);
    Tags.of(bucket).add("team", "platform");
    Tags.of(bucket).add("runner:sg", "TestStack/Network/SecurityGroup");
    expect(() => app.synth()).not.toThrow();
  });

  it("does not reach into a nested Stage, as an Aspect does not", () => {
    const app = new App();
    const stage = new Stage(app, "Stage");
    const bucket = new CfnBucket(new Stack(stage, "Inner"), "Bucket");
    Tags.of(bucket).add("team", TOO_LONG);
    tagPolicy(app);
    expect(() => app.synth()).not.toThrow();
  });
});

describe("tagPolicy — warn mode", () => {
  it("reports every violation at its construct, without failing synth", () => {
    const { app, stack, bucket } = tree();
    tagPolicy(app, { onViolation: "warn" });
    Tags.of(bucket).add("team", TOO_LONG);
    stack.tags.setTag("aws:owner", "platform");
    expect(() => app.synth()).not.toThrow();

    const reported = warnings(stack);
    expect(reported.map((w) => w.path)).toEqual(["TestStack", "TestStack/Bucket"]);
    expect(reported[0].message).toContain('Tag key "aws:owner"');
    expect(reported[1].message).toContain('(tag key "team")');
  });

  it("warns with the acknowledgeable id where the runtime has addWarningV2", () => {
    const addWarningV2 = vi.fn();
    withAnnotationMethods({ addWarningV2 }, () => {
      const { app, bucket } = tree();
      tagPolicy(app, { onViolation: "warn" });
      Tags.of(bucket).add("team", TOO_LONG);
      app.synth();
      expect(addWarningV2).toHaveBeenCalledWith(
        TAG_POLICY_WARNING_NAME,
        expect.stringContaining("256-character limit"),
      );
    });
  });

  /**
   * Counts warnings at the annotation call rather than in metadata: current
   * aws-cdk-lib drops a repeated message itself, which would hide a repeat
   * that this package's 2.1.0 floor records twice.
   */
  it("warns once per violation when the tree is synthesised again", () => {
    const addWarning = vi.fn();
    withAnnotationMethods({ addWarning }, () => {
      const { app, bucket } = tree();
      tagPolicy(app, { onViolation: "warn" });
      Tags.of(bucket).add("team", TOO_LONG);
      app.synth();
      // A forced synth runs every Aspect and every validation again.
      app.synth({ force: true });
      expect(addWarning).toHaveBeenCalledTimes(1);
    });
  });
});
