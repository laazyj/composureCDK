import { Lazy, Names, Stack } from "aws-cdk-lib";
import { Trail, type TrailProps } from "aws-cdk-lib/aws-cloudtrail";
import type { Role } from "aws-cdk-lib/aws-iam";
import type { LogGroup } from "aws-cdk-lib/aws-logs";
import { Bucket, type IBucket } from "aws-cdk-lib/aws-s3";
import type { Construct } from "constructs";
import { type Lifecycle, resolve, type Resolvable } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import { createLogGroupBuilder, type ILogGroupBuilder } from "@composurecdk/logs";
import { createBucketBuilder, type IBucketBuilder } from "@composurecdk/s3";
import {
  TRAIL_NAME_MAX_LENGTH,
  validateOrganizationId,
  validateS3KeyPrefix,
  validateTrailName,
} from "./constraints.js";
import { DEFAULT_TRAIL_BUCKET_LIFECYCLE_RULES, TRAIL_DEFAULTS } from "./defaults.js";
import { grantKeyUse, grantLogDelivery } from "./trail-access.js";

/**
 * The S3 bucket the trail delivers log files to. The builder creates one unless
 * `bucket` is given, and `configure` cannot be combined with `bucket`: a bucket
 * of your own is not built by this builder.
 */
export interface TrailLogBucketConfig {
  /**
   * Deliver to this bucket instead of creating one. The builder adds the
   * statements CloudTrail needs to its policy; for an imported bucket it
   * cannot, and warns instead.
   *
   * @default - a bucket the builder creates
   */
  bucket?: Resolvable<NonNullable<TrailProps["bucket"]>>;

  /**
   * Customize the created bucket. Receives `@composurecdk/s3`'s
   * `createBucketBuilder()` with {@link DEFAULT_TRAIL_BUCKET_LIFECYCLE_RULES}.
   * Anything it accepts as a `Resolvable` can be a `ref` to a sibling
   * component; declare that component as a dependency.
   *
   * @default - `@composurecdk/s3`'s defaults, with log files expiring after two
   * years
   */
  configure?: (b: IBucketBuilder) => IBucketBuilder;
}

/**
 * Delivery to CloudWatch Logs as well as S3. `true` creates a log group;
 * `configure` customizes it, and cannot be combined with `logGroup`.
 */
export type TrailCloudWatchLogsConfig =
  | boolean
  | {
      /**
       * Deliver to this log group instead of creating one. It must be in the
       * trail's account and Region.
       *
       * @default - a log group the builder creates
       */
      logGroup?: Resolvable<NonNullable<TrailProps["cloudWatchLogGroup"]>>;

      /**
       * Customize the created log group. Anything the builder accepts as a
       * `Resolvable` can be a `ref` to a sibling component; declare that
       * component as a dependency.
       *
       * @default - `@composurecdk/logs`' defaults
       */
      configure?: (b: ILogGroupBuilder) => ILogGroupBuilder;
    };

/**
 * Configuration properties for the trail builder: the CDK {@link TrailProps},
 * with the bucket, log group and organization props replaced by ones that
 * cannot be set inconsistently.
 *
 * `snsTopic` is left out: CDK lets any trail publish to the topic, where AWS
 * recommends naming the one that may.
 */
export interface TrailBuilderProps extends Omit<
  TrailProps,
  | "bucket"
  | "cloudWatchLogGroup"
  | "cloudWatchLogsRetention"
  | "encryptionKey"
  | "isOrganizationTrail"
  | "kmsKey"
  | "orgId"
  | "sendToCloudWatchLogs"
  | "snsTopic"
