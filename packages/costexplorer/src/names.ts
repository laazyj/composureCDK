import { type StringConstraint, validateString } from "@composurecdk/cloudformation";

const MONITOR_SOURCE =
  "https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-resource-ce-anomalymonitor.html";
const SUBSCRIPTION_SOURCE =
  "https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-resource-ce-anomalysubscription.html";

/** A Cost Explorer name: any characters, at most 1,024. */
function nameConstraint(name: string, source: string): StringConstraint {
  return {
    name,
    pattern: /^[\s\S]*$/,
    maxLength: 1024,
    allowed: "any characters, at most 1,024",
    source,
  };
}

const MONITOR_NAME = nameConstraint("Cost Explorer AnomalyMonitor MonitorName", MONITOR_SOURCE);
const SUBSCRIPTION_NAME = nameConstraint(
  "Cost Explorer AnomalySubscription SubscriptionName",
  SUBSCRIPTION_SOURCE,
);

/** A cost allocation tag key, as `UpdateCostAllocationTagsStatus` takes it. */
const COST_ALLOCATION_TAG_KEY: StringConstraint = {
  ...nameConstraint(
    "Cost Explorer cost allocation tag key",
    "https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_CostAllocationTagStatusEntry.html",
  ),
  minLength: 1,
  allowed: "any characters, 1 to 1,024",
};

/**
 * A 12-digit AWS account ID, as a customer managed linked-account monitor
 * lists them. Copied from `@composurecdk/organizations`' `ACCOUNT_ID`.
 */
const ACCOUNT_ID: StringConstraint = {
  name: "AWS account ID",
  pattern: /^\d{12}$/,
  allowed: "exactly 12 digits",
  source: MONITOR_SOURCE,
};

/** Validates an anomaly monitor name. @throws on invalid input. */
export function validateMonitorName(value: string): void {
  validateString(value, MONITOR_NAME);
}

/** Validates an anomaly subscription name. @throws on invalid input. */
export function validateSubscriptionName(value: string): void {
  validateString(value, SUBSCRIPTION_NAME);
}

/** Validates a 12-digit AWS account ID. @throws on invalid input. */
export function validateAccountId(value: string): void {
  validateString(value, ACCOUNT_ID);
}

/** Validates a cost allocation tag key. @throws on invalid input. */
export function validateCostAllocationTagKey(value: string): void {
  validateString(value, COST_ALLOCATION_TAG_KEY);
}
