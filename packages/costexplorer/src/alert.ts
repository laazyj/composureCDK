import type { CfnAnomalySubscription } from "aws-cdk-lib/aws-ce";
import type { ITopic } from "aws-cdk-lib/aws-sns";
import { resolve, type Resolvable } from "@composurecdk/core";
import type { Email } from "./email.js";
import type { MinImpact } from "./min-impact.js";

/** Email recipients a subscription may have. */
const MAX_EMAILS_PER_SUBSCRIPTION = 10;

/** What every {@link AnomalyAlert} shares. */
interface AnomalyAlertBase {
  /**
   * The smallest anomaly to alert on.
   *
   * @default - {@link ANOMALY_SUBSCRIPTION_DEFAULTS}`.minImpact`, AWS's own: $100 and 40%
   */
  readonly minImpact?: MinImpact;
}

/**
 * An alert sent as each anomaly is detected, to one SNS topic.
 *
 * From the topic, route it on: to Amazon Q Developer in chat applications
 * (Slack, Chime), a Lambda function, or an HTTPS endpoint. An immediate alert
 * also emits an EventBridge event (`source: "aws.ce"`, `detail-type:
 * "Anomaly Detected"`).
 */
export interface ImmediateAnomalyAlert extends AnomalyAlertBase {
  readonly frequency: "IMMEDIATE";
  /**
   * The topic to publish to. A subscription takes one SNS topic; fan out by
   * subscribing more endpoints to it. The builder grants
   * `costalerts.amazonaws.com` what it needs to publish to the topic, and
   * to use its KMS key, unless `topicPolicy` is `false`.
   */
  readonly sns: Resolvable<ITopic>;
}

/**
 * A summary email: `DAILY` lists the previous day's top 10 anomalies by
 * impact, generated at about 00:00 UTC; `WEEKLY` summarises the week.
 */
export interface SummaryAnomalyAlert extends AnomalyAlertBase {
  readonly frequency: "DAILY" | "WEEKLY";
  /**
   * 1 to 10 recipients. Construct each with {@link email}; bare strings are
   * rejected at compile time.
   */
  readonly emails: readonly Email[];
}

/**
 * How, and how often, a subscription alerts.
 *
 * Cost Anomaly Detection sends summaries by email and immediate alerts by SNS.
 * Frequency and channel are one type, so a pairing AWS does not deliver cannot
 * be expressed.
 *
 * @see https://docs.aws.amazon.com/cost-management/latest/userguide/getting-started-ad.html
 */
export type AnomalyAlert = ImmediateAnomalyAlert | SummaryAnomalyAlert;

/** An alert's subscribers in CloudFormation's shape, and the topic it publishes to. */
interface ResolvedAlert {
  readonly subscribers: CfnAnomalySubscription.SubscriberProperty[];
  /** @default - none: a summary alert publishes to no topic */
  readonly topic?: ITopic;
}

/**
 * Resolves an alert's subscribers.
 *
 * @throws If a summary alert has no recipients, or more than
 * {@link MAX_EMAILS_PER_SUBSCRIPTION}.
 */
export function resolveAlert(
  alert: AnomalyAlert,
  context: Record<string, object>,
  describe: string,
): ResolvedAlert {
  if (alert.frequency === "IMMEDIATE") {
    const topic = resolve(alert.sns, context);
    return { subscribers: [{ type: "SNS", address: topic.topicArn }], topic };
  }

  const count = alert.emails.length;
  if (count === 0 || count > MAX_EMAILS_PER_SUBSCRIPTION) {
    throw new Error(
      `${describe}: a ${alert.frequency} summary needs 1 to ` +
        `${String(MAX_EMAILS_PER_SUBSCRIPTION)} email recipients; got ${String(count)}.`,
    );
  }
  return { subscribers: alert.emails.map((address) => ({ type: "EMAIL", address })) };
}
