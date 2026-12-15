import { type Duration, RemovalPolicy } from "aws-cdk-lib";
import { S3_SERVER_ACCESS_LOGS_USE_BUCKET_POLICY } from "aws-cdk-lib/cx-api";
import { type PolicyStatement } from "aws-cdk-lib/aws-iam";
import {
  Bucket,
  BucketEncryption,
  type BucketProps,
  type IBucket,
  type LifecycleRule,
  ObjectOwnership,
} from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";
import { COPY_STATE, type Lifecycle, resolve, type Resolvable } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import {
  type AlarmConfigurer,
  AlarmDefinitionBuilder,
  type AlarmsOf,
  type WithCustomAlarms,
} from "@composurecdk/cloudwatch";
import type { BucketAlarmConfig, BucketAlarmKey } from "./alarm-config.js";
import { createBucketAlarms } from "./bucket-alarms.js";
import { DEFAULT_ACCESS_LOG_BUCKET_LIFECYCLE_RULES, BUCKET_DEFAULTS } from "./defaults.js";
import { retainPolicyWithBucket } from "./retain-bucket-policy.js";

/**
 * Configures how server access logs are handled. Pass `false` to disable
 * logging; pass an object to wire a destination, prefix, or customize the
 * auto-created sub-builder.
 *
 * `configure` cannot be combined with `destination` — a user-managed
 * destination is not built by this builder.
 */
export type ServerAccessLogsConfig =
  | false
  | {
      destination?: IBucket;
      prefix?: string;
      /**
       * Customize the auto-created logging sub-builder. Receives the builder
       * from {@link createAccessLogsBucketBuilder}.
       *
       * The callback receives the build context, so anything `IBucketBuilder`
       * accepts as a `Resolvable` can be a `ref` to a sibling component.
       * Declare that component as a dependency.
       */
      configure?: (b: IBucketBuilder) => IBucketBuilder;
    };

/**
 * A statement for {@link IBucketBuilder.addToResourcePolicy}: a
 * {@link PolicyStatement}, a {@link Resolvable} of one, or a function of the
 * built bucket that returns either — so the statement can name the bucket's
 * own ARNs.
 */
export type BucketPolicyStatement =
  Resolvable<PolicyStatement> | ((bucket: IBucket) => Resolvable<PolicyStatement>);

/**
 * Configuration properties for the S3 bucket builder. Extends CDK
 * {@link BucketProps} with builder-specific options.
 */
export interface BucketBuilderProps extends Omit<
  BucketProps,
  "serverAccessLogsBucket" | "serverAccessLogsPrefix" | "encryptionKey"
> {
  /**
   * See {@link ServerAccessLogsConfig}.
   *
   * @default `{ prefix: "logs/" }`
   */
  serverAccessLogs?: ServerAccessLogsConfig;

  /**
   * How long an incomplete multipart upload may run before S3 aborts it and
   * deletes its parts, or `false` to add no such rule.
   *
   * The builder adds this as a lifecycle rule ahead of `lifecycleRules`, so
   * replacing `lifecycleRules` does not remove it. If one of those rules
   * already sets `abortIncompleteMultipartUploadAfter`, the builder adds
   * nothing.
   *
   * @default Duration.days(7)
   * @see https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpu-abort-incomplete-mpu-lifecycle-config.html
   */
  abortIncompleteMultipartUploads?: Duration | false;

  /**
   * The KMS key used for server-side encryption (SSE-KMS).
   *
   * Accepts a concrete key or a {@link Resolvable} — typically a {@link Ref}
   * to a composed `@composurecdk/kms` key builder, so the key is a component
   * of the system rather than a construct built outside it.
   *
   * Supplying a key implies `BucketEncryption.KMS`: the `S3_MANAGED` default is
   * mutually exclusive with a customer key, so `build()` drops it rather than
   * making you set both (ADR-0009). Setting `encryption` explicitly still wins.
   *
   * The inner type is read from CDK's own prop rather than named as `IKey`, so
   * it tracks the `kms.IKey` → `kms.IKeyRef` migration in either direction
   * (ADR-0018) — see the table in `@composurecdk/kms`'s README.
   *
   * @default - no customer managed key; the bucket uses SSE-S3
   * (`BucketEncryption.S3_MANAGED`)
   */
  encryptionKey?: Resolvable<NonNullable<BucketProps["encryptionKey"]>>;

  /**
   * Configuration for AWS-recommended CloudWatch alarms.
   *
   * S3 request metric alarms (5xxErrors, 4xxErrors) require
   * [CloudWatch request metrics](https://docs.aws.amazon.com/AmazonS3/latest/userguide/configure-request-metrics-bucket.html)
   * to be enabled on the bucket. They are created for each entry in
   * {@link BucketProps.metrics}, keyed by its ID (e.g. `serverErrors:EntireBucket`).
   *
   * No alarm actions are configured by default since notification
   * methods are user-specific. Access alarms from the build result
   * or use an `afterBuild` hook to apply actions.
   *
   * @default - 5xx and 4xx error alarms for each entry in {@link BucketProps.metrics}
   *
   * @see https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html#S3
   */
  recommendedAlarms?: BucketAlarmConfig | false;
}

