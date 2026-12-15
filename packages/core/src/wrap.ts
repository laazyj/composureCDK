import { at, buildIdOf, buildSegmentOf } from "./build-id.js";
import { type Lifecycle } from "./lifecycle.js";

/**
 * Makes a {@link Lifecycle} that wraps `inner` and keeps its {@link at} or
 * `at.relative` pin.
 * Use it to write a combinator: a function that takes a component and returns
 * one that builds it and adds to it, as `dependsOn()` does.
 *
 * `compose()` reads an `at()` pin only on a component's outermost object, so a
 * hand-written wrapper hides the pin, and `at()` throws at synth. `wrap()`
 * returns a component that runs `build` and, when `inner` carries a pin,
 * carries the same pin. `at()` can then go inside the combinator or outside it.
 *
 * `build` must build `inner` under the id it is given. The wrapper is an
 * ordinary component, not a system, so `scoped()` rejects it: wrap
 * `scoped(system)`, not the system.
 *
 * @param inner - The component the wrapper builds; only its pin is read.
 * @param build - The wrapper's `build`. It calls `inner.build` itself.
 * @returns A {@link Lifecycle} that runs `build`, pinned as `inner` is.
 *
 * @example
 * ```ts
 * function retained<T extends object>(
 *   inner: Lifecycle<T>,
 *   select: (result: T) => IResource,
 * ): Lifecycle<T> {
 *   return wrap(inner, (scope, id, context) => {
 *     const result = inner.build(scope, id, context);
 *     select(result).applyRemovalPolicy(RemovalPolicy.RETAIN);
 *     return result;
 *   });
 * }
 *
 * at("Bucket", retained(createBucketBuilder(), (r) => r.bucket)); // pinned
 * retained(at("Bucket", createBucketBuilder()), (r) => r.bucket); // pinned too
 * ```
 */
export function wrap<T extends object>(
  inner: Lifecycle,
  build: Lifecycle<T>["build"],
): Lifecycle<T> {
  const wrapper: Lifecycle<T> = { build };
  // Re-wrap rather than copy the brand, so a mismatched id still throws.
  // Never forward SCOPED_BUILD: scoped() would build past the wrapper.
  const pinned = buildIdOf(inner);
  if (pinned !== undefined) return at(pinned, wrapper);
  const segment = buildSegmentOf(inner);
  return segment === undefined ? wrapper : at.relative(segment, wrapper);
}
