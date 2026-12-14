import type { IConstruct } from "constructs";
import { COMPONENT_NOT_FOUND, isRef, type Ref, type Resolvable } from "./ref.js";

/**
 * The results the composed systems built into a construct recorded on it, by
 * component key, and a version that changes when another system records.
 *
 * Kept on the construct under a `Symbol.for` key, so a system built by the
 * CommonJS copy of `@composurecdk/core` is found by a policy that imports the
 * ESM one ([ADR-0007](../../../docs/adr/0007-dual-esm-cjs-publishing.md)).
 */
interface Recorded {
  readonly entries: Map<string, Set<object>>;
  version: number;
}

const RECORDED = Symbol.for("composurecdk.buildContext.v1");

interface Recording {
  [RECORDED]?: Recorded;
}

const recordedOn = (construct: IConstruct): Recorded | undefined =>
  (construct as Recording)[RECORDED];

const pathOf = (construct: IConstruct): string => construct.node.path || "the root";

/**
 * Records a composed system's results on the scopes it built into, so
 * {@link resolveFrom} can find them from any construct below one of them.
 *
 * @internal Called by `compose()` once a system has built.
 */
export function recordBuildContext(
  scopes: Iterable<IConstruct>,
  results: Readonly<Record<string, object>>,
): void {
  const entries = Object.entries(results);
  for (const scope of scopes) {
    const recorded = ((scope as Recording)[RECORDED] ??= {
      entries: new Map<string, Set<object>>(),
      version: 0,
    });
    for (const [key, value] of entries) {
      let values = recorded.entries.get(key);
      if (!values) recorded.entries.set(key, (values = new Set<object>()));
      values.add(value);
    }
    recorded.version++;
  }
}

/**
 * The context merged for each nearest recorded construct, with the version of
 * every record it was merged from, so a later build into any of them is seen.
 */
const merged = new WeakMap<
  Recorded,
  { readonly versions: readonly number[]; readonly context: Record<string, object> }
>();

/** The results recorded on `construct` and the constructs above it, nearest first. */
function contextAt(construct: IConstruct): Record<string, object> | undefined {
  const found = construct.node.scopes
    .flatMap((scope) => {
      const record = recordedOn(scope);
      return record ? [{ scope, record }] : [];
    })
    .reverse();
  const nearest = found.at(0)?.record;
  if (nearest === undefined) return undefined;
  const versions = found.map(({ record }) => record.version);
  const cached = merged.get(nearest);
  if (cached?.versions.every((version, i) => version === versions[i])) return cached.context;

  const context: Record<string, object> = {};
  for (const { scope, record } of found) {
    for (const [key, values] of record.entries) {
      if (key in context) continue;
      const [value] = values;
      if (values.size === 1) {
        context[key] = value;
        continue;
      }
      const where = pathOf(scope);
      Object.defineProperty(context, key, {
        enumerable: true,
        get: (): never => {
          throw new Error(
            `Component "${key}" is ambiguous at ${where}: ${String(values.size)} composed systems ` +
              `built into it have a component with that key. Build one of them with scoped(), ` +
              `or rename one of the components.`,
          );
        },
      });
    }
  }
  merged.set(nearest, { versions, context });
  return context;
}

/** Each ref's value, by the context it was resolved against. */
const resolved = new WeakMap<Ref<unknown>, WeakMap<object, unknown>>();

/**
 * Resolves a {@link Resolvable} from where a construct sits in the tree,
 * rather than inside a composed system's build.
 *
 * A concrete value is returned as it is. A {@link Ref} is resolved against the
 * results of every system `compose()` has built into `construct`, or into a
 * construct above it. The nearest system's component wins. A key two systems
 * recorded on the same construct is ambiguous there, and resolving it throws:
 * that includes a nested system built into its parent's scope without
 * {@link scoped}, since the tree cannot say which of the two built a construct.
 *
 * This is how a [policy](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0002-policies.md)
 * takes a `ref` to a component: its Aspect calls `resolveFrom` on each
 * construct it visits during synthesis, once the system has built.
 *
 * An Aspect visits many constructs, so a ref resolved from constructs that see
 * the same results returns the same value, and its transform runs once. A ref
 * that maps a topic to `new SnsAction(topic)` yields one action, not one per
 * alarm.
 *
 * @param construct - Where in the tree to resolve from.
 * @param value - A concrete value or a `Ref`.
 * @returns The concrete value.
 * @throws Error if `value` is a `Ref` and no composed system was built into
 *   `construct` or above it, or its component is missing or ambiguous there.
 *
 * @example
 * ```ts
 * Aspects.of(app).add({
 *   visit(node) {
 *     if (isCfnAlarm(node)) {
 *       const topic = resolveFrom(node, ref("alerts", (r: TopicBuilderResult) => r.topic));
 *     }
 *   },
 * });
 * ```
 */
export function resolveFrom<T>(construct: IConstruct, value: Resolvable<T>): T {
  if (!isRef(value)) return value;
  const context = contextAt(construct);
  if (context === undefined) {
    throw new Error(
      `Cannot resolve a ref from ${pathOf(construct)}: no composed system was built into it ` +
        `or into a construct above it.`,
    );
  }

  let byContext = resolved.get(value);
  if (!byContext) resolved.set(value, (byContext = new WeakMap()));
  if (byContext.has(context)) return byContext.get(context) as T;

  let result: T;
  try {
    result = value.resolve(context);
  } catch (error) {
    const missing = (error as { [COMPONENT_NOT_FOUND]?: string } | undefined)?.[
      COMPONENT_NOT_FOUND
    ];
    if (missing === undefined) throw error;
    throw new Error(
      `Cannot resolve a ref from ${pathOf(construct)}: no system built into it or above it ` +
        `has a component "${missing}". From here, a ref can name: ${Object.keys(context).join(", ")}.`,
      { cause: error },
    );
  }
  byContext.set(context, result);
  return result;
}
