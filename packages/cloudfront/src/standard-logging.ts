import { createHash } from "node:crypto";
import { Annotations, Aws, type CfnResource, Lazy, Names, Stack, Token } from "aws-cdk-lib";
import { type IDistribution } from "aws-cdk-lib/aws-cloudfront";
import { Effect, PolicyStatement, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import {
  CfnDelivery,
  CfnDeliveryDestination,
  CfnDeliverySource,
  type ILogGroup,
} from "aws-cdk-lib/aws-logs";
import { type Bucket, type IBucket } from "aws-cdk-lib/aws-s3";
import { Construct, type IConstruct, type IDependable } from "constructs";
import { COPY_STATE, type Lifecycle, resolve, type Resolvable } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import { createAccessLogsBucketBuilder, type IBucketBuilder } from "@composurecdk/s3";
import { STANDARD_LOGGING_S3_OUTPUT_FORMAT } from "./defaults.js";

/**
 * The output formats CloudFront standard logging (v2) documents. Listed for
 * editor completion only: `outputFormat` takes any string, as CloudFormation
 * does, so a format AWS adds later works without a release of this package.
 */
export type StandardLoggingOutputFormat = "json" | "plain" | "w3c" | "raw" | "parquet";

/**
 * Deliver to an S3 bucket — auto-created and ACL-free unless `bucket` is
 * given. The bucket may be in any region.
 */
export interface StandardLoggingS3Destination {
  s3: {
    /**
     * Deliver to this bucket instead of auto-creating one. Its name must
     * match `[\w-]` (no dots). A bucket defined in this CDK app gets the
     * delivery statement added to its bucket policy; for an imported bucket
     * you own that policy. Cannot be combined with {@link configure}.
     */
    bucket?: Resolvable<IBucket>;

    /**
     * Key prefix for the log objects. It **replaces** CloudFront's default
     * `AWSLogs/<account-id>/CloudFront/` path rather than preceding it.
     */
    prefix?: string;

    /**
     * Customize the auto-created bucket's sub-builder. Receives
     * `@composurecdk/s3`'s `createAccessLogsBucketBuilder()`, whose bucket is
     * ACL-free. Cannot be combined with {@link bucket}.
     */
    configure?: (b: IBucketBuilder) => IBucketBuilder;
  };
}

/**
 * Deliver to a CloudWatch Logs log group, which should be in `us-east-1`. A
 * log group defined in this CDK app gets a resource policy statement for
 * `delivery.logs.amazonaws.com`.
 */
export interface StandardLoggingLogGroupDestination {
  logGroup: Resolvable<ILogGroup>;
}

/**
 * Deliver to a delivery destination you manage — the escape hatch for
 * Firehose, cross-account delivery, or anything the other options don't
 * cover. You own the destination's permissions, its output format, and its
 * region (a Firehose stream must be in `us-east-1`).
 */
export interface StandardLoggingDeliveryDestinationArn {
  deliveryDestinationArn: Resolvable<string>;
}

/** Where CloudFront standard logging (v2) delivers to. */
export type StandardLoggingDestination =
  | StandardLoggingS3Destination
  | StandardLoggingLogGroupDestination
  | StandardLoggingDeliveryDestinationArn;

/**
 * Configuration for {@link createCloudFrontLogDeliveryBuilder}: CloudFront
 * standard logging (v2), with access logs delivered through CloudWatch Logs
 * vended-log delivery. Unlike the legacy option, an S3 destination is granted
 * through its bucket policy, so the bucket keeps ACLs disabled.
 *
 * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/standard-logging.html
 */
export interface CloudFrontLogDeliveryBuilderProps {
  /** @default `{ s3: {} }` — an auto-created, ACL-free bucket. */
  destination?: StandardLoggingDestination;

  /**
   * Log file format. Can't be changed in place: a new value replaces the
   * delivery destination. Not allowed with `deliveryDestinationArn`, whose
   * format is set where the destination is defined.
   * @default "w3c" for S3, the service default for a log group
   */
  // `string & {}` keeps editor completion for the known formats while
  // accepting any string.
  outputFormat?: StandardLoggingOutputFormat | (string & {});

  /**
   * S3 only, and rejected for a log group: use Hive-compatible paths.
   *
   * The delivery's other settings — `RecordFields`, `FieldDelimiter`,
   * `S3SuffixPath` — don't affect what the builder creates, so they are not
   * options here: set them on the `CfnDelivery` in the build result,
   * typed by the aws-cdk-lib you have installed.
   *
   * @default false
   *
   * @deprecated Set it on the `CfnDelivery` in the build result, like the
   *   delivery's other settings:
   *   `delivery.addPropertyOverride("S3EnableHiveCompatiblePath", true)`.
   *   It no longer changes anything the builder creates: the bucket policy
   *   grants the whole bucket, whatever the log path.
   */
  s3EnableHiveCompatiblePath?: boolean;
}

/**
 * Standard logging (v2) as configured on a distribution, through
 * `accessLogs({ v2: {...} })`. The delivery is built by a
 * {@link ICloudFrontLogDeliveryBuilder}, so it is configured through that
 * builder: there is one set of options, whether the delivery is built next to
 * the distribution or on its own.
 *
 * The delivery source must be created in `us-east-1`, so built next to the
 * distribution it needs the distribution's stack there. For a stack in
 * another region, see {@link external}.
 */
export interface StandardLoggingConfig {
  /**
   * Configure the delivery builder. It is pre-seeded with the distribution.
   *
   * The callback runs before the build, and anything the builder accepts as
   * a `Resolvable` — a destination bucket or log group, say — can be a `ref`
   * to a sibling component. Declare that component as a dependency.
   *
   * @default - delivers to an auto-created, ACL-free bucket
   */
  configure?: (b: ICloudFrontLogDeliveryBuilder) => ICloudFrontLogDeliveryBuilder;

  /**
   * The delivery is built elsewhere: in a `us-east-1` stack, by
   * {@link createCloudFrontLogDeliveryBuilder} given the distribution by `ref`.
   * The distribution builder builds none. Legacy logging stays off, and
   * `includeCookies` is still rendered on the distribution. Cannot be combined
   * with {@link configure}.
   *
   * @default false
   */
  external?: boolean;

  /**
   * Include cookies in the logs. A distribution-wide setting, so the
   * distribution builder renders it on the distribution, not the delivery.
   *
   * @default false
   */
  includeCookies?: boolean;
}

/** The CloudWatch Logs resources that deliver a distribution's standard logs (v2). */
export interface StandardLogDelivery {
  source: CfnDeliverySource;
  /**
   * The delivery destination the builder created.
   *
   * @default - absent when the destination was given by `deliveryDestinationArn`
   */
  destination?: CfnDeliveryDestination;
  delivery: CfnDelivery;
}

/** The build output of an {@link ICloudFrontLogDeliveryBuilder}. */
export interface CloudFrontLogDeliveryBuilderResult extends StandardLogDelivery {
  /**
   * The bucket the builder created.
   *
   * @default - absent unless the destination is an auto-created bucket
   */
  bucket?: Bucket;
}

/**
 * A fluent builder for a CloudFront distribution's standard logging (v2)
 * delivery: the delivery source, destination and delivery, and an ACL-free
 * S3 bucket when the destination is auto-created.
 *
 * @see {@link createCloudFrontLogDeliveryBuilder}
 */
export type ICloudFrontLogDeliveryBuilder = ITaggedBuilder<
  CloudFrontLogDeliveryBuilderProps,
  CloudFrontLogDeliveryBuilder
>;

/** The one region CloudWatch Logs accepts a CloudFront delivery source in. */
export const DELIVERY_REGION = "us-east-1";
/** The longest name CloudWatch Logs accepts for a delivery source or destination. */
const NAME_MAX_LENGTH = 60;
const LOG_DELIVERY_PRINCIPAL = "delivery.logs.amazonaws.com";
const REGION_WARNING_ID = "@composurecdk/cloudfront:log-delivery-region";

class CloudFrontLogDeliveryBuilder implements Lifecycle<CloudFrontLogDeliveryBuilderResult> {
  props: Partial<CloudFrontLogDeliveryBuilderProps> = {};
  #distribution?: Resolvable<IDistribution>;

  /**
   * Sets the distribution whose access logs are delivered. It is only
   * referenced, so it may live in another stack.
   */
  distribution(distribution: Resolvable<IDistribution>): this {
    this.#distribution = distribution;
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: CloudFrontLogDeliveryBuilder): void {
    target.#distribution = this.#distribution;
  }

  /**
   * Creates a construct `id` in `scope` holding the delivery source,
   * destination and delivery, and the bucket when one is auto-created.
   * `scope` must be in `us-east-1`.
   */
  build(
    scope: IConstruct,
    id: string,
    context: Record<string, object> = {},
  ): CloudFrontLogDeliveryBuilderResult {
    if (!this.#distribution) {
      throw new Error(
        `CloudFrontLogDeliveryBuilder "${id}" requires a distribution. ` +
          `Call .distribution() with a distribution or a Ref to one.`,
      );
    }
    const distribution = resolve(this.#distribution, context);
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- honoured until the deprecated option is removed
    const { destination = { s3: {} }, outputFormat, s3EnableHiveCompatiblePath } = this.props;
    validate(this.props, destination);
    errorIfStackNotUsEast1(scope);

    const container = new Construct(scope, id);
    // Derived from the construct path, so it stays stable across deploys: a
    // distribution can have only one delivery source, so replacing the source
    // (create-before-delete) would always fail.
    const source = new CfnDeliverySource(container, "Source", {
      name: Names.uniqueResourceName(container, { maxLength: NAME_MAX_LENGTH }),
      logType: "ACCESS_LOGS",
      // The partition is the pseudo-parameter, not the stack's: a literal
      // partition would make the template depend on the
      // `@aws-cdk/core:enablePartitionLiterals` feature flag.
      resourceArn: Stack.of(distribution).formatArn({
        partition: Aws.PARTITION,
        service: "cloudfront",
        region: "",
        resource: "distribution",
        resourceName: distribution.distributionId,
      }),
    });
    const sourceConditions: SourceConditions = {
      StringEquals: { "aws:SourceAccount": Aws.ACCOUNT_ID },
      ArnLike: {
        "aws:SourceArn": `arn:${Aws.PARTITION}:logs:${DELIVERY_REGION}:${Aws.ACCOUNT_ID}:delivery-source:${source.name}`,
      },
    };

    let bucket: Bucket | undefined;
    let deliveryDestination: CfnDeliveryDestination | undefined;
    let destinationArn: string;
    const dependencies: IDependable[] = [];

    if ("deliveryDestinationArn" in destination) {
      destinationArn = resolve(destination.deliveryDestinationArn, context);
    } else {
      const target =
        "logGroup" in destination
          ? logGroupTarget(container, resolve(destination.logGroup, context), sourceConditions)
          : s3Target(container, destination.s3, sourceConditions, context);
      bucket = target.bucket;
      dependencies.push(...target.dependencies);

      const format =
        outputFormat ?? ("s3" in destination ? STANDARD_LOGGING_S3_OUTPUT_FORMAT : undefined);
      deliveryDestination = new CfnDeliveryDestination(container, "Destination", {
        name: destinationName(container, target.resourceArn, format),
        destinationResourceArn: target.resourceArn,
      });
      // Properties newer than this package's aws-cdk-lib floor are written as
      // overrides, which render the same on every aws-cdk-lib version.
      overrideIfSet(deliveryDestination, "OutputFormat", format);
      destinationArn = deliveryDestination.attrArn;
    }

    const delivery = new CfnDelivery(container, "Delivery", {
      deliverySourceName: source.name,
      deliveryDestinationArn: destinationArn,
    });
    delivery.node.addDependency(source, ...dependencies);
    overrideIfSet(delivery, "S3EnableHiveCompatiblePath", s3EnableHiveCompatiblePath);

    return { source, destination: deliveryDestination, delivery, bucket };
  }
}

/**
 * Creates a new {@link ICloudFrontLogDeliveryBuilder}, which delivers a
 * CloudFront distribution's access logs through standard logging (v2).
 *
 * {@link createDistributionBuilder} uses it for `accessLogs({ v2: {...} })`.
 * Build it yourself in a `us-east-1` stack when the distribution's stack is
 * elsewhere; see {@link StandardLoggingConfig.external}.
 */
export function createCloudFrontLogDeliveryBuilder(): ICloudFrontLogDeliveryBuilder {
  return taggedBuilder<CloudFrontLogDeliveryBuilderProps, CloudFrontLogDeliveryBuilder>(
    CloudFrontLogDeliveryBuilder,
  );
}

/** What a delivery destination points at, and what the delivery must depend on. */
interface DeliveryTarget {
  resourceArn: string;
  /**
   * The destination's constructs, not just their policies. The delivery then
   * waits for the grant on create, and on delete it goes first: before an
   * `autoDeleteObjects` custom resource empties the bucket, which would
   * otherwise race the delivery still writing to it.
   */
  dependencies: IDependable[];
  /** Set when the builder created the bucket. */
  bucket?: Bucket;
}

type SourceConditions = Record<string, Record<string, string>>;

function logGroupTarget(
  scope: IConstruct,
  logGroup: ILogGroup,
  conditions: SourceConditions,
): DeliveryTarget {
  warnIfNotUsEast1(scope, logGroup);
  logGroup.addToResourcePolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      principals: [new ServicePrincipal(LOG_DELIVERY_PRINCIPAL)],
      actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
      resources: [logGroup.logGroupArn],
      conditions,
    }),
  );
  return {
    resourceArn: logGroup.logGroupArn,
    // The log group's resource policy is one of its children.
    dependencies: [logGroup],
  };
}

