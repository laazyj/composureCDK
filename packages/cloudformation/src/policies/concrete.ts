import { Stack, Token } from "aws-cdk-lib";
import { type IConstruct } from "constructs";

/**
 * Narrows a raw property value to the concrete string CloudFormation will
 * store, or `undefined` when there is nothing to check.
 *
 * A token-free string is returned as-is: `resolve()` builds a resolution
 * context and scans for token fragments, which is the most expensive step in
 * a policy's visit and pure waste on a plain literal. Everything else is
 * resolved, because an L1 property is often `Lazy`-wrapped even when plainly
 * set. A `Lazy` producing a string is deliberately *not* skipped — that string
 * is what deploys, so it is exactly what to check. What is skipped is a value
 * that resolves to a CloudFormation intrinsic (a `Ref`, an `Fn::ImportValue`),
 * which resolves to an object rather than a string and whose text is not
 * knowable at synth (ADR-0010).
 */
export function concrete(node: IConstruct, value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (!Token.isUnresolved(value)) return value;
  const resolved: unknown = Stack.of(node).resolve(value);
  if (typeof resolved !== "string" || Token.isUnresolved(resolved)) return undefined;
  return resolved;
}
