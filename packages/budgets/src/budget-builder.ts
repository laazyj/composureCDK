import { CfnBudget, type CfnBudgetProps } from "aws-cdk-lib/aws-budgets";
import type { ITopic, TopicPolicy } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";
import {
  Builder,
  COPY_STATE,
  type IBuilder,
  type Lifecycle,
  sanitizeConstructId,
} from "@composurecdk/core";
import {
  type AlarmConfigurer,
  AlarmDefinitionBuilder,
  type AlarmsOf,
  type WithCustomAlarms,
} from "@composurecdk/cloudwatch";
import { type BudgetActionEntry, type BudgetActionResult, buildBudgetAction } from "./actions.js";
import type { BudgetAlarmConfig, BudgetAlarmKey } from "./alarm-config.js";
import { buildBudgetAlarms } from "./budget-alarm-builder.js";
import { assertValidBudgetCurrency, warnIfNonUsdCurrency } from "./currency.js";
import { BUDGET_DEFAULTS } from "./defaults.js";
import {
  assertEmailSubscriberLimit,
  hasAnySubscriber,
  type NotificationEntry,
  type NotificationType,
  type NotifySubscribers,
  resolveSubscribers,
  toCfnNotificationWithSubscribers,
} from "./notifications.js";
import { createBudgetsTopicPolicies } from "./topic-policy.js";

/**
 * Spend limit for a cost or usage budget.
 */
export interface BudgetLimit {
  /** Numeric limit. */
  amount: number;
  /**
   * Currency or usage unit.
   *
   * For `COST` budgets, must be a recognised AWS Budgets currency
   * (validated at synth — see {@link DEFAULT_BUDGET_CURRENCIES}). The
   * builder also emits a non-fatal warning when this is anything other
   * than `"USD"`, since the account's billing currency isn't visible
   * at synth and a mismatch is rejected at deploy time.
   *
   * @default "USD"
   */
  unit?: string;
}

/**
 * Configuration properties for the budget builder.
 */
export interface BudgetBuilderProps {
  /**
   * Name used for `BudgetName` in the `BudgetData` property.
   *
   * @default - a name CloudFormation generates
   */
  budgetName?: string;
  /**
   * One of `COST`, `USAGE`, `RI_UTILIZATION`, `RI_COVERAGE`,
   * `SAVINGS_PLANS_UTILIZATION`, `SAVINGS_PLANS_COVERAGE`.
   *
   * @default "COST"
   */
  budgetType?: string;
  /** @default "MONTHLY" */
  timeUnit?: string;
  /**
   * Spend limit (required for COST and USAGE budgets).
   *
   * @default - no limit; `build()` throws for a COST or USAGE budget without one
   */
  limit?: BudgetLimit;
  /**
   * CloudFormation `CostFilters` map. Keys are filter dimensions
   * (`Service`, `Region`, `LinkedAccount`, `TagKeyValue`, …) and values
   * are arrays of filter values.
   *
   * @default - no cost filters
   */
  costFilters?: Record<string, string[]>;
  /**
   * CloudFormation `CostTypes` passthrough.
   *
   * @default - AWS Budgets' default cost types
   */
  costTypes?: CfnBudget.CostTypesProperty;
  /**
   * Configuration for the AWS-recommended billing alarm.
   *
   * Pass a {@link BudgetAlarmConfig.estimatedCharges} entry to opt in. Set
   * to `false` to suppress recommended alarms entirely; custom alarms added
   * via {@link IBudgetBuilder.addAlarm} are unaffected.
   *
   * Note: `AWS/Billing EstimatedCharges` is emitted in `us-east-1` only.
   * If this builder is used outside `us-east-1`, the synthesised alarm
   * will never receive data — the builder emits a synth-time warning.
   * For non-`us-east-1` stacks, suppress this builder's alarms with
   * `recommendedAlarms: false` and create alarms in a `us-east-1` stack
   * via {@link createBudgetAlarmBuilder}.
   *
   * @default - no alarms until `estimatedCharges` is set
   *
   * @see BudgetAlarmConfig
   * @see https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/monitor_estimated_charges_with_cloudwatch.html
   */
  recommendedAlarms?: BudgetAlarmConfig | false;
  /**
   * Whether to grant `budgets.amazonaws.com` `SNS:Publish` on the SNS
   * topics this budget notifies. Set to `false` when you manage those
   * topics' access policies yourself; Budgets cannot deliver to a topic
   * whose policy does not allow it.
   *
   * @default true
   */
  topicPolicy?: boolean;
}

