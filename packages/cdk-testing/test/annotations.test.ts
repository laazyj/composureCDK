import { describe, expect, it } from "vitest";
import { Annotations } from "aws-cdk-lib";
import { Construct } from "constructs";
import { warnings, withAnnotationMethods } from "../src/annotations.js";
import { newStack } from "../src/stack.js";

describe("warnings", () => {
  it("lists the warnings under a construct, with each one's path", () => {
    const stack = newStack();
    const child = new Construct(stack, "Child");
    Annotations.of(stack).addWarning("on the stack");
    Annotations.of(child).addWarning("on the child");
    Annotations.of(child).addInfo("not a warning");

    expect(warnings(stack)).toEqual([
      { path: "TestStack", message: "on the stack" },
      { path: "TestStack/Child", message: "on the child" },
    ]);
  });
});

describe("withAnnotationMethods", () => {
  it("swaps the methods in for the run, and restores them after", () => {
    const proto = Annotations.prototype as unknown as Record<string, unknown>;
    const { addWarning, addWarningV2 } = proto;
    const calls: string[] = [];

    withAnnotationMethods({ addWarning: (message: string) => calls.push(message) }, () => {
      expect(proto.addWarningV2).toBeUndefined();
      Annotations.of(newStack()).addWarning("swapped");
    });

    expect(calls).toEqual(["swapped"]);
    expect(proto.addWarning).toBe(addWarning);
    expect(proto.addWarningV2).toBe(addWarningV2);
  });

  it("restores the methods when the run throws", () => {
    const proto = Annotations.prototype as unknown as Record<string, unknown>;
    const { addWarning } = proto;
    expect(() => {
      withAnnotationMethods({ addWarning: () => undefined }, () => {
        throw new Error("boom");
      });
    }).toThrow("boom");
    expect(proto.addWarning).toBe(addWarning);
  });
});
