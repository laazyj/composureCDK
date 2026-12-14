import type { QueueProps } from "aws-cdk-lib/aws-sqs";
import type { Resolvable } from "@composurecdk/core";
import type { QueueAlarmConfig } from "./queue-alarm-config.js";

/**
 * A queue name for a FIFO queue. AWS requires the name of a FIFO queue to
 * end in `.fifo`, so the constraint is expressed in the type — a
 * non-conforming literal is a compile error at the call site rather than
 * a synth failure. (Unresolved tokens are not supported as FIFO queue
 * names by the CDK `Queue` construct itself.)
 *
 * @see https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/FIFO-queues.html
 */
export type FifoQueueName = `${string}.fifo`;

/**
 * The {@link QueueProps} keys that only have meaning on a FIFO queue.
 * These are omitted from the standard queue builder's prop surface and
 * guarded at build time, so a queue with FIFO behaviour is always an
 * explicit choice of the FIFO-aware entry points.
 */
export const FIFO_ONLY_PROP_KEYS = [
  "fifo",
  "contentBasedDeduplication",
  "deduplicationScope",
  "fifoThroughputLimit",
] as const satisfies readonly (keyof QueueProps)[];

/** Union of the FIFO-only {@link QueueProps} keys. */
export type FifoOnlyPropKey = (typeof FIFO_ONLY_PROP_KEYS)[number];

/**
 * The props every queue builder in this package layers on top of the CDK
 * {@link QueueProps} — both builder-only additions and CDK props widened
 * to accept a {@link Resolvable}. Defined once so the builders and the
 * shared build core agree on what must be stripped from the merged props
 * (and, for a widened prop, resolved and re-added) before they reach the
 * `Queue` construct.
 */
export interface QueueBuilderExtensionProps {
  /**
   * The customer-managed KMS key used for server-side encryption (SSE-KMS).
   *
   * Accepts a concrete key or a {@link Resolvable} — typically a {@link Ref}
   * to a composed `@composurecdk/kms` key builder, so the key is a component
   * of the system rather than a construct built outside it.
   *
   * Supplying a key implies `QueueEncryption.KMS`: the `SQS_MANAGED` default
   * is mutually exclusive with a customer key, so `build()` drops it rather
   * than making you set both (ADR-0009). Setting `encryption` explicitly
   * still wins.
   *
   * The inner type is read from CDK's own prop rather than named as `IKey`, so
   * it tracks the `kms.IKey` → `kms.IKeyRef` migration in either direction
   * (ADR-0018) — see the table in `@composurecdk/kms`'s README.
   *
   * @default - no customer managed key; the queue uses SSE-SQS
   * (`QueueEncryption.SQS_MANAGED`)
   */
  encryptionMasterKey?: Resolvable<NonNullable<QueueProps["encryptionMasterKey"]>>;

  /**
   * The dead-letter queue that messages are redriven to after
   * `maxReceiveCount` failed receives.
   *
   * Accepts a concrete `DeadLetterQueue` or a {@link Resolvable} — typically
   * a {@link Ref} to a composed dead-letter queue builder, so the DLQ is a
   * component of the system. The inner type is read from CDK's own prop
   * (ADR-0018).
   *
   * @default - no dead-letter queue
   */
  deadLetterQueue?: Resolvable<NonNullable<QueueProps["deadLetterQueue"]>>;

  /**
   * Configuration for AWS-recommended CloudWatch alarms.
   *
   * Which alarms apply depends on the queue's role (primary vs. dead-letter).
   * Individual alarms can be customized or disabled. Set to `false` to disable
   * the recommended alarms; custom alarms added via `addAlarm()` are still
   * created.
   *
   * No alarm actions are configured by default since notification
   * methods are user-specific. Access alarms from the build result
   * or use an `afterBuild` hook to apply actions.
   *
   * @default - every alarm that applies to the queue's role
   *
   * @see https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html#SQS
   */
  recommendedAlarms?: QueueAlarmConfig | false;
}

/**
 * Prop surface of `createQueueBuilder()` / `createQueueBuilder("standard")`:
 * every CDK {@link QueueProps} property except the FIFO-only ones — a
 * queue with FIFO behaviour is an explicit role choice
 * (`createQueueBuilder("fifo")`), not a prop.
 */
export interface QueueBuilderProps
  extends
    Omit<QueueProps, FifoOnlyPropKey | keyof QueueBuilderExtensionProps>,
    QueueBuilderExtensionProps {}

/**
 * Prop surface of `createQueueBuilder("fifo")`. `fifo` itself is not
 * settable — the role is the switch — and `queueName` is typed as
 * {@link FifoQueueName}, so a name missing the AWS-required `.fifo`
 * suffix is a compile error rather than a synth failure.
 */
export interface FifoQueueBuilderProps
  extends
    Omit<QueueProps, "fifo" | "queueName" | keyof QueueBuilderExtensionProps>,
    QueueBuilderExtensionProps {
  /**
   * Physical name of the FIFO queue. Must end in `.fifo` (AWS
   * requirement, enforced by the type and validated at build for
   * untyped callers).
   *
   * @default - a name CloudFormation generates
   */
  queueName?: FifoQueueName;
}

/**
 * Prop surface of `createQueueBuilder("dlq")`: the standard surface (no
 * FIFO-only props — a FIFO dead-letter queue is its own role,
 * `"fifo-dlq"`) minus `deadLetterQueue`, because a dead-letter queue is
 * the terminal destination for failed messages and must not carry its
 * own redrive policy.
 */
export type DlqQueueBuilderProps = Omit<QueueBuilderProps, "deadLetterQueue">;

/**
 * Prop surface of `createQueueBuilder("fifo-dlq")`: the FIFO surface
 * (suffix-typed `queueName`, no settable `fifo`) minus
 * `deadLetterQueue`, for the dead-letter queue of a FIFO source — AWS
 * requires it to itself be FIFO.
 */
export type FifoDlqQueueBuilderProps = Omit<FifoQueueBuilderProps, "deadLetterQueue">;

/**
 * Maps each {@link QueueRole} to its prop surface. `createQueueBuilder`
 * uses this to give every role an exact fluent API — props that don't
 * apply to a role simply don't exist on its builder type.
 */
export interface QueueBuilderPropsByRole {
  standard: QueueBuilderProps;
  fifo: FifoQueueBuilderProps;
  dlq: DlqQueueBuilderProps;
  "fifo-dlq": FifoDlqQueueBuilderProps;
}
