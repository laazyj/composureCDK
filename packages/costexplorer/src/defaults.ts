import { RemovalPolicy } from "aws-cdk-lib";
import type { AnomalyMonitorCoverage } from "./coverage.js";
import type { MinImpact } from "./min-impact.js";

/**
 * Defaults applied to every monitor built with
 * {@link createAnomalyMonitorBuilder}. Each can be overridden through the
 * builder's fluent API.
 */
export interface AnomalyMonitorDefaults {
  /**
   * What happens to a monitor when it leaves the stack, keyed by its
   * coverage's `managedBy`.
   *
   * An AWS managed monitor is retained. An account may have only one AWS
   * services monitor, and one other AWS managed monitor, so it is an account
   * singleton, and subscriptions made in the console or by other apps may be
   * attached to it. The cost: redeploying a destroyed stack fails on the quota
   * until the retained monitor is adopted or deleted by hand.
   *
   * A customer managed monitor is destroyed. An account may have 500, and
   * nothing outside the stack is likely to depend on it.
   */
  readonly removalPolicy: Readonly<Record<AnomalyMonitorCoverage["managedBy"], RemovalPolicy>>;
}

/** See {@link AnomalyMonitorDefaults}. */
export const ANOMALY_MONITOR_DEFAULTS: AnomalyMonitorDefaults = {
  removalPolicy: {
    AWS: RemovalPolicy.RETAIN,
    CUSTOMER: RemovalPolicy.DESTROY,
  },
};

/**
 * Defaults applied to every subscription, whether added with
 * `addSubscription` on a monitor builder or built with
 * {@link createAnomalySubscriptionBuilder}.
 */
export interface AnomalySubscriptionDefaults {
  /**
   * The smallest anomaly a subscription alerts on: $100 of impact, and 40%
   * above expected spend. These are the thresholds AWS gives the subscription
   * it creates for accounts that enable Cost Explorer.
   *
   * @see https://aws.amazon.com/about-aws/whats-new/2023/03/aws-cost-anomaly-detection-configured-cost-explorer-users
   */
  readonly minImpact: MinImpact;
  /**
   * Grant `costalerts.amazonaws.com` access to the SNS topics, and their KMS
   * keys, that subscriptions alert. Without the grant, alerts are not
   * delivered.
   */
  readonly topicPolicy: boolean;
}

/** See {@link AnomalySubscriptionDefaults}. */
export const ANOMALY_SUBSCRIPTION_DEFAULTS: AnomalySubscriptionDefaults = {
  minImpact: { absolute: 100, percentage: 40, match: "all" },
  topicPolicy: true,
};

/**
 * Defaults applied to every activation built with
 * {@link createCostAllocationTagsBuilder}. Each can be overridden through the
 * builder's fluent API.
 */
export interface CostAllocationTagsDefaults {
  /**
   * Keys stay active when they leave the builder or the stack. Activation
   * applies to the whole account, so other stacks, reports, budgets and cost
   * categories may depend on a key.
   */
  readonly removalPolicy: RemovalPolicy.RETAIN | RemovalPolicy.DESTROY;
}

/** See {@link CostAllocationTagsDefaults}. */
export const COST_ALLOCATION_TAGS_DEFAULTS: CostAllocationTagsDefaults = {
  removalPolicy: RemovalPolicy.RETAIN,
};
