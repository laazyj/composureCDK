import {
  type AddBehaviorOptions,
  type BehaviorOptions,
  Function as CfFunction,
  type FunctionAssociation,
  type FunctionEventType,
  FunctionRuntime,
} from "aws-cdk-lib/aws-cloudfront";
import type { Construct } from "constructs";
import { resolve } from "@composurecdk/core";
import {
  behaviorFunctionKeyPrefix,
  eventTypePascal,
  pathPatternSlug,
} from "./behavior-function-alarms.js";
import { INLINE_FUNCTION_DEFAULTS } from "./defaults.js";
import type {
  AdditionalBehaviorConfig,
  DefaultBehaviorConfig,
  FunctionEntry,
  InlineFunctionDefinition,
} from "./distribution-builder.js";

/**
 * Input required to resolve the default behavior, all additional behaviors,
 * and any inline CloudFront Functions into concrete CDK objects.
 */
export interface ResolveBehaviorsInput {
  /** The construct scope under which functions and behaviors are created. */
  scope: Construct;

  /** The distribution's construct id — used as a prefix for Function ids. */
  id: string;

  /** Compose context forwarded to {@link resolve}. Empty record if unused. */
  context: Record<string, object>;

  /** The already-resolved default origin. */
  defaultOrigin: BehaviorOptions["origin"];

  /** User-provided default-behavior config (may be undefined). */
  defaultBehavior: DefaultBehaviorConfig | undefined;

  /**
   * Defaults applied to every behavior, default and additional, before its
   * own config.
   */
  behaviorDefaults: Partial<AddBehaviorOptions>;

  /**
   * Ordered map of path-pattern → config for additional behaviors. Origins
   * are resolved here via {@link resolve}.
   */
  additionalBehaviors: Map<string, AdditionalBehaviorConfig>;
}

/**
 * Output of {@link resolveBehaviors}: concrete behavior options ready to pass
 * to the CDK `Distribution` constructor, plus any owned {@link CfFunction}
 * instances and their alarm definitions.
 */
export interface ResolveBehaviorsResult {
  /** Concrete `BehaviorOptions` for the default cache behavior. */
  defaultBehavior: BehaviorOptions;

  /** Concrete `BehaviorOptions` keyed by path pattern, in insertion order. */
  additionalBehaviors: Record<string, BehaviorOptions>;

  /**
   * Owned inline CloudFront Functions plus the behavior context the builder
   * used to create each one, keyed by `<behaviorScope><EventType>` —
   * e.g. `defaultBehaviorViewerRequest`. Consumed by the alarm-creation code
   * path (in {@link DistributionBuilder} and
   * {@link createCloudFrontAlarmBuilder}) to materialize per-function
   * recommended alarms.
   */
  functions: Record<string, FunctionEntry>;
}

function scopeLabel(pathPattern: string | null): string {
  return pathPattern === null ? "default behavior" : `behavior "${pathPattern}"`;
}

function behaviorIdScope(pathPattern: string | null): string {
  return pathPattern === null ? "DefaultBehavior" : `Behavior${pathPatternSlug(pathPattern)}`;
}

function assertUniqueEventTypes(
  functions: InlineFunctionDefinition[],
  pathPattern: string | null,
): void {
  const seen = new Set<FunctionEventType>();
  for (const fn of functions) {
    if (seen.has(fn.eventType)) {
      throw new Error(
        `DistributionBuilder: ${scopeLabel(pathPattern)} has multiple functions for eventType "${fn.eventType}". ` +
          `CloudFront allows at most one function per event type per behavior.`,
      );
    }
    seen.add(fn.eventType);
  }
}

function omit<T extends object, K extends keyof T>(obj: T, ...keys: K[]): Omit<T, K> {
  const skip = new Set<PropertyKey>(keys);
  const out: Record<PropertyKey, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!skip.has(k)) out[k] = v;
  }
  return out as Omit<T, K>;
}

function assertKeyValueStoreRuntime(
  def: InlineFunctionDefinition,
  pathPattern: string | null,
): void {
  if (!def.keyValueStore) return;
  if (def.runtime !== FunctionRuntime.JS_2_0) {
    throw new Error(
      `DistributionBuilder: ${scopeLabel(pathPattern)} function (${def.eventType}) uses a ` +
        `keyValueStore, which requires FunctionRuntime.JS_2_0.`,
    );
  }
}

