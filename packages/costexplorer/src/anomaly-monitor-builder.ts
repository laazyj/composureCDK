import type { RemovalPolicy } from "aws-cdk-lib";
import { CfnAnomalyMonitor, type CfnAnomalySubscription } from "aws-cdk-lib/aws-ce";
import type { ITopic, TopicPolicy } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";
import { COPY_STATE, type Lifecycle, sanitizeConstructId } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import type { AnomalyAlert } from "./alert.js";
import { type AnomalyMonitorCoverage, toCfnMonitorShape } from "./coverage.js";
import { ANOMALY_MONITOR_DEFAULTS, ANOMALY_SUBSCRIPTION_DEFAULTS } from "./defaults.js";
import { validateMonitorName } from "./names.js";
import { createSubscription } from "./subscription.js";
import { grantCostAlertsTopicAccess } from "./topic-access.js";

/**
 * A subscription added with {@link IAnomalyMonitorBuilder.addSubscription}:
 * an {@link AnomalyAlert} and, optionally, its name.
 */
export type AnomalyMonitorSubscription = AnomalyAlert & {
  /**
   * The subscription's name, as the console and alerts show it.
   *
   * @default - `<build id>-<key>`
   */
  readonly subscriptionName?: string;
};

/**
 * Configuration properties for the anomaly monitor builder.
 */
export interface AnomalyMonitorBuilderProps {
  /**
   * The monitor's name, as the console and alerts show it. Renaming does not
   * replace the monitor.
   *
   * @default - the build id
   */
  monitorName?: string;
  /**
   * What the monitor watches. Usually set with `byService()`,
   * `byLinkedAccount()`, `byTag()`, `byCostCategory()`, `forLinkedAccounts()`,
   * `forTagValues()` or `forCostCategoryValue()`.
   *
   * @default - none; `build()` throws without one
   */
  coverage?: AnomalyMonitorCoverage;
  /**
   * What happens to the monitor when it leaves the stack.
   *
   * @default - `RETAIN` for an AWS managed monitor, `DESTROY` for a customer managed one; see {@link ANOMALY_MONITOR_DEFAULTS}
   */
  removalPolicy?: RemovalPolicy;
  /**
   * Whether to grant `costalerts.amazonaws.com` `SNS:Publish` on the topics
   * the monitor's subscriptions alert, and use of each topic's KMS key. Set
   * to `false` when you manage those policies yourself; Cost Anomaly
   * Detection cannot deliver to a topic, or through a key, whose policy does
   * not allow it, and nothing reports a missing grant: the subscription is
   * created and its subscriber shows `CONFIRMED` without one.
   *
   * @default true
   */
  topicPolicy?: boolean;
}

/**
 * The build output of an {@link IAnomalyMonitorBuilder}.
 */
export interface AnomalyMonitorBuilderResult {
  /** The `AWS::CE::AnomalyMonitor` construct. Its ARN is `attrMonitorArn`. */
  monitor: CfnAnomalyMonitor;
  /**
   * The `AWS::CE::AnomalySubscription` constructs added with
   * `addSubscription`, by key. `{}` when none were added.
   */
  subscriptions: Record<string, CfnAnomalySubscription>;
  /**
   * `AWS::SNS::TopicPolicy` constructs created for imported topics, keyed by
   * each topic's construct path. For a topic created in CDK, the publish
   * statement is added to the topic's own policy and nothing is created here.
   *
   * `{}` when no imported topic is alerted, or `topicPolicy` is `false`.
   */
  topicPolicies: Record<string, TopicPolicy>;
}

/**
 * A fluent builder for an AWS Cost Anomaly Detection monitor, and the alert
 * subscriptions that watch it.
 *
 * Wraps the {@link CfnAnomalyMonitor} and `CfnAnomalySubscription` L1
 * constructs (CDK ships no L2 for Cost Explorer). The builder writes the
 * monitor's `MonitorSpecification` and each subscription's
 * `ThresholdExpression`, so neither is hand-written JSON, and grants
 * `costalerts.amazonaws.com` access to the SNS topics alerts go to.
 *
 * AWS managed monitors are retained when they leave the stack; see
 * {@link ANOMALY_MONITOR_DEFAULTS}.
 *
 * @see https://docs.aws.amazon.com/cost-management/latest/userguide/manage-ad.html
 *
 * @example
 * ```ts
 * createAnomalyMonitorBuilder()
 *   .monitorName("LinkedAccounts")
 *   .byLinkedAccount()
 *   .addSubscription("daily", {
 *     frequency: "DAILY",
 *     emails: [email("finops@example.com")],
 *   })
 *   .build(stack, "LinkedAccountsMonitor");
 * ```
 */
export type IAnomalyMonitorBuilder = ITaggedBuilder<
  AnomalyMonitorBuilderProps,
  AnomalyMonitorBuilder
>;

class AnomalyMonitorBuilder implements Lifecycle<AnomalyMonitorBuilderResult> {
  props: Partial<AnomalyMonitorBuilderProps> = {};
  readonly #subscriptions = new Map<string, AnomalyMonitorSubscription>();

