import { Construct, type IConstruct } from "constructs";

/**
 * Returns `node` typed as the {@link Construct} it is, for building under a
 * construct that a CDK API gave you as an `IConstruct`: the node an
 * `IAspect` visits or an `IMixin` is applied to, `node.scope`, `node.children`
 * or `findChild()`.
 *
 * It makes the check `Construct.isConstruct()` makes, for the
 * `Symbol.for("constructs.Construct")` brand, so it works across copies of
 * `constructs`. `isConstruct()` itself cannot narrow an `IConstruct`, because
 * `Construct` adds no public members to it. See ADR-0025.
 *
 * @param node - A construct a CDK API returned as an `IConstruct`.
 * @returns `node`, typed as a `Construct`.
 * @throws TypeError if `node` does not carry the `Construct` brand.
 *
 * @example
 * ```ts
 * class FunctionLogGroups implements IAspect {
 *   visit(node: IConstruct): void {
 *     if (!CfnResource.isCfnResource(node) || !node.node.scope) return;
 *     new LogGroup(asConstruct(node.node.scope), "Logs");
 *   }
 * }
 * ```
 */
export function asConstruct(node: IConstruct): Construct {
  const value: unknown = node;
  if (Construct.isConstruct(value)) return value;
  throw new TypeError(`asConstruct(): ${node.node.path} is not a Construct.`);
}
