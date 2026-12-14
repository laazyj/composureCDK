import {
  Effect,
  PolicyStatement,
  type PolicyStatementProps,
  ServicePrincipal,
} from "aws-cdk-lib/aws-iam";
import {
  type CfnSubscription,
  type ITopic,
  type ITopicSubscription,
  type Subscription,
  Topic,
  type TopicPolicy,
  type TopicProps,
} from "aws-cdk-lib/aws-sns";
import { type Construct, type IConstruct } from "constructs";
import {
  COPY_STATE,
  type Lifecycle,
  resolve,
  type Resolvable,
  sanitizeConstructId,
} from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import {
  type AlarmConfigurer,
  AlarmDefinitionBuilder,
  type AlarmsOf,
  type WithCustomAlarms,
} from "@composurecdk/cloudwatch";
import type { TopicAlarmConfig, TopicAlarmKey } from "./topic-alarm-config.js";
import { createTopicAlarms } from "./topic-alarms.js";
import { isCfnTopicPolicy } from "./cfn-topic-policy.js";
import { TOPIC_DEFAULTS } from "./defaults.js";
import { bindSubscription } from "./subscription-defaults.js";

/**
 * Configuration properties for the SNS topic builder.
 *
 * Extends the CDK {@link TopicProps} with additional builder-specific options.
 */
export interface TopicBuilderProps extends Omit<TopicProps, "masterKey"> {
  /**
   * The customer-managed KMS key used for server-side encryption of messages
   * at rest.
   *
   * Accepts a concrete key or a {@link Resolvable} — typically a {@link Ref}
   * to a composed `@composurecdk/kms` key builder, so the key is a component
   * of the system rather than a construct built outside it.
   *
   * SNS has no service-managed encryption option, so a topic is unencrypted at
   * rest until a key is supplied. There is nothing for this to conflict with —
   * it is the only encryption prop on a topic.
   *
   * The inner type is read from CDK's own prop rather than named as `IKey`, so
   * it tracks the `kms.IKey` → `kms.IKeyRef` migration in either direction
   * (ADR-0018) — see the table in `@composurecdk/kms`'s README.
   *
   * @default - none; the topic is unencrypted at rest
   */
  masterKey?: Resolvable<NonNullable<TopicProps["masterKey"]>>;

  /**
   * Configuration for AWS-recommended CloudWatch alarms.
   *
   * Individual alarms can be customized or disabled. Set to `false` to disable
   * the recommended alarms; custom alarms added via `addAlarm()` are still
   * created.
   *
   * No alarm actions are configured by default since notification
   * methods are user-specific. Access alarms from the build result
   * or use an `afterBuild` hook to apply actions.
   *
   * @default - every alarm that applies to the topic
   *
   * @see https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html#SNS
   */
  recommendedAlarms?: TopicAlarmConfig | false;
}

/**
 * The build output of a {@link ITopicBuilder}. Contains the CDK constructs
 * created during {@link Lifecycle.build}, keyed by role.
 */
export interface TopicBuilderResult {
  /** The SNS topic construct created by the builder. */
  topic: Topic;

  /**
   * CloudWatch alarms created for the topic, keyed by alarm name.
   *
   * Includes both AWS-recommended alarms and any custom alarms added
   * via {@link ITopicBuilder.addAlarm}. Access individual alarms
   * by key (e.g., `result.alarms.numberOfNotificationsFailed`). A
   * recommended alarm is `Alarm | undefined`: it may be disabled, or not
   * apply to the topic's subscriptions. Any other key is a compile error;
   * read a custom alarm through {@link WithCustomAlarms}.
   *
   * No alarm actions are configured — apply them via the result or an
   * `afterBuild` hook.
   *
   * @see https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html#SNS
   */
  alarms: AlarmsOf<TopicAlarmKey>;

  /**
   * Subscriptions added to the topic via
   * {@link ITopicBuilder.addSubscription}, keyed by the name supplied to
   * that call.
   *
   * Always present — `{}` when no subscriptions were added.
   */
  subscriptions: Record<string, Subscription>;

  /**
   * The topic's own access policy, which CDK keeps private on `Topic`. Add
   * to it rather than creating another `TopicPolicy` — see the README's
   * "Topic Access Policy" section.
   *
   * A policy CDK creates after the build is not reflected here.
   *
   * @default - absent when the topic had no policy statements at build time
   */
  policy?: TopicPolicy;
}

