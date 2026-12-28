import type { ConstraintNamespace } from "@composurecdk/cloudformation";
import { validateEmail } from "./email.js";
import {
  validateAccountId,
  validateCostAllocationTagKey,
  validateMonitorName,
  validateSubscriptionName,
} from "./names.js";

export {
  createAnomalyMonitorBuilder,
  type IAnomalyMonitorBuilder,
  type AnomalyMonitorBuilderProps,
  type AnomalyMonitorBuilderResult,
  type AnomalyMonitorSubscription,
} from "./anomaly-monitor-builder.js";
export {
  createAnomalySubscriptionBuilder,
  type IAnomalySubscriptionBuilder,
  type AnomalySubscriptionBuilderProps,
  type AnomalySubscriptionBuilderResult,
} from "./anomaly-subscription-builder.js";
export {
  type AnomalyAlert,
  type ImmediateAnomalyAlert,
  type SummaryAnomalyAlert,
} from "./alert.js";
export {
  createCostAllocationTagsBuilder,
  type ICostAllocationTagsBuilder,
  type CostAllocationTagsBuilderProps,
  type CostAllocationTagsBuilderResult,
} from "./cost-allocation-tags-builder.js";
export { type AnomalyMonitorCoverage } from "./coverage.js";
export {
  ANOMALY_MONITOR_DEFAULTS,
  ANOMALY_SUBSCRIPTION_DEFAULTS,
  COST_ALLOCATION_TAGS_DEFAULTS,
  type AnomalyMonitorDefaults,
  type AnomalySubscriptionDefaults,
  type CostAllocationTagsDefaults,
} from "./defaults.js";
export { email, type Email } from "./email.js";
export { type ImpactMatch, type MinImpact } from "./min-impact.js";
export {
  IMPORTED_TOPIC_POLICY_WARNING_ID,
  TOPIC_KEY_NOT_GRANTED_WARNING_ID,
} from "./topic-access.js";

/**
 * This package's AWS-property constraints, grouped by application strategy.
 * The `constraints.validate.*` / `constraints.sanitize.*` shape is identical in
 * every builder package; the underlying constraint definition stays
 * module-private — this namespace is its only public surface. See ADR-0010.
 */
export const constraints = {
  validate: {
    accountId: validateAccountId,
    costAllocationTagKey: validateCostAllocationTagKey,
    email: validateEmail,
    monitorName: validateMonitorName,
    subscriptionName: validateSubscriptionName,
  },
  sanitize: {},
} satisfies ConstraintNamespace;