function s3Target(
  scope: IConstruct,
  { bucket: userBucket, prefix, configure }: StandardLoggingS3Destination["s3"],
  conditions: SourceConditions,
  context: Record<string, object>,
): DeliveryTarget {
  let bucket: Bucket | undefined;
  let target: IBucket;
  if (userBucket === undefined) {
    let sub = createAccessLogsBucketBuilder();
    if (configure) sub = configure(sub);
    // Pass the build context down, so `configure` can hand the sub-builder a
    // `ref()` to a sibling, such as a KMS key.
    bucket = sub.build(scope, "Bucket", context).bucket;
    target = bucket;
  } else {
    target = resolve(userBucket, context);
  }
  errorIfBucketNameHasDots(target);

  // The bucket policy, and any auto-delete custom resource, are its children.
  const dependencies: IDependable[] = [target];
  // Written into the template on purpose: without it, CloudWatch Logs
  // appends the statement to the bucket policy itself, out of band, and the
  // next deploy of the CDK-managed policy silently removes it again.
  // The whole bucket, not the log path: the source conditions scope it, and a
  // path-scoped grant drops in-flight logs when the path changes (see README,
  // Permissions).
  target.addToResourcePolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      principals: [new ServicePrincipal(LOG_DELIVERY_PRINCIPAL)],
      actions: ["s3:PutObject"],
      resources: [target.arnForObjects("*")],
      conditions: {
        ...conditions,
        StringEquals: {
          ...conditions.StringEquals,
          "s3:x-amz-acl": "bucket-owner-full-control",
        },
      },
    }),
  );

  if (target.encryptionKey) {
    const { statementAdded } = target.encryptionKey.addToResourcePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        principals: [new ServicePrincipal(LOG_DELIVERY_PRINCIPAL)],
        actions: [
          "kms:Encrypt",
          "kms:Decrypt",
          "kms:ReEncrypt*",
          "kms:GenerateDataKey*",
          "kms:DescribeKey",
        ],
        resources: ["*"],
        conditions,
      }),
    );
    // A key's policy lives on the key itself.
    if (statementAdded) dependencies.push(target.encryptionKey);
  }

  const keyPrefix = prefix?.replace(/^\/+|\/+$/g, "");
  return {
    resourceArn: keyPrefix ? `${target.bucketArn}/${keyPrefix}` : target.bucketArn,
    dependencies,
    bucket,
  };
}

