import type { ConstraintNamespace } from "@composurecdk/cloudformation";
import { validateOrganizationId, validateS3KeyPrefix, validateTrailName } from "./constraints.js";

export {
  createTrailBuilder,
  type ITrailBuilder,
  type TrailBuilderProps,
  type TrailBuilderResult,
  type TrailCloudWatchLogsConfig,
  type TrailLogBucketConfig,
} from "./trail-builder.js";
export { IAM_IDENTITY_CHANGES_FILTER_PATTERN } from "./iam-identity-filter-pattern.js";
export { SECURITY_HUB_FILTER_PATTERNS } from "./security-hub-filter-patterns.js";
export { DEFAULT_TRAIL_BUCKET_LIFECYCLE_RULES, TRAIL_DEFAULTS } from "./defaults.js";
export {
  LOG_BUCKET_NOT_GRANTED_WARNING_ID,
  TRAIL_KEY_NOT_GRANTED_WARNING_ID,
} from "./trail-access.js";

/**
 * This package's AWS-property constraints, grouped by application strategy.
 * The `constraints.validate.*` / `constraints.sanitize.*` shape is identical in
 * every builder package; the underlying constraint definitions stay
 * module-private — this namespace is their only public surface. See ADR-0010.
 */
export const constraints = {
  validate: {
    organizationId: validateOrganizationId,
    s3KeyPrefix: validateS3KeyPrefix,
    trailName: validateTrailName,
  },
  sanitize: {},
} satisfies ConstraintNamespace;