/**
 * The build output of an {@link IBudgetBuilder}.
 */
export interface BudgetBuilderResult {
  /** The `AWS::Budgets::Budget` construct. */
  budget: CfnBudget;
  /**
   * `AWS::SNS::TopicPolicy` constructs the builder created for imported SNS
   * topics referenced as notification subscribers, keyed by the topic's
   * fully-qualified node path. For a topic created in CDK, the
   * `budgets.amazonaws.com` publish statement is added to the topic's own
   * policy and nothing is created here; see
   * {@link createBudgetsTopicPolicies} for why.
   *
   * `{}` when no imported SNS topics were subscribed, or `topicPolicy` is
   * `false`.
   */
  topicPolicies: Record<string, TopicPolicy>;
  /**
   * CloudWatch alarms created for the budget.
   *
   * Includes both AWS-recommended alarms (`estimatedCharges`, off by
   * default) and any custom alarms added via
   * {@link IBudgetBuilder.addAlarm}. Empty unless the caller opts in via
   * `recommendedAlarms` or `addAlarm`.
   *
   * No alarm actions are configured — apply them via the result or an
   * `afterBuild` hook.
   *
   * A recommended alarm is `Alarm | undefined`: it is off unless configured.
   * Any other key is a compile error; read a custom alarm through
   * {@link WithCustomAlarms}.
   */
  alarms: AlarmsOf<BudgetAlarmKey>;
  /**
   * The budget's actions, keyed by the key given to
   * {@link IBudgetBuilder.addAction}, each with the execution role the
   * builder created for it.
   *
   * `{}` when no actions were added.
   */
  actions: Record<string, BudgetActionResult>;
}

/**
 * A fluent builder for configuring and creating an AWS Budget.
 *
 * Wraps the {@link CfnBudget} L1 construct (the CDK does not ship an L2
 * for Budgets) with well-architected defaults, helpers for the
 * percentage-threshold notification shape, and automatic
 * `budgets.amazonaws.com` publish permission on SNS subscriber topics.
 *
 * The builder can also create the AWS-recommended `EstimatedCharges`
 * billing alarm; opt in via `recommendedAlarms`. For non-`us-east-1`
 * stacks, route the alarms separately via
 * {@link createBudgetAlarmBuilder}.
 *
 * @example
 * ```ts
 * createBudgetBuilder()
 *   .budgetName("AgentBudget")
 *   .limit({ amount: 50 })
 *   .notifyOnActual(100, {
 *     emails: [email("ops@example.com")],
 *     sns: ref("alerts", r => r.topic),
 *   })
 *   .withRecommendedThresholds({ emails: [email("ops@example.com")] })
 *   .build(stack, "AgentBudget");
 * ```
 */
// eslint-disable-next-line composurecdk/builder-must-be-tagged -- AWS::Budgets::Budget has no Tags property
export type IBudgetBuilder = IBuilder<BudgetBuilderProps, BudgetBuilder>;

class BudgetBuilder implements Lifecycle<WithCustomAlarms<BudgetBuilderResult, string>> {
  props: Partial<BudgetBuilderProps> = {};
  readonly #notifications: NotificationEntry[] = [];
  readonly #customAlarms: AlarmDefinitionBuilder<CfnBudget>[] = [];
  /** Keyed by the action's construct-id suffix, which must be unique. */
  readonly #actions = new Map<string, { key: string; entry: BudgetActionEntry }>();

  /**
   * Add a notification that fires when ACTUAL spend crosses the given
   * percentage of the budget limit.
   *
   * @param thresholdPercent - Percentage of the budget limit (e.g. `80`).
   *   For absolute-value thresholds, use {@link addNotification} directly.
   * @param subscribers - Up to one SNS topic plus up to ten validated
   *   email addresses. AWS Budgets caps each notification at 1 SNS + up
   *   to 10 EMAIL subscribers.
   */
  notifyOnActual(thresholdPercent: number, subscribers: NotifySubscribers): this {
    return this.#addPercentageNotification("ACTUAL", thresholdPercent, subscribers);
  }

  /**
   * Add a notification that fires when FORECASTED spend crosses the
   * given percentage of the budget limit.
   *
   * @param thresholdPercent - Percentage of the budget limit (e.g. `100`).
   *   For absolute-value thresholds, use {@link addNotification} directly.
   * @param subscribers - Up to one SNS topic plus up to ten validated
   *   email addresses.
   */
  notifyOnForecasted(thresholdPercent: number, subscribers: NotifySubscribers): this {
    return this.#addPercentageNotification("FORECASTED", thresholdPercent, subscribers);
  }