/**
 * The build output of a {@link IBucketBuilder}. Contains the CDK constructs
 * created during {@link Lifecycle.build}, keyed by role.
 */
export interface BucketBuilderResult {
  /** The S3 bucket construct created by the builder. */
  bucket: Bucket;

  /**
   * The S3 bucket created for access logging.
   *
   * @default - absent when access logging is disabled or the user provided their
   * own destination
   */
  accessLogsBucket?: Bucket;

  /**
   * CloudWatch alarms created for the bucket, keyed by alarm name.
   *
   * Includes both AWS-recommended alarms and any custom alarms added
   * via {@link IBucketBuilder.addAlarm}. A recommended alarm is keyed by
   * its request metrics configuration ID (e.g.,
   * `result.alarms["serverErrors:EntireBucket"]`) and is `Alarm | undefined`:
   * it may be disabled, or have no such metrics configuration. Any other key
   * is a compile error; read a custom alarm through {@link WithCustomAlarms}.
   *
   * No alarm actions are configured — apply them via the result or an
   * `afterBuild` hook.
   *
   * @see https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html#S3
   */
  alarms: AlarmsOf<BucketAlarmKey>;
}

/**
 * A fluent builder for configuring and creating an Amazon S3 bucket.
 *
 * Each configuration property from the CDK {@link BucketProps} is exposed
 * as an overloaded method: call with a value to set it (returns the builder
 * for chaining), or call with no arguments to read the current value.
 *
 * The builder implements {@link Lifecycle}, so it can be used directly as a
 * component in a {@link compose | composed system}. When built, it creates
 * an S3 bucket with the configured properties and returns a
 * {@link BucketBuilderResult}.
 *
 * @example
 * ```ts
 * const site = createBucketBuilder()
 *   .bucketName("my-website-bucket")
 *   .versioned(false);
 * ```
 */
export type IBucketBuilder = ITaggedBuilder<BucketBuilderProps, BucketBuilder>;

/**
 * Set by {@link createAccessLogsBucketBuilder}: the bucket is built to receive
 * S3 server access logs through its bucket policy. Module-private, so it is not
 * part of the builder's fluent API.
 */
const LOG_DELIVERY_BY_POLICY = Symbol("logDeliveryByPolicy");

class BucketBuilder implements Lifecycle<WithCustomAlarms<BucketBuilderResult, string>> {
  props: Partial<BucketBuilderProps> = {};
  readonly #customAlarms: AlarmDefinitionBuilder<Bucket>[] = [];
  readonly #policyStatements: BucketPolicyStatement[] = [];
  [LOG_DELIVERY_BY_POLICY] = false;

  addAlarm(key: string, configure: AlarmConfigurer<Bucket>): this {
    this.#customAlarms.push(configure(new AlarmDefinitionBuilder<Bucket>(key)));
    return this;
  }

  /**
   * Adds a set of custom alarms in one call: each entry exactly as if by
   * `addAlarm(key, configure)`, in the record's iteration order.
   */
  addAlarms(alarms: Record<string, AlarmConfigurer<Bucket>>): this {
    for (const [key, configure] of Object.entries(alarms)) {
      this.addAlarm(key, configure);
    }
    return this;
  }

  /**
   * Adds a statement to the bucket's resource policy once the bucket is built.
   *
   * Pass a function of the bucket to name its own ARNs. A {@link Ref} resolves
   * against the build context; a component that depends on the bucket cannot
   * be named that way — see the README's "Resource policy" section.
   */
  addToResourcePolicy(statement: BucketPolicyStatement): this {
    this.#policyStatements.push(statement);
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: BucketBuilder): void {
    target.#customAlarms.push(...this.#customAlarms);
    target.#policyStatements.push(...this.#policyStatements);
    target[LOG_DELIVERY_BY_POLICY] = this[LOG_DELIVERY_BY_POLICY];
  }

