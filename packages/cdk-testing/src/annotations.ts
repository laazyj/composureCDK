import { Annotations } from "aws-cdk-lib";
import type { IConstruct } from "constructs";

/**
 * Warnings recorded anywhere under `node`, read from construct metadata rather
 * than `aws-cdk-lib/assertions`' `Annotations`. That helper — and
 * `Match.stringLikeRegexp` — postdate the lowest aws-cdk-lib floor in the repo,
 * 2.1.0, and the floor guard typechecks each suite against its package's floor
 * (ADR-0008).
 */
export function warnings(node: IConstruct): { path: string; message: string }[] {
  const here = node.node.metadata
    .filter((entry) => entry.type === "aws:cdk:warning")
    .map((entry) => ({ path: node.node.path, message: String(entry.data) }));
  return [here, ...node.node.children.map(warnings)].flat();
}

/**
 * Swaps the annotation methods on the shared prototype for the duration of
 * `run`. Both branches of the `addWarningV2` shim have to be forced:
 * `addWarningV2` does not exist below aws-cdk-lib 2.93.0, and the
 * `addWarning` fallback is unreachable on a current aws-cdk-lib — so whichever
 * version the suite happens to run against, one branch is dead without this.
 */
export function withAnnotationMethods(methods: Record<string, unknown>, run: () => void): void {
  /* eslint-disable composurecdk/no-cdk-api-above-floor -- swaps the member on the prototype to force each branch of the shim; never calls it */
  const proto = Annotations.prototype as unknown as Record<string, unknown>;
  const original = { addWarningV2: proto.addWarningV2, addWarning: proto.addWarning };
  delete proto.addWarningV2;
  Object.assign(proto, methods);
  try {
    run();
  } finally {
    delete proto.addWarningV2;
    Object.assign(proto, original);
  }
  /* eslint-enable composurecdk/no-cdk-api-above-floor -- prototype restored */
}