/**
 * Resolves a behavior's own `responseHeadersPolicy`, which may be a `Ref`.
 * Returns nothing when the key is absent, so the behavior defaults apply, and
 * keeps an explicit `undefined`, which clears the default policy as it does
 * when spread straight into CDK's options.
 */
function resolveHeadersPolicy(
  config: Pick<DefaultBehaviorConfig, "responseHeadersPolicy">,
  context: Record<string, object>,
): Pick<BehaviorOptions, "responseHeadersPolicy"> {
  if (!("responseHeadersPolicy" in config)) return {};
  const policy = config.responseHeadersPolicy;
  return { responseHeadersPolicy: policy === undefined ? undefined : resolve(policy, context) };
}

/**
 * Materializes the default and additional cache behaviors into CDK-ready
 * `BehaviorOptions`, creating any inline CloudFront Functions along the way
 * and producing their path-scoped alarm definitions.
 *
 * Enforces CloudFront invariants at configure time: at most one function per
 * event type per behavior, and `keyValueStore` requires `FunctionRuntime.JS_2_0`.
 */
export function resolveBehaviors(input: ResolveBehaviorsInput): ResolveBehaviorsResult {
  const { scope, id, context, defaultOrigin, defaultBehavior, behaviorDefaults } = input;

  const functions: Record<string, FunctionEntry> = {};

  const buildInlineFunctions = (
    pathPattern: string | null,
    definitions: InlineFunctionDefinition[] | undefined,
  ): FunctionAssociation[] => {
    if (!definitions || definitions.length === 0) return [];
    assertUniqueEventTypes(definitions, pathPattern);
    const scopeId = behaviorIdScope(pathPattern);
    const associations: FunctionAssociation[] = [];
    for (const userDef of definitions) {
      const def = { ...INLINE_FUNCTION_DEFAULTS, ...userDef };
      assertKeyValueStoreRuntime(def, pathPattern);
      const { eventType } = def;
      const fnId = `${id}${scopeId}${eventTypePascal(eventType)}Fn`;
      const { keyValueStore, ...fnProps } = omit(def, "eventType", "recommendedAlarms");
      const fn = new CfFunction(scope, fnId, {
        ...fnProps,
        ...(keyValueStore ? { keyValueStore: resolve(keyValueStore, context) } : {}),
      });
      functions[behaviorFunctionKeyPrefix(pathPattern, eventType)] = {
        function: fn,
        pathPattern,
        eventType,
        recommendedAlarms: def.recommendedAlarms,
      };
      associations.push({ function: fn, eventType });
    }
    return associations;
  };

  const defaultAssociations = buildInlineFunctions(null, defaultBehavior?.functions);
  const userDefaultBehavior = defaultBehavior ?? {};

  const resolvedDefaultBehavior: BehaviorOptions = {
    ...behaviorDefaults,
    ...omit(userDefaultBehavior, "functions", "responseHeadersPolicy"),
    ...resolveHeadersPolicy(userDefaultBehavior, context),
    ...(defaultAssociations.length > 0 ? { functionAssociations: defaultAssociations } : {}),
    origin: defaultOrigin,
  };

  const resolvedAdditionalBehaviors: Record<string, BehaviorOptions> = {};
  for (const [pathPattern, config] of input.additionalBehaviors) {
    const resolvedOrigin = resolve(config.origin, context);
    const associations = buildInlineFunctions(pathPattern, config.functions);
    resolvedAdditionalBehaviors[pathPattern] = {
      ...behaviorDefaults,
      ...omit(config, "functions", "origin", "responseHeadersPolicy"),
      ...resolveHeadersPolicy(config, context),
      origin: resolvedOrigin,
      ...(associations.length > 0 ? { functionAssociations: associations } : {}),
    };
  }

  return {
    defaultBehavior: resolvedDefaultBehavior,
    additionalBehaviors: resolvedAdditionalBehaviors,
    functions,
  };
}