  build(
    scope: Construct,
    id: string,
    context?: Record<string, object>,
  ): WithCustomAlarms<BucketBuilderResult, string> {
    // CDK grants log delivery by ACL unless `serverAccessLogsUseBucketPolicy` is
    // set, reading it from the destination bucket's own context (#502). So a log
    // bucket is built inside a scope that sets it, as its `Default` child, which
    // CDK omits from logical IDs.
    let bucketScope = scope;
    let bucketId = id;
    if (this[LOG_DELIVERY_BY_POLICY]) {
      bucketScope = new Construct(scope, id);
      bucketScope.node.setContext(S3_SERVER_ACCESS_LOGS_USE_BUCKET_POLICY, true);
      bucketId = "Default";
    }

    const {
      serverAccessLogs,
      abortIncompleteMultipartUploads,
      recommendedAlarms: alarmConfig,
      encryptionKey,
      ...bucketProps
    } = this.props;
    const {
      serverAccessLogs: defaultServerAccessLogs,
      abortIncompleteMultipartUploads: defaultAbortIncompleteMultipartUploads,
      ...cdkDefaults
    } = BUCKET_DEFAULTS;
    const cfg = serverAccessLogs ?? defaultServerAccessLogs;

    const { accessLogsBucket, accessLogProps } = resolveAccessLogs(
      bucketScope,
      bucketId,
      cfg,
      context,
    );

    const mergedProps = {
      ...cdkDefaults,
      ...accessLogProps,
      ...bucketProps,
      ...encryptionKeyProps(encryptionKey, bucketProps.encryption, context),
      ...autoDeleteProps(bucketProps, BUCKET_DEFAULTS),
    } as BucketProps;

    const bucket = new Bucket(bucketScope, bucketId, {
      ...mergedProps,
      lifecycleRules: withAbortIncompleteMultipartUploads(
        abortIncompleteMultipartUploads ?? defaultAbortIncompleteMultipartUploads,
        mergedProps.lifecycleRules,
      ),
    });
    retainPolicyWithBucket(bucket);

    for (const statement of this.#policyStatements) {
      const resolvable = typeof statement === "function" ? statement(bucket) : statement;
      bucket.addToResourcePolicy(resolve(resolvable, context));
    }

    const alarms = createBucketAlarms(
      bucketScope,
      bucketId,
      bucket,
      alarmConfig,
      bucketProps.metrics ?? [],
      this.#customAlarms,
    );

    return {
      bucket,
      accessLogsBucket,
      alarms,
    };
  }
}

function resolveAccessLogs(
  scope: Construct,
  id: string,
  cfg: ServerAccessLogsConfig | undefined,
  context?: Record<string, object>,
): { accessLogsBucket?: Bucket; accessLogProps: Partial<BucketProps> } {
  if (cfg === false || cfg === undefined) {
    return { accessLogProps: {} };
  }

  if (cfg.destination !== undefined) {
    if (cfg.configure !== undefined) {
      throw new Error(
        "serverAccessLogs: 'configure' cannot be combined with 'destination' — " +
          "the destination bucket is user-managed and not built by this builder.",
      );
    }
    return {
      accessLogProps: {
        serverAccessLogsBucket: cfg.destination,
        ...(cfg.prefix !== undefined ? { serverAccessLogsPrefix: cfg.prefix } : {}),
      },
    };
  }

  let subBuilder = createAccessLogsBucketBuilder();
  if (cfg.configure) {
    subBuilder = cfg.configure(subBuilder);
  }
  // Pass the build context down: `IBucketBuilder` widens `encryptionKey` to a
  // `Resolvable`, so a `configure` callback may hand it a `ref()` to a sibling
  // KMS key. Without the context that ref resolves against an empty record and
  // throws "component not found".
  const accessLogsBucket = subBuilder.build(scope, `${id}AccessLogs`, context).bucket;

  return {
    accessLogsBucket,
    accessLogProps: {
      serverAccessLogsBucket: accessLogsBucket,
      ...(cfg.prefix !== undefined ? { serverAccessLogsPrefix: cfg.prefix } : {}),
    },
  };
}

/**
 * Resolves a {@link Resolvable} encryption key and infers the encryption mode
 * it implies.
 *
 * The `BucketEncryption.S3_MANAGED` default is mutually exclusive with a
 * customer-managed key — CDK rejects the pair — and supplying a key is an
 * unambiguous request for SSE-KMS, so the default yields rather than forcing
 * the user to set both (ADR-0009). An explicit `encryption` still wins, and an
 * incompatible explicit pairing is left for CDK to reject.
 */