/**
 * A fluent builder for configuring and creating an AWS SNS topic.
 *
 * Each configuration property from the CDK {@link TopicProps} is exposed
 * as an overloaded method: call with a value to set it (returns the builder
 * for chaining), or call with no arguments to read the current value.
 *
 * The builder implements {@link Lifecycle}, so it can be used directly as a
 * component in a {@link compose | composed system}. When built, it creates
 * an SNS topic with the configured properties and returns a
 * {@link TopicBuilderResult}.
 *
 * The builder also creates AWS-recommended CloudWatch alarms by default.
 * Alarms can be customized or disabled via the `recommendedAlarms` property.
 * Custom alarms can be added via the {@link addAlarm} method.
 *
 * @see https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_sns.Topic.html
 *
 * @example
 * ```ts
 * const alerts = createTopicBuilder()
 *   .topicName("my-alerts")
 *   .displayName("My Alert Topic");
 * ```
 */
export type ITopicBuilder = ITaggedBuilder<TopicBuilderProps, TopicBuilder>;

/**
 * A statement for {@link ITopicBuilder.addToResourcePolicy}: a
 * {@link PolicyStatement}, a {@link Resolvable} of one, or a function of the
 * built topic that returns either — so the statement can name the topic's own
 * ARN.
 */
export type TopicPolicyStatement =
  Resolvable<PolicyStatement> | ((topic: ITopic) => Resolvable<PolicyStatement>);

/** Options for {@link ITopicBuilder.allowServicePublish}. */
export interface AllowServicePublishOptions {
  /**
   * Conditions on the statement — typically `aws:SourceAccount`, to guard
   * against the
   * {@link https://docs.aws.amazon.com/IAM/latest/UserGuide/confused-deputy.html | confused deputy problem}.
   *
   * @default - no conditions
   */
  conditions?: PolicyStatementProps["conditions"];
}

interface SubscriptionEntry {
  key: string;
  subscription: Resolvable<ITopicSubscription>;
}

class TopicBuilder implements Lifecycle<WithCustomAlarms<TopicBuilderResult, string>> {
  props: Partial<TopicBuilderProps> = {};
  readonly #customAlarms: AlarmDefinitionBuilder<ITopic>[] = [];
  readonly #subscriptions: SubscriptionEntry[] = [];
  readonly #policyStatements: TopicPolicyStatement[] = [];

  addAlarm(key: string, configure: AlarmConfigurer<ITopic>): this {
    this.#customAlarms.push(configure(new AlarmDefinitionBuilder<ITopic>(key)));
    return this;
  }

  /**
   * Adds a set of custom alarms in one call: each entry exactly as if by
   * `addAlarm(key, configure)`, in the record's iteration order.
   */
  addAlarms(alarms: Record<string, AlarmConfigurer<ITopic>>): this {
    for (const [key, configure] of Object.entries(alarms)) {
      this.addAlarm(key, configure);
    }
    return this;
  }

  /**
   * Register a subscription to be attached to the topic at build time.
   *
   * Accepts any {@link ITopicSubscription} (e.g. `EmailSubscription`,
   * `LambdaSubscription`, `SqsSubscription`) or a {@link Resolvable} so
   * subscriptions wiring cross-component references (such as a Lambda
   * function built by a sibling component) can be declared at configuration
   * time.
   *
   * The subscription is bound via `ITopicSubscription.bind(topic)`, which
   * performs the IAM/resource-policy wire-up required by the endpoint (for
   * example, `LambdaSubscription.bind` grants the topic permission to
   * invoke the function; `SqsSubscription.bind` adds the matching SQS queue
   * policy). The resulting {@link Subscription} construct is exposed on
   * {@link TopicBuilderResult.subscriptions} under `key`.
   */
  addSubscription(key: string, subscription: Resolvable<ITopicSubscription>): this {
    if (this.#subscriptions.some((s) => s.key === key)) {
      throw new Error(
        `TopicBuilder.addSubscription: duplicate key "${key}". ` +
          `Each subscription must use a unique key.`,
      );
    }
    this.#subscriptions.push({ key, subscription });
    return this;
  }

  /**
   * Allow an AWS service principal (e.g. `"budgets.amazonaws.com"`) to
   * publish to the topic. The statement joins the topic's own access policy
   * at build time — see the README's "Topic Access Policy" section.
   */
  allowServicePublish(service: string, options: AllowServicePublishOptions = {}): this {
    return this.addToResourcePolicy(
      (topic) =>
        new PolicyStatement({
          effect: Effect.ALLOW,
          principals: [new ServicePrincipal(service)],
          actions: ["sns:Publish"],
          resources: [topic.topicArn],
          conditions: options.conditions,
        }),
    );
  }

