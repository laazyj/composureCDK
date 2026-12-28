import { CfnAnomalySubscription } from "aws-cdk-lib/aws-ce";
import type { ITopic } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";
import { type AnomalyAlert, resolveAlert } from "./alert.js";
import { ANOMALY_SUBSCRIPTION_DEFAULTS } from "./defaults.js";
import { toThresholdExpression } from "./min-impact.js";
import { validateSubscriptionName } from "./names.js";

/** What {@link createSubscription} needs. */
interface SubscriptionSpec {
  readonly subscriptionName: string;
  readonly monitorArns: string[];
  readonly alert: AnomalyAlert;
  readonly context: Record<string, object>;
  /** Names the subscription in error messages. */
  readonly describe: string;
}

/**
 * Creates one `AWS::CE::AnomalySubscription`, and returns it with the topic
 * it publishes to, if any, so the caller can grant access to it.
 */
export function createSubscription(
  scope: Construct,
  id: string,
  spec: SubscriptionSpec,
): { subscription: CfnAnomalySubscription; topic?: ITopic } {
  validateSubscriptionName(spec.subscriptionName);
  const { subscribers, topic } = resolveAlert(spec.alert, spec.context, spec.describe);
  const minImpact = spec.alert.minImpact ?? ANOMALY_SUBSCRIPTION_DEFAULTS.minImpact;

  const subscription = new CfnAnomalySubscription(scope, id, {
    subscriptionName: spec.subscriptionName,
    frequency: spec.alert.frequency,
    monitorArnList: spec.monitorArns,
    subscribers,
    thresholdExpression: toThresholdExpression(scope, minImpact, spec.describe),
  });
  return { subscription, topic };
}