  /**
   * Raw notification passthrough for callers that need the full
   * CloudFormation surface (e.g. absolute-value thresholds).
   */
  addNotification(entry: NotificationEntry): this {
    this.#notifications.push(entry);
    return this;
  }

  /**
   * Apply the well-architected recommended notification thresholds:
   *
   * - `ACTUAL` at 80% — early warning before breach.
   * - `FORECASTED` at 100% — trending-over-budget alert.
   *
   * Must be called with at least one subscriber; the same subscriber
   * set is used for both thresholds.
   *
   * @see https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-best-practices.html
   */
  withRecommendedThresholds(subscribers: NotifySubscribers): this {
    if (!hasAnySubscriber(subscribers)) {
      throw new Error(
        `BudgetBuilder: withRecommendedThresholds(...) must be called with at least one subscriber.`,
      );
    }
    const { actualPercent, forecastedPercent } = BUDGET_DEFAULTS.recommendedThresholds;
    this.#notifications.push(
      { notificationType: "ACTUAL", threshold: actualPercent, subscribers },
      { notificationType: "FORECASTED", threshold: forecastedPercent, subscribers },
    );
    return this;
  }

  /**
   * Adds a custom CloudWatch alarm against the budget. The configure
   * callback receives a fresh {@link AlarmDefinitionBuilder} pre-set with
   * the alarm's key; configure metric, threshold, comparison and any
   * other options.
   *
   * Custom alarms are materialised in this builder's stack alongside any
   * recommended alarms. Like the recommended `EstimatedCharges` alarm,
   * custom alarms on `AWS/Billing` metrics will only fire when this
   * stack is in `us-east-1` — the builder emits the same synth-time
   * warning (`@composurecdk/budgets:alarm-region`) when used elsewhere.
   * For non-`us-east-1` stacks, route alarms via
   * {@link createBudgetAlarmBuilder} into a `us-east-1` stack.
   */
  addAlarm(key: string, configure: AlarmConfigurer<CfnBudget>): this {
    this.#customAlarms.push(configure(new AlarmDefinitionBuilder<CfnBudget>(key)));
    return this;
  }

  /**
   * Adds a set of custom alarms in one call: each entry exactly as if by
   * `addAlarm(key, configure)`, in the record's iteration order.
   */
  addAlarms(alarms: Record<string, AlarmConfigurer<CfnBudget>>): this {
    for (const [key, configure] of Object.entries(alarms)) {
      this.addAlarm(key, configure);
    }
    return this;
  }

  /**
   * Add a budget action: something AWS Budgets does, not just says, when the
   * threshold is crossed. It can apply a service control policy, attach an
   * IAM policy, or stop EC2 or RDS instances. Unless the entry supplies an
   * `executionRole`, the builder creates one with only the permissions the
   * action needs.
   *
   * Budgets data refreshes up to three times a day, so an action is a
   * backstop, not a real-time cap. The package README covers approval,
   * reversal and the permissions each action type gets.
   *
   * @param key - Names the action in {@link BudgetBuilderResult.actions} and
   *   in its construct id, so reordering actions does not replace them.
   * @see https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-controls.html
   */
  addAction(key: string, entry: BudgetActionEntry): this {
    if (key === "") throw new Error(`BudgetBuilder: addAction(...) needs a non-empty key.`);
    if (!hasAnySubscriber(entry.subscribers)) {
      throw new Error(`BudgetBuilder: action "${key}" needs at least one subscriber.`);
    }
    const sanitized = sanitizeConstructId(key);
    const idSuffix = `${sanitized.charAt(0).toUpperCase()}${sanitized.slice(1)}Action`;
    const clash = this.#actions.get(idSuffix);
    if (clash) {
      throw new Error(
        `BudgetBuilder: action "${key}" would share a construct id with action "${clash.key}".`,
      );
    }
    this.#actions.set(idSuffix, { key, entry });
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: BudgetBuilder): void {
    target.#notifications.push(...this.#notifications);
    target.#customAlarms.push(...this.#customAlarms);
    for (const [idSuffix, action] of this.#actions) target.#actions.set(idSuffix, action);
  }

  build(
    scope: Construct,
    id: string,
    context: Record<string, object> = {},
  ): WithCustomAlarms<BudgetBuilderResult, string> {
    const {
      recommendedAlarms: alarmConfig,
      topicPolicy = BUDGET_DEFAULTS.topicPolicy,
      ...budgetProps
    } = this.props;

    const budgetType = budgetProps.budgetType ?? BUDGET_DEFAULTS.budgetType;
    const timeUnit = budgetProps.timeUnit ?? BUDGET_DEFAULTS.timeUnit;

    const requiresLimit = budgetType === "COST" || budgetType === "USAGE";
    if (requiresLimit && !budgetProps.limit) {
      throw new Error(
        `BudgetBuilder "${id}": limit({ amount, unit }) must be set for ${budgetType} budgets.`,
      );
    }

    const limitUnit = budgetProps.limit?.unit ?? BUDGET_DEFAULTS.limitUnit;
    if (budgetType === "COST" && budgetProps.limit) {
      assertValidBudgetCurrency(limitUnit, `BudgetBuilder "${id}": limit unit`);
      warnIfNonUsdCurrency(scope, limitUnit, `BudgetBuilder "${id}": limit unit`);
    }

    const { notificationsWithSubscribers, snsTopics } = this.#buildNotifications(id, context);

    const budgetData: CfnBudget.BudgetDataProperty = {
      budgetName: budgetProps.budgetName,
      budgetType,
      timeUnit,
      ...(budgetProps.limit
        ? {
            budgetLimit: {
              amount: budgetProps.limit.amount,
              unit: limitUnit,
            },
          }
        : {}),
      ...(budgetProps.costFilters ? { costFilters: budgetProps.costFilters } : {}),
      ...(budgetProps.costTypes ? { costTypes: budgetProps.costTypes } : {}),
    };

    const cfnProps: CfnBudgetProps = {
      budget: budgetData,
      ...(notificationsWithSubscribers.length > 0 ? { notificationsWithSubscribers } : {}),
    };

    const budget = new CfnBudget(scope, id, cfnProps);

    const actions: Record<string, BudgetActionResult> = {};
    for (const [idSuffix, { key, entry }] of this.#actions) {
      const built = buildBudgetAction(
        scope,
        `${id}${idSuffix}`,
        `BudgetBuilder "${id}" action "${key}"`,
        // Ref returns the budget's name, and orders the action after it.
        budget.ref,
        entry,
        context,
      );
      actions[key] = built.result;
      snsTopics.push(...built.snsTopics);
    }

    const topicPolicies = topicPolicy ? createBudgetsTopicPolicies(scope, id, snsTopics) : {};
    const alarms = buildBudgetAlarms(
      scope,
      id,
      { budget },
      {
        recommendedAlarms: alarmConfig,
        customAlarms: this.#customAlarms,
      },
    );

    return { budget, topicPolicies, alarms, actions };
  }

  #addPercentageNotification(
    notificationType: NotificationType,
    thresholdPercent: number,
    subscribers: NotifySubscribers,
  ): this {
    if (!hasAnySubscriber(subscribers)) {
      throw new Error(
        `BudgetBuilder: ${notificationType} notification at ${String(thresholdPercent)}% requires at least one subscriber.`,
      );
    }
    this.#notifications.push({ notificationType, threshold: thresholdPercent, subscribers });
    return this;
  }

  #buildNotifications(
    id: string,
    context: Record<string, object>,
  ): {
    notificationsWithSubscribers: CfnBudget.NotificationWithSubscribersProperty[];
    snsTopics: ITopic[];
  } {
    const notificationsWithSubscribers: CfnBudget.NotificationWithSubscribersProperty[] = [];
    const allSnsTopics: ITopic[] = [];

    for (const entry of this.#notifications) {
      assertEmailSubscriberLimit(
        entry.subscribers,
        `BudgetBuilder "${id}": ${describeNotification(entry)}`,
      );

      const resolved = resolveSubscribers(entry.subscribers, context);
      notificationsWithSubscribers.push(toCfnNotificationWithSubscribers(entry, resolved.cfn));
      allSnsTopics.push(...resolved.snsTopics);
    }

    return { notificationsWithSubscribers, snsTopics: allSnsTopics };
  }
}

function describeNotification(entry: NotificationEntry): string {
  const unit = (entry.thresholdType ?? "PERCENTAGE") === "PERCENTAGE" ? "%" : "";
  return `notification ${entry.notificationType} @ ${String(entry.threshold)}${unit}`;
}

/**
 * Creates a new {@link IBudgetBuilder} for configuring an AWS Budget.
 */
export function createBudgetBuilder(): IBudgetBuilder {
  // eslint-disable-next-line composurecdk/builder-must-be-tagged -- AWS::Budgets::Budget has no Tags property
  return Builder<BudgetBuilderProps, BudgetBuilder>(BudgetBuilder);
}
