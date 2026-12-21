import { CfnResource, Stack, Tags } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { Construct, type IConstruct } from "constructs";
import { expect } from "vitest";

/** The tag value the probe applies; unique enough to find by substring. */
const PROBE = "composurecdk-untaggable-probe";

/**
 * Asserts that tagging `result` would tag no resource, so the builder that
 * produced it is right to use plain `Builder()` over `taggedBuilder()`.
 *
 * A builder whose resources CloudFormation cannot tag suppresses
 * `composurecdk/builder-must-be-tagged`. The suppression names one resource;
 * it cannot notice an aws-cdk-lib release that makes that resource taggable,
 * nor another resource in the result that already is. This helper does: it
 * tags every construct in `result` the way `.tag()` would, synthesises, and
 * fails naming every resource the tag reached. Call it from each untagged
 * builder's suite, on a fresh stack:
 *
 * ```ts
 * it("creates nothing aws-cdk-lib can tag", () => {
 *   const stack = newStack();
 *   assertUntaggable(createManagedPolicyBuilder().build(stack, "Policy"));
 * });
 * ```
 *
 * It also fails when `result` holds no CloudFormation resource, where it
 * would otherwise pass without checking anything.
 *
 * Synthesises the stacks `result` is in, so call it before anything else in
 * the test synthesises them: an aspect added after a synthesis may not run.
 *
 * @param result - A builder's build result.
 */
export function assertUntaggable(result: object): void {
  const targets = constructsIn(result);
  expect(
    targets.some((target) => target.node.findAll().some((c) => CfnResource.isCfnResource(c))),
    "the build result holds no CloudFormation resource, so there is nothing to check",
  ).toBe(true);

  for (const target of targets) Tags.of(target).add(PROBE, PROBE);

  const tagged = [...new Set(targets.map((target) => Stack.of(target)))].flatMap((stack) =>
    Object.entries(Template.fromStack(stack).toJSON().Resources as Record<string, { Type: string }>)
      .filter(([, resource]) => JSON.stringify(resource).includes(PROBE))
      .map(([id, resource]) => `${resource.Type} ${id}`),
  );
  expect(
    tagged,
    "tagging this build result tags these resources: make the builder a taggedBuilder",
  ).toEqual([]);
}

/**
 * Every construct `.tag()` would reach in `result`: constructs, found through
 * plain objects only. Copied from `walkAndTag` in
 * `@composurecdk/cloudformation`'s `apply-builder-tags.ts`, which this package
 * cannot depend on (see the README).
 */
function constructsIn(value: unknown): IConstruct[] {
  if (Construct.isConstruct(value)) return [value];
  return isPlainObject(value) ? Object.values(value).flatMap(constructsIn) : [];
}

/** Copied from `@composurecdk/cloudformation`'s `is-plain-object.ts`. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === null || proto === Object.prototype;
}