  /**
   * Watch spend by AWS service, with the AWS managed services monitor.
   *
   * An account may have only one. Standalone and management accounts that
   * enabled Cost Explorer on or after 27 March 2023 were given one by AWS, so
   * there a second fails to deploy: subscribe to the existing monitor's ARN
   * with {@link createAnomalySubscriptionBuilder} instead, or delete it first.
   */
  byService(): this {
    this.props.coverage = { managedBy: "AWS", dimension: "SERVICE" };
    return this;
  }

  /**
   * Watch every linked account separately, with an AWS managed monitor that
   * adds new accounts as they appear. Management account only.
   */
  byLinkedAccount(): this {
    this.props.coverage = { managedBy: "AWS", dimension: "LINKED_ACCOUNT" };
    return this;
  }

  /**
   * Watch every value of a cost allocation tag separately, with an AWS
   * managed monitor. Management account only.
   *
   * @param key - The cost allocation tag key. Activate it in Billing first.
   */
  byTag(key: string): this {
    this.props.coverage = { managedBy: "AWS", dimension: "TAG", key };
    return this;
  }

  /**
   * Watch every value of a cost category separately, with an AWS managed
   * monitor. Management account only.
   *
   * @param name - The cost category's name.
   */
  byCostCategory(name: string): this {
    this.props.coverage = { managedBy: "AWS", dimension: "COST_CATEGORY", key: name };
    return this;
  }

  /**
   * Watch the combined spend of 1 to 10 linked accounts, with a customer
   * managed monitor.
   *
   * @param accountIds - 12-digit account IDs.
   */
  forLinkedAccounts(accountIds: readonly string[]): this {
    this.props.coverage = { managedBy: "CUSTOMER", linkedAccounts: accountIds };
    return this;
  }

  /**
   * Watch the combined spend of 1 to 10 values of one cost allocation tag,
   * with a customer managed monitor.
   */
  forTagValues(key: string, values: readonly string[]): this {
    this.props.coverage = { managedBy: "CUSTOMER", tag: key, values };
    return this;
  }

  /**
   * Watch the spend of one cost category value, with a customer managed
   * monitor.
   */
  forCostCategoryValue(name: string, value: string): this {
    this.props.coverage = { managedBy: "CUSTOMER", costCategory: name, value };
    return this;
  }

  /**
   * Adds an alert subscription to this monitor. To alert on several monitors
   * from one subscription, use {@link createAnomalySubscriptionBuilder}.
   *
   * @param key - Names the subscription in the result's `subscriptions` and in
   *   its construct id.
   * @throws If `key` is empty or already used.
   */
  addSubscription(key: string, subscription: AnomalyMonitorSubscription): this {
    if (key === "") {
      throw new Error(`AnomalyMonitorBuilder: a subscription key must not be empty.`);
    }
    if (this.#subscriptions.has(key)) {
      throw new Error(`AnomalyMonitorBuilder: subscription "${key}" is already added.`);
    }
    this.#subscriptions.set(key, subscription);
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: AnomalyMonitorBuilder): void {
    for (const [key, subscription] of this.#subscriptions) {
      target.#subscriptions.set(key, subscription);
    }
  }

  build(
    scope: Construct,
    id: string,
    context: Record<string, object> = {},
  ): AnomalyMonitorBuilderResult {
    const {
      monitorName = id,
      coverage,
      removalPolicy,
      topicPolicy = ANOMALY_SUBSCRIPTION_DEFAULTS.topicPolicy,
    } = this.props;
    const describe = `AnomalyMonitorBuilder "${id}"`;
    if (!coverage) {
      throw new Error(
        `${describe}: set what the monitor watches, with byService(), byLinkedAccount(), ` +
          `byTag(), byCostCategory(), forLinkedAccounts(), forTagValues() or ` +
          `forCostCategoryValue().`,
      );
    }
    validateMonitorName(monitorName);

    const monitor = new CfnAnomalyMonitor(scope, id, {
      monitorName,
      ...toCfnMonitorShape(scope, coverage, describe),
    });
    monitor.applyRemovalPolicy(
      removalPolicy ?? ANOMALY_MONITOR_DEFAULTS.removalPolicy[coverage.managedBy],
    );

    const subscriptions: Record<string, CfnAnomalySubscription> = {};
    const topics: ITopic[] = [];
    for (const [key, { subscriptionName, ...alert }] of this.#subscriptions) {
      const safeKey = sanitizeConstructId(key);
      const built = createSubscription(
        scope,
        `${id}${safeKey[0].toUpperCase()}${safeKey.slice(1)}Subscription`,
        {
          subscriptionName: subscriptionName ?? `${id}-${key}`,
          monitorArns: [monitor.attrMonitorArn],
          alert,
          context,
          describe: `${describe} subscription "${key}"`,
        },
      );
      subscriptions[key] = built.subscription;
      if (built.topic) topics.push(built.topic);
    }

    const topicPolicies = topicPolicy ? grantCostAlertsTopicAccess(scope, id, topics) : {};

    return { monitor, subscriptions, topicPolicies };
  }
}

/**
 * Creates a new {@link IAnomalyMonitorBuilder} for an AWS Cost Anomaly
 * Detection monitor.
 */
export function createAnomalyMonitorBuilder(): IAnomalyMonitorBuilder {
  return taggedBuilder<AnomalyMonitorBuilderProps, AnomalyMonitorBuilder>(AnomalyMonitorBuilder);
}
