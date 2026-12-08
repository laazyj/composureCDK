import { CfnResource } from "aws-cdk-lib";
import { type IConstruct } from "constructs";
import { type Lifecycle, wrap } from "@composurecdk/core";
import { validateLogicalId } from "./constraints/logical-id.js";

/**
 * Pins the CloudFormation logical IDs of resources `inner` creates, so a
 * deployed resource keeps its ID when the construct that creates it changes.
 * Each selected construct gets CDK's `overrideLogicalId`: the construct itself
 * if it is a `CfnResource`, or else its `node.defaultChild`. Only the selected
 * resources are pinned.
 *
 * Pin only a resource whose replacement would fail, lose data, or break
 * something that depends on it. Prefer
 * {@link at} when a whole component moved. An `at()` pin on `inner` is kept.
 * See ADR-0024 and this package's README.
 *
 * @param inner - The component that creates the resources.
 * @param select - Maps each deployed logical ID to the construct to pin.
 * @returns A {@link Lifecycle} with the same result as `inner`.
 * @throws If a logical ID is not 1 to 255 letters and digits, or a selected
 * construct is `undefined`, resolves to no `CfnResource`, or existed before
 * `inner` built (it belongs to another component).
 *
 * @example
 * ```ts
 * // The "api" record was a createARecordBuilder() component of its own
 * // before the zone's records moved into one zoneRecords() list.
 * records: overrideLogicalIds(
 *   zoneRecords([A(APEX, "203.0.113.10"), A("api", "203.0.113.20")]).zone(zone),
 *   (r) => ({ DNSapi5AFFEF69: r.a.api.record }),
 * ),
 * ```
 */
export function overrideLogicalIds<T extends object>(
  inner: Lifecycle<T>,
  select: (result: T) => Readonly<Record<string, IConstruct | undefined>>,
): Lifecycle<T> {
  return wrap(inner, (scope, id, context) => {
    const before = new Set(scope.node.root.node.findAll());
    const result = inner.build(scope, id, context);
    for (const [logicalId, construct] of Object.entries(select(result))) {
      const cfn = toCfnResource(logicalId, construct);
      if (before.has(cfn)) {
        throw new Error(
          `overrideLogicalIds: "${logicalId}" selects ${cfn.node.path}, which existed before ` +
            `the component built. Pin a resource where the component that creates it is declared.`,
        );
      }
      cfn.overrideLogicalId(logicalId);
    }
    return result;
  });
}

function toCfnResource(logicalId: string, construct: IConstruct | undefined): CfnResource {
  validateLogicalId(logicalId);
  if (construct === undefined) {
    throw new Error(
      `overrideLogicalIds: "${logicalId}" selects undefined. The component did not create ` +
        `the resource, so a deploy would delete the deployed one.`,
    );
  }
  if (CfnResource.isCfnResource(construct)) return construct;
  const child = construct.node.defaultChild;
  // aws-cdk-lib's floor types isCfnResource's argument as IConstruct, not undefined.
  if (child !== undefined && CfnResource.isCfnResource(child)) return child;
  throw new Error(
    `overrideLogicalIds: "${logicalId}" selects ${construct.node.path}, which is not a ` +
      `CloudFormation resource and has none as its default child. Select the L1 to pin.`,
  );
}
