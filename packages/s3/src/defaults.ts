import { BlockPublicAccess, BucketEncryption, type LifecycleRule } from "aws-cdk-lib/aws-s3";
import { Duration, RemovalPolicy } from "aws-cdk-lib";
import type { BucketBuilderProps } from "./bucket-builder.js";

/**
 * Retention rules applied to general-purpose buckets built with
 * {@link createBucketBuilder}. Bounds storage cost from accumulated noncurrent
 * versions of objects in versioned buckets, while preserving a generous
 * recovery window.
 *
 * `.lifecycleRules([...])` replaces this whole set, but not
 * `abortIncompleteMultipartUploads`, which is a separate default.
 */
export const DEFAULT_BUCKET_LIFECYCLE_RULES: LifecycleRule[] = [
  {
    /**
     * Buckets default to `versioned: true`, so replaced and deleted objects
     * accumulate as noncurrent versions indefinitely. Expiring them after a
     * year preserves a long recovery window for "oops" deletions while
     * preventing unbounded storage growth.
     *
     * @see https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-configuration-examples.html
     */
    id: "ExpireNoncurrentVersionsAfter365Days",
    noncurrentVersionExpiration: Duration.days(365),
  },
];

/**
 * Retention rules applied to auto-created S3 server access log buckets and
 * CloudFront access log buckets. Mirrors the 2-year retention used by
 * {@link LOG_GROUP_DEFAULTS} so the audit window is consistent across log
 * destinations in the library.
 *
 * `.lifecycleRules([...])` replaces this whole set, but not
 * `abortIncompleteMultipartUploads`, which is a separate default.
 *
 * @see https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/sec_detect_investigate_events_app_service_logging.html
 */
export const DEFAULT_ACCESS_LOG_BUCKET_LIFECYCLE_RULES: LifecycleRule[] = [
  {
    id: "ExpireAccessLogsAfter2Years",
    expiration: Duration.days(731),
  },
];

/**
 * Secure, AWS-recommended defaults applied to every S3 bucket built
 * with {@link createBucketBuilder}. Each property can be individually
 * overridden via the builder's fluent API.
 */
export const BUCKET_DEFAULTS: Partial<Omit<BucketBuilderProps, "encryptionKey">> = {
  /**
   * Auto-create a dedicated logging bucket and write S3 server access logs
   * to it under the `logs/` prefix. Access logging provides an audit trail
   * of all object-level operations for security monitoring and
   * troubleshooting.
   *
   * The logging bucket has ACLs disabled and receives logs through its
   * bucket policy.
   *
   * @see https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/sec_detect_investigate_events_app_service_logging.html
   * @see https://docs.aws.amazon.com/AmazonS3/latest/userguide/about-object-ownership.html
   */
  serverAccessLogs: { prefix: "logs/" },

  /**
   * Block all public access to the bucket. S3 buckets should not be
   * publicly accessible unless explicitly required (e.g. static website
   * hosting via CloudFront OAC).
   * @see https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html
   */
  blockPublicAccess: BlockPublicAccess.BLOCK_ALL,

  /**
   * Enable server-side encryption with S3-managed keys (SSE-S3).
   * This is the default and lowest-cost encryption option.
   * @see https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/protecting-data-at-rest.html
   */
  encryption: BucketEncryption.S3_MANAGED,

  /**
   * Enforce SSL/TLS for all requests to the bucket.
   * @see https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html
   */
  enforceSSL: true,

  /**
   * Enable versioning to protect against accidental deletions and
   * support rollback.
   * @see https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html
   */
  versioned: true,

  /**
   * Abort multipart uploads that have not completed within 7 days. AWS
   * recommends this rule on every bucket: orphaned upload parts are billed as
   * storage but never become objects, so the rule is pure cost hygiene with no
   * functional downside.
   *
   * It is kept apart from `lifecycleRules` because it does not depend on what
   * the bucket stores, so changing a bucket's retention rules does not remove
   * it. See {@link BucketBuilderProps.abortIncompleteMultipartUploads}.
   *
   * @see https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpu-abort-incomplete-mpu-lifecycle-config.html
   */
  abortIncompleteMultipartUploads: Duration.days(7),

  /**
   * Bound storage cost from noncurrent versions: expire them after 365 days.
   *
   * Override with `.lifecycleRules([...])` to supply your own retention rules.
   * The array is replaced wholesale, consistent with how every other builder
   * default is overridden.
   *
   * @see {@link DEFAULT_BUCKET_LIFECYCLE_RULES}
   */
  lifecycleRules: DEFAULT_BUCKET_LIFECYCLE_RULES,

  /**
   * Retain the bucket on stack deletion to prevent data loss. A retained
   * bucket's policy is retained with it.
   *
   * When overridden to `RemovalPolicy.DESTROY`, the builder automatically
   * enables `autoDeleteObjects` (unless explicitly set to `false`) so that
   * non-empty buckets can be cleanly removed during stack deletion.
   *
   * @see https://docs.aws.amazon.com/cdk/v2/guide/resources.html#resources_removal
   */
  removalPolicy: RemovalPolicy.RETAIN,
};
