import { Annotations, Stack } from "aws-cdk-lib";
import { Effect, PolicyStatement, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { type ITopic, TopicPolicy } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";

/** The service principal Cost Anomaly Detection publishes alerts as. */
const COST_ALERTS_PRINCIPAL = "costalerts.amazonaws.com";

/**
 * Warning emitted when an alert topic was not created in this app, so its
 * access policy cannot be added to and the builder creates a standalone
 * `TopicPolicy` that replaces it. Acknowledge it with
 * `Annotations.of(scope).acknowledgeWarning(IMPORTED_TOPIC_POLICY_WARNING_ID)`
 * once you have checked the topic's existing policy can be replaced, or set
 * `topicPolicy(false)` and grant the access where the topic is owned.
 */
export const IMPORTED_TOPIC_POLICY_WARNING_ID = "@composurecdk/costexplorer:imported-topic-policy";

/**
 * Warning emitted when an alert topic is encrypted with a KMS key whose
 * policy cannot be changed from this app (an imported key). Without the
 * grant, alerts are not delivered. Acknowledge it with
 * `Annotations.of(scope).acknowledgeWarning(TOPIC_KEY_NOT_GRANTED_WARNING_ID)`
 * once the key policy allows `costalerts.amazonaws.com` to use the key.
 */
export const TOPIC_KEY_NOT_GRANTED_WARNING_ID = "@composurecdk/costexplorer:topic-key-not-granted";

/**
 * Lets Cost Anomaly Detection publish to each topic, and use the KMS key that
 * encrypts it.
 *
 * The publish statement goes in the topic's own access policy, next to any
 * statement already there, and is conditioned on `aws:SourceAccount` as AWS
 * documents, against the confused deputy problem. A topic has one access
 * policy, and every `AWS::SNS::TopicPolicy` replaces it, so only an imported
 * topic, whose policy CDK cannot add to, gets a `TopicPolicy` of its own.
 *
 * A topic encrypted with a KMS key also needs `kms:GenerateDataKey*` and
 * `kms:Decrypt` for `costalerts.amazonaws.com` in the key policy.
 *
 * Copied from `@composurecdk/budgets`' `createBudgetsTopicPolicies`, with
 * Cost Anomaly Detection's principal, the documented condition and the key
 * grant added.
 *
 * @returns the `TopicPolicy` constructs created for imported topics, keyed by
 * each topic's construct path.
 *
 * @see https://docs.aws.amazon.com/cost-management/latest/userguide/ad-SNS.html
 */
export function grantCostAlertsTopicAccess(
  scope: Construct,
  id: string,
  topics: readonly ITopic[],
): Record<string, TopicPolicy> {
  const policies: Record<string, TopicPolicy> = {};
  const granted = new Set<string>();

  for (const topic of topics) {
    const key = topic.node.path;
    if (granted.has(key)) continue;
    granted.add(key);

    const statement = new PolicyStatement({
      sid: "AllowCostAnomalyDetectionPublish",
      effect: Effect.ALLOW,
      principals: [new ServicePrincipal(COST_ALERTS_PRINCIPAL)],
      actions: ["SNS:Publish"],
      resources: [topic.topicArn],
      conditions: { StringEquals: { "aws:SourceAccount": Stack.of(scope).account } },
    });
    if (!topic.addToResourcePolicy(statement).statementAdded) {
      const policy = new TopicPolicy(scope, `${id}TopicPolicy${topic.node.addr}`, {
        topics: [topic],
      });
      policy.document.addStatements(statement);
      Annotations.of(policy).addWarningV2(
        IMPORTED_TOPIC_POLICY_WARNING_ID,
        `SNS topic ${key} was not created in this app, so its access policy cannot be added to. ` +
          `This TopicPolicy grants ${COST_ALERTS_PRINCIPAL} SNS:Publish and replaces the topic's ` +
          `existing policy. Set topicPolicy(false) to manage the topic's policy yourself.`,
      );
      policies[key] = policy;
    }

    grantTopicKey(scope, topic);
  }

  return policies;
}

function grantTopicKey(scope: Construct, topic: ITopic): void {
  const key = topic.masterKey;
  if (!key) return;

  const statement = new PolicyStatement({
    sid: "AllowCostAnomalyDetectionUseOfKey",
    effect: Effect.ALLOW,
    principals: [new ServicePrincipal(COST_ALERTS_PRINCIPAL)],
    actions: ["kms:GenerateDataKey*", "kms:Decrypt"],
    resources: ["*"],
  });
  if (!key.addToResourcePolicy(statement, true).statementAdded) {
    Annotations.of(scope).addWarningV2(
      TOPIC_KEY_NOT_GRANTED_WARNING_ID,
      `SNS topic ${topic.node.path} is encrypted with a KMS key that was not created in this app, ` +
        `so its key policy cannot be changed here. Allow ${COST_ALERTS_PRINCIPAL} ` +
        `kms:GenerateDataKey* and kms:Decrypt in that key's policy, or anomaly alerts will not ` +
        `be delivered.`,
    );
  }
}
