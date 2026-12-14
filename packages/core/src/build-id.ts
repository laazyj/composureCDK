import { BuildIdMismatchError } from "./build-id-mismatch-error.js";
import { type Lifecycle } from "./lifecycle.js";

/**
 * @internal Brands a {@link Lifecycle} produced by {@link at} with the construct
 * id it should build under, so {@link compose} can read it without `instanceof`.
 *
 * Registered in the global symbol registry for the same dual-package reason as
 * the `Ref` brand (ADR-0007): the ESM and CommonJS copies of `@composurecdk/core`
 * can both load in one process, and a brand minted by either copy must be
 * recognised by either.
 *
 * `compose()` reads this brand only on a component's outermost object, and
 * {@link at} throws if it is built under any other id. A combinator keeps the
 * pin by building its wrapper with `wrap()`.
 */
export const BUILD_ID = Symbol.for("composurecdk.buildId");

/**
 * @internal Brands a {@link Lifecycle} produced by `at.relative` with the id
 * segment it should build under in place of its key. Registered globally for
 * the same dual-package reason as {@link BUILD_ID}. A `compose()` from an older
 * copy of `@composurecdk/core` ignores it, and the tag's build check throws.
 */
export const BUILD_SEGMENT = Symbol.for("composurecdk.buildSegment");

/**
 * @internal Names the method by which {@link compose}'s systems build with
 * key-only component ids. Only `scoped()` calls it. Registered globally for the
 * same dual-package reason as {@link BUILD_ID}.
 */
export const SCOPED_BUILD = Symbol.for("composurecdk.scopedBuild");

/**
 * Tags a {@link Lifecycle} with an explicit construct id, decoupling the id it
 * builds under from the key it is registered under in {@link compose}.
 *
 * By default `compose` derives each component's build id from its key as
 * `` `${parentId}/${key}` ``. Nesting an already-deployed system under a new key
 * therefore lengthens every construct path and rotates every CloudFormation
 * logical id — a destructive replacement. `at` pins the id so the component
 * builds at the same path it did standalone, preserving logical ids.
 *
 * The returned value is an ordinary {@link Lifecycle}; the id rides on a
 * {@link BUILD_ID} brand that only `compose` reads. Build behaviour is otherwise
 * unchanged — the tag forwards the id it is built under straight to the inner
 * component.
 *
 * The pinned id shares the sibling namespace of the scope it is built into, so
 * it must not collide with another component's id; `compose` throws if it does.
 *
 * `compose` reads the pin only on a component's outermost object, so a wrapper
 * hides it unless it is built with `wrap()`, as `dependsOn()` is. A component
 * built under any other id throws rather than rotate its logical ids, and so do
 * two different pins on one component.
 *
 * `id` is the whole build id, not the component's key. To pin a component
 * relative to its enclosing `compose()`, use {@link at.relative}.
 *
 * @param id - The construct id the component should build under.
 * @param inner - The component to tag.
 * @returns A {@link Lifecycle} that `compose` builds under `id`.
 * @throws {@link BuildIdMismatchError} when built under an id other than `id`.
 *
 * @example
 * ```ts
 * compose(
 *   { jduffett: at("jasonduffett.net", apexSystem), clara },
 *   { jduffett: [], clara: [] },
 * ).build(app, "jasonduffett.net");
 * // apex components build at `jasonduffett.net/<key>`, not
 * // `jasonduffett.net/jduffett/<key>` — logical ids preserved.
 * ```
 */
export function at<T extends object>(id: string, inner: Lifecycle<T>): Lifecycle<T> {
  const tagged: Lifecycle<T> & { readonly [BUILD_ID]: string } = {
    [BUILD_ID]: id,
    build: (scope, buildId, context) => {
      if (buildId !== id) {
        throw new BuildIdMismatchError(id, buildId);
      }
      return inner.build(scope, buildId, context);
    },
  };
  return tagged;
}

// eslint-disable-next-line @typescript-eslint/no-namespace -- tsc emits a function with a property as this namespace anyway; written out, at.relative keeps its TSDoc in the .d.ts
export namespace at {
  /**
   * Tags a {@link Lifecycle} with the id segment it builds under in place of its
   * key, keeping whatever prefix its enclosing {@link compose} adds.
   *
   * `compose` builds the component as though its key were `segment`: at
   * `` `${parentId}/${segment}` ``, or at `segment` alone inside `scoped()`. The
   * component keeps its path when its key is renamed, and a subsystem can pin
   * its own components without knowing the key or id the app gives it. For the
   * subsystem's own path to stay put too, the app pins the subsystem's key the
   * same way.
   *
   * The rest is as {@link at}: the wiring key is unaffected, a pinned id that
   * collides with a sibling's throws, `compose` reads the pin only on a
   * component's outermost object, and `wrap()` keeps it. A stack source takes an
   * absolute pin, so `at.relative` on one throws.
   *
   * @param segment - The id segment the component builds under in place of its key.
   * @param inner - The component to tag.
   * @returns A {@link Lifecycle} that `compose` builds under `segment` in place of its key.
   * @throws {@link BuildIdMismatchError} when built under an id that does not end
   *   in `segment`.
   *
   * @example
   * ```ts
   * // ingest.ts: a subsystem, wherever the app places it
   * export const ingest = () =>
   *   compose({ reporter: at.relative("reporter", createRoleBuilder()) }, { reporter: [] });
   *
   * // app.ts
   * compose({ ingest: at.relative("ingest", ingest()) }, { ingest: [] }).build(stack, "System");
   * // the role builds at `System/ingest/reporter`, and stays there when either
   * // key is renamed.
   * ```
   */
  export function relative<T extends object>(segment: string, inner: Lifecycle<T>): Lifecycle<T> {
    const tagged: Lifecycle<T> & { readonly [BUILD_SEGMENT]: string } = {
      [BUILD_SEGMENT]: segment,
      build: (scope, buildId, context) => {
        // The tag can't know its parent's id, so it checks the end of the id:
        // compose() builds it at `segment` (in scoped()) or at `<parent>/segment`.
        if (buildId !== segment && !buildId.endsWith(`/${segment}`)) {
          throw new BuildIdMismatchError(segment, buildId, true);
        }
        return inner.build(scope, buildId, context);
      },
    };
    return tagged;
  }
}

/**
 * Reads the {@link BUILD_ID} brand off a component, returning the id it was
 * tagged with by {@link at}, or `undefined` if it was not tagged.
 *
 * @internal Consumed by {@link compose} to override the default id derivation.
 */
export function buildIdOf(component: Lifecycle): string | undefined {
  return stringBrandOf(component, BUILD_ID);
}

/**
 * Reads the {@link BUILD_SEGMENT} brand off a component, returning the segment
 * it was tagged with by `at.relative`, or `undefined` if it was not tagged.
 *
 * @internal Consumed by {@link compose} to build the component as though its
 * key were the segment.
 */
export function buildSegmentOf(component: Lifecycle): string | undefined {
  return stringBrandOf(component, BUILD_SEGMENT);
}

function stringBrandOf(component: Lifecycle, brand: symbol): string | undefined {
  const value: unknown = Reflect.get(component, brand);
  return typeof value === "string" ? value : undefined;
}
