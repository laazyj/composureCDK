import { type Resolvable, resolveFrom } from "@composurecdk/core";
import { Aspects, Stack } from "aws-cdk-lib";
import type { CfnAlarm, CfnCompositeAlarm, IAlarm, IAlarmAction } from "aws-cdk-lib/aws-cloudwatch";
import { type IConstruct } from "constructs";
import { alarmLabelsOf } from "../alarm-labels.js";
import { checkActionRegions } from "./alarm-action-regions.js";
import {
  type AlarmMatchContext,
  type AlarmRuleScope,
  isCfnAlarm,
  isCfnCompositeAlarm,
  ruleMatches,
} from "./policy-matcher.js";

export type { AlarmMatchContext, AlarmMatcher } from "./policy-matcher.js";

/**
 * The actions for one alarm state: a fixed array, or a function that chooses
 * them for each alarm from its {@link AlarmMatchContext}.
 *
 * The policy calls a function once for each alarm it applies to, during
 * synthesis. Returning `undefined` or `[]` adds nothing. Duplicates are
 * dropped by identity, so return the same `IAlarmAction` instance for the
 * same target, rather than a new one on each call.
 */
export type AlarmActions =
  readonly IAlarmAction[] | ((ctx: AlarmMatchContext) => readonly IAlarmAction[] | undefined);

/**
 * A set of actions, one {@link AlarmActions} per alarm state. All are optional.
 *
 * Each can be a `ref` to a component of a composed system, such as an alarm
 * topic, that resolves to {@link AlarmActions}. The policy resolves it from
 * each alarm during synthesis, against the systems built into the alarm's
 * scope or a scope above it (`resolveFrom` in `@composurecdk/core`), so the
 * policy can be installed before the system builds.
 */
export interface AlarmActionSet {
  /** @default - no alarm actions */
  alarmActions?: Resolvable<AlarmActions>;
  /** @default - no OK actions */
  okActions?: Resolvable<AlarmActions>;
  /** @default - no insufficient-data actions */
  insufficientDataActions?: Resolvable<AlarmActions>;
}

/** A rule: a matcher (or matchers) plus an action set, with optional scoping flags. */
export interface AlarmActionRule extends AlarmActionSet, AlarmRuleScope {
  /**
   * When this rule matches, suppress `defaults` for the alarm.
   *
   * @default false
   */
  replaceDefaults?: boolean;
}

/** Configuration for {@link alarmActionsPolicy}. */
export interface AlarmActionsPolicyConfig {
  /**
   * Actions applied to every matched alarm unless a matching rule sets
   * `replaceDefaults: true`.
   *
   * @default - no default actions
   */
  defaults?: AlarmActionSet;
  /**
   * Ordered list of overrides. All matching rules contribute (append semantics).
   *
   * @default - no rules
   */
  rules?: AlarmActionRule[];
  /**
   * Skip alarms that already have non-empty `alarmActions`.
   *
   * @default false
   */
  skipIfAlreadyConfigured?: boolean;
}

interface L2AlarmLike {
  addAlarmAction(...actions: IAlarmAction[]): void;
  addOkAction(...actions: IAlarmAction[]): void;
  addInsufficientDataAction(...actions: IAlarmAction[]): void;
}

function isL2AlarmLike(node: IConstruct | undefined): node is IConstruct & L2AlarmLike {
  if (node === undefined) return false;
  const candidate = node as unknown as Record<string, unknown>;
  return (
    typeof candidate.addAlarmAction === "function" &&
    typeof candidate.addOkAction === "function" &&
    typeof candidate.addInsufficientDataAction === "function"
  );
}

function isAlreadyConfigured(cfn: CfnAlarm | CfnCompositeAlarm): boolean {
  // `cfn.alarmActions` is always a Lazy-wrapped array at aspect-visit time,
  // even when empty. Resolve it against the owning Stack to inspect real contents.
  const actions = cfn.alarmActions;
  if (actions === undefined) return false;
  const resolved: unknown = Stack.of(cfn).resolve(actions);
  if (resolved === undefined || resolved === null) return false;
  if (Array.isArray(resolved)) return resolved.length > 0;
  return true;
}

function actionsFor(
  value: Resolvable<AlarmActions> | undefined,
  ctx: AlarmMatchContext,
): readonly IAlarmAction[] {
  const actions = value === undefined ? undefined : resolveFrom(ctx.alarm ?? ctx.cfn, value);
  return (typeof actions === "function" ? actions(ctx) : actions) ?? [];
}

