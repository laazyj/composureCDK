import { Duration } from "aws-cdk-lib";
import { ReadWriteType, type TrailProps } from "aws-cdk-lib/aws-cloudtrail";
import type { LifecycleRule } from "aws-cdk-lib/aws-s3";

/**
 * Secure, AWS-recommended defaults applied to every trail built with
 * {@link createTrailBuilder}. Each property can be individually overridden via
 * the builder's fluent API.
 */
export const TRAIL_DEFAULTS = {
  /**
   * Log every enabled Region, so activity in a Region nobody uses is recorded.
   * @see https://docs.aws.amazon.com/awscloudtrail/latest/userguide/best-practices-security.html
   */
  isMultiRegionTrail: true,

  /**
   * Record global services such as IAM and STS. A multi-Region trail requires it.
   * @see https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-concepts.html#cloudtrail-concepts-global-service-events
   */
  includeGlobalServiceEvents: true,

  /**
   * Deliver signed digest files, which show whether a log file was changed or
   * deleted after delivery.
   * @see https://docs.aws.amazon.com/awscloudtrail/latest/userguide/best-practices-security.html
   */
  enableFileValidation: true,

  /**
   * Log read and write management events, and nothing else. The first copy of
   * management events delivered to S3 is free; data events are billed.
   * @see https://docs.aws.amazon.com/securityhub/latest/userguide/cloudtrail-controls.html#cloudtrail-1
   * @see https://aws.amazon.com/cloudtrail/pricing/
   */
  managementEvents: ReadWriteType.ALL,
} satisfies Partial<TrailProps>;

/**
 * Retention rules applied to the log bucket the builder creates. CloudTrail
 * keeps log files forever unless a rule expires them.
 *
 * Expiry is two years, the audit window `@composurecdk/s3` and
 * `@composurecdk/logs` use for logs. The bucket is versioned, so an expired or
 * deleted log file stays recoverable for a further 90 days.
 *
 * `.lifecycleRules([...])` on the bucket's builder replaces this whole set.
 *
 * @see https://docs.aws.amazon.com/awscloudtrail/latest/userguide/best-practices-security.html
 */
export const DEFAULT_TRAIL_BUCKET_LIFECYCLE_RULES: LifecycleRule[] = [
  {
    id: "ExpireTrailLogsAfter2Years",
    expiration: Duration.days(731),
    noncurrentVersionExpiration: Duration.days(90),
  },
];
