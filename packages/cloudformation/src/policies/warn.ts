import { Annotations } from "aws-cdk-lib";
import { type IConstruct } from "constructs";

interface WarningAnnotations {
  addWarningV2?: (id: string, message: string) => void;
  addWarning: (message: string) => void;
}

/** The warnings each construct has been given, as `id` and message. */
const emitted = new WeakMap<IConstruct, Set<string>>();

/**
 * Emits a warning acknowledgeable by `id` where the runtime has one, once per
 * construct. A policy that runs again — a forced re-synth runs every Aspect
 * and validation again — would otherwise repeat it, and `Annotations` only
 * drops a repeated message in releases well above this package's floor.
 *
 * `Annotations.addWarningV2` only exists from aws-cdk-lib 2.93.0, and this
 * package's declared floor is 2.1.0 — the lowest in the repo, because every
 * other package peer-depends on it (ADR-0008). Raising the floor for one
 * optional mode would drag the whole library up with it, so this degrades to
 * the 2.0-era `addWarning` instead. Same version-portability reasoning as the
 * `isCfnAlarm` shim in `@composurecdk/cloudwatch`.
 */
export function warn(node: IConstruct, id: string, message: string): void {
  let seen = emitted.get(node);
  if (seen === undefined) {
    seen = new Set<string>();
    emitted.set(node, seen);
  }
  const key = `${id}\n${message}`;
  if (seen.has(key)) return;
  seen.add(key);

  const annotations = Annotations.of(node) as unknown as WarningAnnotations;
  if (typeof annotations.addWarningV2 === "function") {
    annotations.addWarningV2(id, message);
    return;
  }
  annotations.addWarning(message);
}