  /**
   * Adds a statement to the topic's access policy once the topic is built.
   * For an AWS service publishing, {@link allowServicePublish} is shorter.
   *
   * Pass a function of the topic to name its own ARN. A {@link Ref} resolves
   * against the build context; a component that depends on the topic cannot
   * be named that way — see the README's "Topic Access Policy" section.
   */
  addToResourcePolicy(statement: TopicPolicyStatement): this {
    this.#policyStatements.push(statement);
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: TopicBuilder): void {
    target.#customAlarms.push(...this.#customAlarms);
    target.#subscriptions.push(...this.#subscriptions);
    target.#policyStatements.push(...this.#policyStatements);
  }

  build(
    scope: Construct,
    id: string,
    context?: Record<string, object>,
  ): WithCustomAlarms<TopicBuilderResult, string> {
    const { recommendedAlarms: alarmConfig, masterKey, ...topicProps } = this.props;

    const mergedProps: TopicProps = {
      ...TOPIC_DEFAULTS,
      ...topicProps,
      ...(masterKey !== undefined ? { masterKey: resolve(masterKey, context) } : {}),
    };

    const topic = new Topic(scope, id, mergedProps);

    for (const statement of this.#policyStatements) {
      const resolvable = typeof statement === "function" ? statement(topic) : statement;
      topic.addToResourcePolicy(resolve(resolvable, context));
    }

    const subscriptions: Record<string, Subscription> = {};
    for (const entry of this.#subscriptions) {
      const resolvedSub = resolve(entry.subscription, context ?? {});
      const key = sanitizeConstructId(entry.key);
      const subscriptionId = `${id}${key[0].toUpperCase()}${key.slice(1)}Subscription`;
      subscriptions[entry.key] = bindSubscription(scope, subscriptionId, topic, resolvedSub);
    }

    // Subscriptions are bound first so the conditional alarms can see their
    // DLQs and filter policies.
    const bound = Object.values(subscriptions);
    const alarms = createTopicAlarms(scope, id, topic, alarmConfig, this.#customAlarms, {
      hasDeadLetterQueue: bound.some((s) => s.deadLetterQueue !== undefined),
      hasFilterPolicy: bound.some(hasFilterPolicy),
    });

    return { topic, alarms, subscriptions, policy: findTopicPolicy(topic) };
  }
}

/**
 * Whether `subscription` has a filter policy, on message attributes or on the
 * body. `Subscription` keeps both private, but each sets the L1's
 * `filterPolicy` (the body form adds `filterPolicyScope`). A `Subscription`'s
 * default child is always its `CfnSubscription`.
 */
function hasFilterPolicy(subscription: Subscription): boolean {
  return (subscription.node.defaultChild as CfnSubscription).filterPolicy !== undefined;
}

/**
 * The access policy CDK creates for `topic`, which `Topic` keeps private.
 *
 * CDK builds it as the child `"Policy"`; that id feeds the policy's logical
 * id, so CDK cannot rename it without replacing the resource in every
 * deployed stack.
 */
function findTopicPolicy(topic: Topic): TopicPolicy | undefined {
  const child = topic.node.tryFindChild("Policy");
  return child !== undefined && isTopicPolicy(child) ? child : undefined;
}

/** A `TopicPolicy` L2, recognised by its L1's resource type rather than `instanceof` (ADR-0011). */
function isTopicPolicy(node: IConstruct): node is TopicPolicy {
  return isCfnTopicPolicy(node.node.defaultChild);
}

/**
 * Creates a new {@link ITopicBuilder} for configuring an AWS SNS topic.
 *
 * This is the entry point for defining an SNS topic component. The returned
 * builder exposes every {@link TopicBuilderProps} property as a fluent setter/getter
 * and implements {@link Lifecycle} for use with {@link compose}.
 *
 * @returns A fluent builder for an AWS SNS topic.
 *
 * @example
 * ```ts
 * const alerts = createTopicBuilder()
 *   .topicName("my-alerts")
 *   .displayName("My Alert Topic");
 *
 * // Use standalone:
 * const result = alerts.build(stack, "AlertTopic");
 *
 * // Or compose into a system:
 * const system = compose(
 *   { alerts, handler: createFunctionBuilder() },
 *   { alerts: [], handler: [] },
 * );
 * ```
 */
export function createTopicBuilder(): ITopicBuilder {
  return taggedBuilder<TopicBuilderProps, TopicBuilder>(TopicBuilder);
}
