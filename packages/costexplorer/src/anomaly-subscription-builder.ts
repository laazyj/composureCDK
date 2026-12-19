import type { CfnAnomalyMonitor, CfnAnomalySubscription } from "aws-cdk-lib/aws-ce";
import type { TopicPolicy } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";
import { type Lifecycle, resolve, type Resolvable } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import type { AnomalyAlert } from "./alert.js";
import { ANOMALY_SUBSCRIPTION_DEFAULTS } from "./defaults.js";
import { createSubscription } from "./subscription.js";
import { grantCostAlertsTopicAccess } from "./topic-access.js";

/**
 * Configuration properties for the anomaly subscription builder.
 */
export interface AnomalySubscriptionBuilderProps {
  /**
   * The subscription's name, as the console and alerts show it.
   *
   * @default - the build id
   */
  subscriptionName?: string;
  /**
   * The monitors to alert on: monitors built in this app (or `ref`s to
   * them), or the ARN of a monitor made elsewhere, such as the services
   * monitor AWS creates for accounts that enable Cost Explorer. Find an ARN
   * with `aws ce get-anomaly-monitors`.
   *
   * @default - none; `build()` throws without at least one
   */
  monitors?: Resolvable<CfnAnomalyMonitor | string>[];
  /**
   * How, and how often, to alert.
   *
   * @default - none; `build()` throws without one
   */
  alert?: AnomalyAlert;
  /**
   * Whether to grant `costalerts.amazonaws.com` `SNS:Publish` on an
   * immediate alert's topic, and use of its KMS key. Set to `false` when you
   * manage those policies yourself. Nothing reports a missing grant: the
   * subscription is created and its subscriber shows `CONFIRMED` without one,
   * and its alerts are never delivered.
   *
   * @default true
   */
  topicPolicy?: boolean;
}

/**
 * The build output of an {@link IAnomalySubscriptionBuilder}.
 */
export interface AnomalySubscriptionBuilderResult {
  /** The `AWS::CE::AnomalySubscription` construct. */
  subscription: CfnAnomalySubscription;
  /**
   * The `AWS::SNS::TopicPolicy` created when an immediate alert's topic is
   * imported, keyed by the topic's construct path. `{}` otherwise.
   */
  topicPolicies: Record<string, TopicPolicy>;
}

/**
 * A fluent builder for one AWS Cost Anomaly Detection alert subscription
 * across one or more monitors.
 *
 * For a subscription to a single monitor built in the same app, prefer
 * `addSubscription` on {@link createAnomalyMonitorBuilder}. Use this builder
 * when one subscription should cover several monitors, or a monitor the app
 * does not manage.
 *
 * @example
 * ```ts
 * createAnomalySubscriptionBuilder()
 *   .monitors([
 *     ref<AnomalyMonitorBuilderResult>("linkedAccounts").get("monitor"),
 *     "arn:aws:ce::111122223333:anomalymonitor/...",
 *   ])
 *   .alert({ frequency: "DAILY", emails: [email("finops@example.com")] })
 *   .build(stack, "AllMonitorsDaily");
 * ```
 */
export type IAnomalySubscriptionBuilder = ITaggedBuilder<
  AnomalySubscriptionBuilderProps,
  AnomalySubscriptionBuilder
>;

class AnomalySubscriptionBuilder implements Lifecycle<AnomalySubscriptionBuilderResult> {
  props: Partial<AnomalySubscriptionBuilderProps> = {};

  build(
    scope: Construct,
    id: string,
    context: Record<string, object> = {},
  ): AnomalySubscriptionBuilderResult {
    const {
      subscriptionName = id,
      monitors = [],
      alert,
      topicPolicy = ANOMALY_SUBSCRIPTION_DEFAULTS.topicPolicy,
    } = this.props;
    const describe = `AnomalySubscriptionBuilder "${id}"`;
    if (monitors.length === 0) {
      throw new Error(`${describe}: monitors([...]) must name at least one monitor.`);
    }
    if (!alert) {
      throw new Error(`${describe}: alert({ frequency, ... }) must be set.`);
    }

    const monitorArns = monitors.map((m) => {
      const monitor = resolve(m, context);
      return typeof monitor === "string" ? monitor : monitor.attrMonitorArn;
    });

    const { subscription, topic } = createSubscription(scope, id, {
      subscriptionName,
      monitorArns,
      alert,
      context,
      describe,
    });

    const topicPolicies = topicPolicy
      ? grantCostAlertsTopicAccess(scope, id, topic ? [topic] : [])
      : {};

    return { subscription, topicPolicies };
  }
}

/**
 * Creates a new {@link IAnomalySubscriptionBuilder} for an AWS Cost Anomaly
 * Detection alert subscription.
 */
export function createAnomalySubscriptionBuilder(): IAnomalySubscriptionBuilder {
  return taggedBuilder<AnomalySubscriptionBuilderProps, AnomalySubscriptionBuilder>(
    AnomalySubscriptionBuilder,
  );
}