function encryptionKeyProps(
  encryptionKey: BucketBuilderProps["encryptionKey"],
  userEncryption: BucketEncryption | undefined,
  context: Record<string, object> | undefined,
): Partial<BucketProps> {
  if (encryptionKey === undefined) return {};

  return {
    encryptionKey: resolve(encryptionKey, context),
    ...(userEncryption === undefined ? { encryption: BucketEncryption.KMS } : {}),
  };
}

/**
 * Puts the abort-incomplete-multipart-uploads rule ahead of the bucket's
 * lifecycle rules, unless it is disabled or one of those rules already aborts
 * incomplete uploads. Deferring to such a rule respects the user's choice, and
 * avoids two rules with the same id when they copied the rule by hand: S3
 * rejects a lifecycle configuration whose rule ids are not unique.
 */
function withAbortIncompleteMultipartUploads(
  after: Duration | false | undefined,
  rules: LifecycleRule[] = [],
): LifecycleRule[] {
  if (after === undefined || after === false) return rules;
  if (rules.some((rule) => rule.abortIncompleteMultipartUploadAfter !== undefined)) return rules;

  const days = after.toDays();
  return [
    {
      id: `AbortIncompleteMultipartUploadAfter${String(days)}Day${days === 1 ? "" : "s"}`,
      abortIncompleteMultipartUploadAfter: after,
    },
    ...rules,
  ];
}

/**
 * Returns `{ autoDeleteObjects: true }` when the effective removal policy is
 * `DESTROY` and the user has not explicitly set `autoDeleteObjects`.
 *
 * CDK requires `autoDeleteObjects` to be paired with `removalPolicy: DESTROY`,
 * but forgetting it causes a non-empty-bucket error on stack deletion. This
 * helper bridges that gap so that switching to `DESTROY` Just Works.
 */
function autoDeleteProps(
  userProps: Partial<BucketProps>,
  defaults: Partial<BucketBuilderProps>,
): Partial<BucketProps> {
  const effectivePolicy = userProps.removalPolicy ?? defaults.removalPolicy;
  if (effectivePolicy === RemovalPolicy.DESTROY && userProps.autoDeleteObjects === undefined) {
    return { autoDeleteObjects: true };
  }
  return {};
}

/**
 * Creates a new {@link IBucketBuilder} for configuring an Amazon S3 bucket.
 *
 * This is the entry point for defining an S3 bucket component. The returned
 * builder exposes every {@link BucketProps} property as a fluent setter/getter
 * and implements {@link Lifecycle} for use with {@link compose}.
 *
 * @returns A fluent builder for an Amazon S3 bucket.
 *
 * @example
 * ```ts
 * const site = createBucketBuilder()
 *   .bucketName("my-site")
 *   .versioned(false);
 *
 * // Use standalone:
 * const result = site.build(stack, "SiteBucket");
 *
 * // Or compose into a system:
 * const system = compose(
 *   { site, cdn: createDistributionBuilder() },
 *   { site: [], cdn: ["site"] },
 * );
 * ```
 */
export function createBucketBuilder(): IBucketBuilder {
  return taggedBuilder<BucketBuilderProps, BucketBuilder>(BucketBuilder);
}

/**
 * Creates a bucket builder pre-set to receive access logs: ACLs disabled
 * (`BUCKET_OWNER_ENFORCED`), no server access logs of its own, unversioned,
 * retained, and expiring logs under {@link DEFAULT_ACCESS_LOG_BUCKET_LIFECYCLE_RULES}.
 * Each setting can be overridden.
 *
 * Its bucket receives S3 server access logs through its bucket policy whatever
 * the app sets for `@aws-cdk/aws-s3:serverAccessLogsUseBucketPolicy`, so it can
 * be another bucket's `serverAccessLogs({ destination })`. To that end it is
 * built as the `Default` child of a construct with the given id, which keeps
 * the logical ID a plain bucket at that id would have.
 *
 * {@link createBucketBuilder} builds its own server-access-logs bucket from this.
 */
export function createAccessLogsBucketBuilder(): IBucketBuilder {
  const builder = createBucketBuilder();
  (builder as unknown as BucketBuilder)[LOG_DELIVERY_BY_POLICY] = true;
  return builder
    .serverAccessLogs(false)
    .objectOwnership(ObjectOwnership.BUCKET_OWNER_ENFORCED)
    .versioned(false)
    .removalPolicy(RemovalPolicy.RETAIN)
    .lifecycleRules(DEFAULT_ACCESS_LOG_BUCKET_LIFECYCLE_RULES);
}