/**
 * The construct path plus a hash of the destination ARN and output format as
 * the template renders them. A change to either replaces the destination,
 * created before the old one is deleted, so it needs a new account-unique name.
 */
function destinationName(scope: IConstruct, resourceArn: string, format?: string): string {
  const hashLength = 8;
  const base = Names.uniqueResourceName(scope, { maxLength: NAME_MAX_LENGTH - hashLength - 1 });
  return Lazy.uncachedString({
    produce: (context) => {
      const rendered = JSON.stringify(context.resolve([resourceArn, format]));
      return `${base}-${createHash("sha256").update(rendered).digest("hex").slice(0, hashLength)}`;
    },
  });
}

function overrideIfSet(resource: CfnResource, property: string, value: unknown): void {
  if (value !== undefined) resource.addPropertyOverride(property, value);
}

function validate(
  config: Partial<CloudFrontLogDeliveryBuilderProps>,
  destination: StandardLoggingDestination,
): void {
  if ("deliveryDestinationArn" in destination && config.outputFormat !== undefined) {
    throw new Error(
      "standard logging (v2): 'outputFormat' cannot be combined with 'deliveryDestinationArn' — " +
        "the output format belongs to the delivery destination, which you manage.",
    );
  }
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- honoured until the deprecated option is removed
  if ("logGroup" in destination && config.s3EnableHiveCompatiblePath !== undefined) {
    throw new Error(
      "standard logging (v2): 's3EnableHiveCompatiblePath' applies only to an S3 destination.",
    );
  }
  if ("s3" in destination && destination.s3.bucket && destination.s3.configure) {
    throw new Error(
      "standard logging (v2): 's3.configure' cannot be combined with 's3.bucket' — " +
        "the bucket is user-managed and not built by this builder.",
    );
  }
}