function dedupe<T>(items: readonly T[]): T[] {
  const seen = new Set<T>();
  const result: T[] = [];
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

type AlarmVisitor = (
  cfn: CfnAlarm | CfnCompositeAlarm,
  alarm: (IConstruct & L2AlarmLike) | undefined,
  isComposite: boolean,
) => void;

function visitAlarms(scope: IConstruct, visit: AlarmVisitor): void {
  Aspects.of(scope).add({
    visit(node: IConstruct): void {
      const isAlarm = isCfnAlarm(node);
      const isComposite = isCfnCompositeAlarm(node);
      if (!isAlarm && !isComposite) return;
      const parent = node.node.scope;
      const l2 = isL2AlarmLike(parent) ? parent : undefined;
      visit(node, l2, isComposite);
    },
  });
}

/**
 * Attaches CloudWatch alarm actions to every `Alarm` and `CompositeAlarm`
 * (L2) construct under `scope`, at synth time. It does so by registering a
 * CDK {@link https://docs.aws.amazon.com/cdk/v2/guide/aspects.html | Aspect}.
 * Call once with any scope — an `App`, a `Stack`, or the scope passed to
 * `.build()` for a composed system; alarms added after the call still pick
 * up the policy, so call ordering is irrelevant as long as it happens before
 * `app.synth()`. In particular, there is no need
 * to wrap this call in `afterBuild` — the Aspect runs after the construct
 * tree is finalised, not at call time. The only temporal constraint is that
 * any `IAlarmAction` instances in `config` (e.g. `new SnsAction(topic)`)
 * must reference constructs that already exist when the policy is called, or
 * be given as a `ref`: see {@link AlarmActionSet}.
 *
 * Detection uses the version-portable `isCfnAlarm` / `isCfnCompositeAlarm`
 * guards (`CfnResource.isCfnResource` + `cfnResourceType`, so they work below
 * aws-cdk-lib 2.231.0) on the L1 resource; the L2 parent is found via
 * duck-typing on `addAlarmAction`. Actions are attached through
 * the L2 so that `IAlarmAction.bind()` runs and permissions are wired
 * correctly. Bare `CfnAlarm` nodes (created without an L2 wrapper) get no
 * actions, though their actions' regions are still checked.
 *
 * `defaults` apply to every matched alarm; `rules` append additional actions.
 * A rule matches if any of its `match` entries matches. Set
 * `replaceDefaults: true` on a rule to suppress defaults for its matched
 * alarms.
 *
 * Any action field, in `defaults` or a rule, can instead be a function of the
 * alarm's match context, to choose actions by its labels or its stack. It runs
 * at synthesis, so the actions it returns need only exist by then: see
 * {@link AlarmActions}.
 *
 * A `ref` can resolve to that function, so one policy on the `App` can route
 * each region's alarms to that region's topic where the topics are components.
 *
 * An alarm can only notify an SNS topic in its own region, so the policy fails
 * synthesis for every alarm in its scope with an action that notifies a topic
 * in another, however the action was added, naming the alarm and the topic.
 * Regions that are tokens, in a stack with no `env`, are not compared.
 *
 * @example
 * ```ts
 * alarmActionsPolicy(app, {
 *   defaults: { alarmActions: [new SnsAction(standardTopic)] },
 *   rules: [
 *     { match: "Errors", alarmActions: [new SnsAction(pagerTopic)] },
 *     { match: (ctx) => ctx.labels.class === "caller", alarmActions: [new SnsAction(lowTopic)] },
 *   ],
 * });
 *
 * // The topic is a component of the system built into `app`.
 * alarmActionsPolicy(app, {
 *   defaults: { alarmActions: ref("alerts", (r: TopicBuilderResult) => [new SnsAction(r.topic)]) },
 * });
 * ```
 */
export function alarmActionsPolicy(scope: IConstruct, config: AlarmActionsPolicyConfig): void {
  const { defaults, rules = [], skipIfAlreadyConfigured = false } = config;
  const processed = new WeakSet<IConstruct>();

  visitAlarms(scope, (cfn, alarm, isComposite) => {
    addActions(cfn, alarm, isComposite);
    checkActionRegions(cfn);
  });

  function addActions(
    cfn: CfnAlarm | CfnCompositeAlarm,
    alarm: (IConstruct & L2AlarmLike) | undefined,
    isComposite: boolean,
  ): void {
    if (alarm === undefined) return;
    if (processed.has(alarm)) return;
    if (skipIfAlreadyConfigured && isAlreadyConfigured(cfn)) return;

    const ctx: AlarmMatchContext = {
      alarm: alarm as unknown as IAlarm,
      cfn,
      id: alarm.node.id,
      path: alarm.node.path,
      isComposite,
      labels: alarmLabelsOf(alarm),
    };

    const matched = rules.filter((r) => ruleMatches(r, ctx));
    const replaceDefaults = matched.some((r) => r.replaceDefaults === true);

    const sets = [...(defaults !== undefined && !replaceDefaults ? [defaults] : []), ...matched];
    const collect = (pick: (set: AlarmActionSet) => Resolvable<AlarmActions> | undefined) =>
      dedupe(sets.flatMap((set) => actionsFor(pick(set), ctx)));

    const uniqueAlarm = collect((set) => set.alarmActions);
    const uniqueOk = collect((set) => set.okActions);
    const uniqueInsufficient = collect((set) => set.insufficientDataActions);

    if (uniqueAlarm.length > 0) alarm.addAlarmAction(...uniqueAlarm);
    if (uniqueOk.length > 0) alarm.addOkAction(...uniqueOk);
    if (uniqueInsufficient.length > 0) alarm.addInsufficientDataAction(...uniqueInsufficient);

    processed.add(alarm);
  }
}