> {
  /**
   * The trail's name. The bucket and key policies name the trail by it, so it
   * must be known before the trail exists. Changing it replaces the trail.
   *
   * @default - a unique name derived from the stack's name and construct path
   */
  trailName?: string;

  /**
   * The ID of the AWS Organizations organization (`o-…`) to log every account
   * of. Setting it makes the trail an organization trail, which must be
   * deployed in the organization's management account.
   *
   * CDK's `isOrganizationTrail` and `orgId` in one, because CDK only warns when
   * the ID is missing, and the trail then fails to deploy.
   *
   * @default - the trail logs its own account only
   *
   * @see https://docs.aws.amazon.com/awscloudtrail/latest/userguide/creating-trail-organization.html
   */
  organizationId?: Resolvable<string>;

  /**
   * See {@link TrailLogBucketConfig}.
   *
   * @default - a bucket the builder creates
   */
  logBucket?: TrailLogBucketConfig;

  /**
   * See {@link TrailCloudWatchLogsConfig}. CloudTrail and CloudWatch Logs both
   * charge for this delivery.
   *
   * @default false
   */
  cloudWatchLogs?: TrailCloudWatchLogsConfig;

  /**
   * The customer-managed KMS key that encrypts log and digest files. The
   * builder adds the statements CloudTrail needs to its key policy; for an
   * imported key it cannot, and warns instead.
   *
   * It does not encrypt the log bucket's other objects, or the CloudWatch log
   * group: set those with each `configure`.
   *
   * @default - no customer managed key; log files are encrypted by the bucket's
   * default encryption
   *
   * @see https://docs.aws.amazon.com/awscloudtrail/latest/userguide/encrypting-cloudtrail-log-files-with-aws-kms.html
   */
  encryptionKey?: Resolvable<NonNullable<TrailProps["encryptionKey"]>>;
}

/** The build output of an {@link ITrailBuilder}. */
export interface TrailBuilderResult {
  /** The CloudTrail trail construct created by the builder. */
  trail: Trail;

  /**
   * The S3 bucket created for log files.
   *
   * @default - absent when `logBucket` names a bucket of your own
   */
  bucket?: Bucket;

  /**
   * The S3 bucket created for the log bucket's own server access logs.
   *
   * @default - absent when the builder creates no log bucket, or its access
   * logging is off or has a destination of your own
   */
  accessLogsBucket?: Bucket;

  /**
   * The CloudWatch log group created for the trail.
   *
   * @default - absent unless `cloudWatchLogs` creates one
   */
  logGroup?: LogGroup;

  /**
   * The role CloudTrail assumes to write to the CloudWatch log group.
   *
   * @default - absent unless `cloudWatchLogs` is on
   */
  logsRole?: Role;
}

/**
 * A fluent builder for configuring and creating an AWS CloudTrail trail.
 *
 * Each property of {@link TrailBuilderProps} is an overloaded method: call it
 * with a value to set it (returns the builder for chaining), or with no
 * arguments to read the current value.
 *
 * The builder implements {@link Lifecycle}, so it can be used directly as a
 * component in a {@link compose | composed system}.
 *
 * @see {@link createTrailBuilder}
 */
export type ITrailBuilder = ITaggedBuilder<TrailBuilderProps, TrailBuilder>;

class TrailBuilder implements Lifecycle<TrailBuilderResult> {
  props: Partial<TrailBuilderProps> = {};