function errorIfBucketNameHasDots(bucket: IBucket): void {
  const name = bucket.bucketName;
  if (Token.isUnresolved(name) || /^[\w-]+$/.test(name)) return;
  throw new Error(
    `standard logging (v2): bucket "${name}" cannot receive CloudFront standard logs — ` +
      `vended-log delivery accepts only bucket names matching [\\w-] (no dots).`,
  );
}

function errorIfStackNotUsEast1(scope: IConstruct): void {
  const stackRegion = Stack.of(scope).region;
  // Env-agnostic stacks have no concrete region at synth, so fall back to
  // CDK_DEFAULT_REGION, the variable the CDK toolkit fills the deploy region
  // from. Unset, the region can't be checked, so warn instead.
  const region = Token.isUnresolved(stackRegion) ? process.env.CDK_DEFAULT_REGION : stackRegion;
  if (!region) {
    Annotations.of(scope).addWarningV2(
      REGION_WARNING_ID,
      `CloudFront standard logging (v2) creates its delivery source in this stack, and ` +
        `CloudWatch Logs accepts it only in ${DELIVERY_REGION}. This stack is env-agnostic and ` +
        `CDK_DEFAULT_REGION is not set, so the deploy region cannot be checked at synth time. ` +
        `Pin env: { region: '${DELIVERY_REGION}' } on the stack to silence this warning.`,
    );
    return;
  }
  if (region !== DELIVERY_REGION) throw new Error(regionErrorMessage(region));
}

