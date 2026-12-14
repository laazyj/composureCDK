import { describe, it, expect } from "vitest";
import { Construct, RootConstruct, type IConstruct } from "constructs";
import { asConstruct } from "../src/as-construct.js";

describe("asConstruct", () => {
  it("returns a construct the tree gave back as an IConstruct", () => {
    const root = new RootConstruct();
    const child = new Construct(root, "Child");

    expect(asConstruct(root.node.findChild("Child"))).toBe(child);
  });

  it("throws for a value that only has a construct's shape", () => {
    const real = new Construct(new RootConstruct(), "Real");
    const lookalike: IConstruct = { node: real.node, with: () => lookalike };

    expect(() => asConstruct(lookalike)).toThrow(
      new TypeError("asConstruct(): Real is not a Construct."),
    );
  });
});