  build(scope: Construct, id: string, context: Record<string, object> = {}): TrailBuilderResult {
    const {
      // Lazy, because the policies need the name and CDK derives it from the trail.
      // No separator: CDK can leave two together, which CloudTrail rejects.
      trailName = Lazy.string({
        produce: () => Names.uniqueResourceName(trail, { maxLength: TRAIL_NAME_MAX_LENGTH }),
      }),
      organizationId: organizationIdProp,
      logBucket,
      cloudWatchLogs,
      encryptionKey: encryptionKeyProp,
      ...trailProps
    } = this.props;
    const { s3KeyPrefix } = trailProps;
    const organizationId =
      organizationIdProp === undefined ? undefined : resolve(organizationIdProp, context);
    const encryptionKey =
      encryptionKeyProp === undefined ? undefined : resolve(encryptionKeyProp, context);

    validateTrailName(trailName);
    if (organizationId !== undefined) validateOrganizationId(organizationId);
    if (s3KeyPrefix !== undefined) validateS3KeyPrefix(s3KeyPrefix);

    const { destination, ...createdBuckets } = resolveLogBucket(scope, id, logBucket, context);
    const { logGroup, ...cloudWatchProps } = resolveCloudWatchLogs(
      scope,
      id,
      cloudWatchLogs,
      context,
    );

    const trail: Trail = new Trail(scope, id, {
      ...TRAIL_DEFAULTS,
      ...trailProps,
      ...cloudWatchProps,
      trailName,
      encryptionKey,
      isOrganizationTrail: organizationId !== undefined,
      // Only stops CDK warning that its own bucket statement needs the ID.
      // Spread, because `orgId` is not in TrailProps at this package's floor.
      ...(organizationId !== undefined && { orgId: organizationId }),
      // CDK adds its own statements to the bucket's policy: two let any trail
      // in any account write, and the organization's ignores `s3KeyPrefix`. It
      // cannot add to an imported bucket's, so it gets the bucket by name and
      // `grantLogDelivery` writes the policy.
      bucket: Bucket.fromBucketName(scope, `${id}BucketReference`, destination.bucketName),
    });

    const identity = {
      // Built from the name: the trail's own ARN attribute would make the
      // policies depend on the trail that depends on them.
      trailArn: Stack.of(scope).formatArn({
        service: "cloudtrail",
        resource: "trail",
        resourceName: trailName,
      }),
      organizationId,
      s3KeyPrefix,
    };
    grantLogDelivery(trail, destination, identity);
    if (encryptionKey) grantKeyUse(trail, encryptionKey, identity);
    // CloudTrail checks the bucket's policy when the trail is created.
    if (destination.policy) trail.node.addDependency(destination.policy);

    return {
      trail,
      ...createdBuckets,
      logGroup,
      // CDK keeps the role private. Its ID feeds the role's logical ID, so CDK
      // cannot rename it without replacing deployed roles.
      logsRole: cloudWatchProps.sendToCloudWatchLogs
        ? // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- the Trail creates it as a Role
          (trail.node.findChild("LogsRole") as Role)
        : undefined,
    };
  }
}

function resolveLogBucket(
  scope: Construct,
  id: string,
  config: TrailLogBucketConfig = {},
  context: Record<string, object>,
): { destination: IBucket; bucket?: Bucket; accessLogsBucket?: Bucket } {
  if (config.bucket !== undefined) {
    if (config.configure !== undefined) {
      throw new Error(
        "logBucket: 'configure' cannot be combined with 'bucket' — " +
          "the bucket is user-managed and not built by this builder.",
      );
    }
    return { destination: resolve(config.bucket, context) };
  }

  const base = createBucketBuilder().lifecycleRules(DEFAULT_TRAIL_BUCKET_LIFECYCLE_RULES);
  const { bucket, accessLogsBucket } = (config.configure?.(base) ?? base).build(
    scope,
    `${id}Bucket`,
    context,
  );
  return { destination: bucket, bucket, accessLogsBucket };
}

function resolveCloudWatchLogs(
  scope: Construct,
  id: string,
  config: TrailCloudWatchLogsConfig = false,
  context: Record<string, object>,
): Pick<TrailProps, "sendToCloudWatchLogs" | "cloudWatchLogGroup"> & { logGroup?: LogGroup } {
  if (config === false) return {};
  const { logGroup: existing, configure } = config === true ? {} : config;

  if (existing !== undefined) {
    if (configure !== undefined) {
      throw new Error(
        "cloudWatchLogs: 'configure' cannot be combined with 'logGroup' — " +
          "the log group is user-managed and not built by this builder.",
      );
    }
    return { sendToCloudWatchLogs: true, cloudWatchLogGroup: resolve(existing, context) };
  }

  const base = createLogGroupBuilder();
  const { logGroup } = (configure?.(base) ?? base).build(scope, `${id}LogGroup`, context);
  return { sendToCloudWatchLogs: true, cloudWatchLogGroup: logGroup, logGroup };
}

/**
 * Creates a new {@link ITrailBuilder} for configuring an AWS CloudTrail trail.
 *
 * By default the trail logs the account's management events in every Region to a
 * bucket it creates, with log file validation on. The builder writes the bucket
 * and key policies CloudTrail needs, scoped to this trail.
 *
 * @returns A fluent builder for an AWS CloudTrail trail.
 *
 * @example
 * ```ts
 * createTrailBuilder()
 *   .trailName("organization")
 *   .organizationId("o-exampleorgid")
 *   .cloudWatchLogs(true)
 *   .build(stack, "OrganizationTrail");
 * ```
 */
export function createTrailBuilder(): ITrailBuilder {
  return taggedBuilder<TrailBuilderProps, TrailBuilder>(TrailBuilder);
}