/** How to get standard logging (v2) for a distribution outside {@link DELIVERY_REGION}. */
const EXTERNAL_DELIVERY_ADVICE =
  `build it there with createCloudFrontLogDeliveryBuilder() and set ` +
  `accessLogs({ v2: { external: true } }) on the distribution`;

function regionErrorMessage(region: string): string {
  return (
    `CloudFront standard logging (v2) creates its delivery source in this stack, and ` +
    `CloudWatch Logs accepts it only in ${DELIVERY_REGION}, but this stack is deployed in ` +
    `"${region}". Build the delivery in a ${DELIVERY_REGION} stack. For a distribution ` +
    `outside ${DELIVERY_REGION}, ${EXTERNAL_DELIVERY_ADVICE}. Otherwise, use legacy ` +
    `logging (accessLogs({ prefix: "logs/" })) or turn access logs off (accessLogs(false)).`
  );
}

/**
 * Called when a distribution outside {@link DELIVERY_REGION} gets the legacy
 * access-log default, whose bucket needs ACLs. Says how to get the ACL-free
 * kind, and how to make the choice explicit, which silences this. An
 * env-agnostic stack's region is unknown, so it says nothing there.
 */
export function noteLegacyDefault(distribution: IConstruct, region: string): void {
  if (Token.isUnresolved(region)) return;
  Annotations.of(distribution).addInfo(
    `CloudFront access logs default to legacy standard logging in ${region}, which writes ` +
      `through bucket ACLs. Standard logging (v2) keeps the bucket ACL-free, but builds its ` +
      `delivery source in ${DELIVERY_REGION}: ${EXTERNAL_DELIVERY_ADVICE}. To keep legacy ` +
      `logging without this message, set accessLogs({ prefix: "logs/" }).`,
  );
}

function warnIfNotUsEast1(scope: IConstruct, logGroup: ILogGroup): void {
  const region = logGroup.env.region;
  if (Token.isUnresolved(region) || region === DELIVERY_REGION) return;
  Annotations.of(scope).addWarningV2(
    REGION_WARNING_ID,
    `standard logging (v2) delivers to a log group in "${region}", but CloudFront documents ` +
      `cross-region delivery for S3 destinations only. Use a log group in ${DELIVERY_REGION}.`,
  );
}
