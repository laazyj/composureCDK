import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Stack } from "aws-cdk-lib";
import { Asset } from "aws-cdk-lib/aws-s3-assets";
import { Construct } from "constructs";
import { stagedBundles } from "../src/assets.js";
import { newStack } from "../src/stack.js";

const ASSET_DIR = mkdtempSync(join(tmpdir(), "staged-bundles-"));
writeFileSync(join(ASSET_DIR, "index.js"), 'exports.handler = () => "staged-bundle-fixture";');

describe("stagedBundles", () => {
  it("returns the index.js of each asset staged for the stack's app", () => {
    const stack = newStack();
    new Asset(stack, "Asset", { path: ASSET_DIR });

    expect(stagedBundles(stack)).toEqual([
      expect.stringContaining("staged-bundle-fixture") as unknown,
    ]);
  });

  it("returns nothing for an app with no assets", () => {
    expect(stagedBundles(newStack())).toEqual([]);
  });

  it("throws for a stack outside any Stage", () => {
    // A root construct that is not an App, as nothing in a real app would be.
    const root = new Construct(undefined as unknown as Construct, "Root");
    expect(() => stagedBundles(new Stack(root, "S"))).toThrow(/not in a Stage/);
  });
});
