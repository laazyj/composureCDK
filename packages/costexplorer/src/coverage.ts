import { Stack, Token } from "aws-cdk-lib";
import type { CfnAnomalyMonitorProps } from "aws-cdk-lib/aws-ce";
import type { IConstruct } from "constructs";
import { validateAccountId } from "./names.js";

/**
 * The most values a customer managed monitor can list: linked accounts or
 * tag values. A cost category monitor takes exactly one value.
 *
 * @see https://docs.aws.amazon.com/cost-management/latest/userguide/management-limits.html
 */
const MAX_CUSTOMER_MANAGED_VALUES = 10;

/**
 * What an anomaly monitor watches, and who chooses the values within it.
 *
 * **AWS managed** (`managedBy: "AWS"`, CloudFormation `MonitorType: DIMENSIONAL`)
 * monitors track the top 5,000 values of one dimension, evaluate each value
 * separately, and add new values, such as a new account, as they appear. AWS
 * recommends one on your primary cost dimension, alongside the AWS services
 * monitor.
 *
 * - `SERVICE`: one per account, in member and management accounts alike.
 * - `LINKED_ACCOUNT`, `TAG` (a cost allocation tag key) and `COST_CATEGORY`
 *   (a cost category name): management account only, and only one of these
 *   per account.
 *
 * **Customer managed** (`managedBy: "CUSTOMER"`, `MonitorType: CUSTOM`)
 * monitors add up the values you list and watch the total: up to 10 linked
 * accounts, up to 10 values of one tag, or one value of one cost category.
 * There is no customer managed services monitor.
 *
 * @see https://docs.aws.amazon.com/cost-management/latest/userguide/getting-started-ad.html#monitor-type-def
 */
export type AnomalyMonitorCoverage =
  | { readonly managedBy: "AWS"; readonly dimension: "SERVICE" | "LINKED_ACCOUNT" }
  | { readonly managedBy: "AWS"; readonly dimension: "TAG" | "COST_CATEGORY"; readonly key: string }
  | { readonly managedBy: "CUSTOMER"; readonly linkedAccounts: readonly string[] }
  | { readonly managedBy: "CUSTOMER"; readonly tag: string; readonly values: readonly string[] }
  | { readonly managedBy: "CUSTOMER"; readonly costCategory: string; readonly value: string };

/** The three `AWS::CE::AnomalyMonitor` properties a coverage decides. */
type CfnMonitorShape = Pick<
  CfnAnomalyMonitorProps,
  "monitorType" | "monitorDimension" | "monitorSpecification"
>;

/**
 * Translates a coverage into the monitor's type, dimension and
 * `MonitorSpecification`, a Cost Explorer `Expression` serialised as JSON.
 *
 * @throws If a customer managed monitor lists no values, more than
 * {@link MAX_CUSTOMER_MANAGED_VALUES}, a malformed account ID, or an empty key.
 */
export function toCfnMonitorShape(
  scope: IConstruct,
  coverage: AnomalyMonitorCoverage,
  describe: string,
): CfnMonitorShape {
  const json = (spec: object): string => Stack.of(scope).toJsonString(spec);

  if (coverage.managedBy === "AWS") {
    switch (coverage.dimension) {
      case "SERVICE":
      case "LINKED_ACCOUNT":
        return { monitorType: "DIMENSIONAL", monitorDimension: coverage.dimension };
      case "TAG":
        requireKey(coverage.key, "tag key", describe);
        return {
          monitorType: "DIMENSIONAL",
          monitorDimension: "TAG",
          monitorSpecification: json({ Tags: { Key: coverage.key } }),
        };
      case "COST_CATEGORY":
        requireKey(coverage.key, "cost category name", describe);
        return {
          monitorType: "DIMENSIONAL",
          monitorDimension: "COST_CATEGORY",
          monitorSpecification: json({ CostCategories: { Key: coverage.key } }),
        };
    }
  }

  if ("linkedAccounts" in coverage) {
    requireValueCount(coverage.linkedAccounts, "linked accounts", describe);
    for (const account of coverage.linkedAccounts) validateAccountId(account);
    return {
      monitorType: "CUSTOM",
      monitorSpecification: json({
        Dimensions: { Key: "LINKED_ACCOUNT", Values: coverage.linkedAccounts },
      }),
    };
  }

  if ("tag" in coverage) {
    requireKey(coverage.tag, "tag key", describe);
    requireValueCount(coverage.values, `values of tag "${coverage.tag}"`, describe);
    return {
      monitorType: "CUSTOM",
      monitorSpecification: json({ Tags: { Key: coverage.tag, Values: coverage.values } }),
    };
  }

  requireKey(coverage.costCategory, "cost category name", describe);
  requireKey(coverage.value, "cost category value", describe);
  return {
    monitorType: "CUSTOM",
    monitorSpecification: json({
      CostCategories: { Key: coverage.costCategory, Values: [coverage.value] },
    }),
  };
}

function requireKey(value: string, what: string, describe: string): void {
  if (!Token.isUnresolved(value) && value.trim() === "") {
    throw new Error(`${describe}: the ${what} must not be empty.`);
  }
}

function requireValueCount(values: readonly string[], what: string, describe: string): void {
  if (Token.isUnresolved(values)) return;
  if (values.length === 0 || values.length > MAX_CUSTOMER_MANAGED_VALUES) {
    throw new Error(
      `${describe}: a customer managed monitor lists 1 to ${String(MAX_CUSTOMER_MANAGED_VALUES)} ` +
        `${what}; got ${String(values.length)}. For more, use an AWS managed monitor, which ` +
        `tracks every value of its dimension.`,
    );
  }
}
