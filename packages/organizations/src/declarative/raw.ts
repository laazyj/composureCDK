import { type DeclarativePolicyContent, declarativePolicyContent } from "./content.js";

/** The types whose content is IAM statements, and what to use for each instead. */
const STATEMENT_POLICY_TYPES: ReadonlyMap<string, string> = new Map([
  ["SERVICE_CONTROL_POLICY", "Use createServiceControlPolicyBuilder()."],
  [
    "RESOURCE_CONTROL_POLICY",
    "This package has no builder for them yet, so use CDK's CfnPolicy from aws-cdk-lib/aws-organizations.",
  ],
]);

/**
 * Content for a policy type this package has no function for, such as
 * Inspector, tag or backup policies, or for a setting its function doesn't
 * cover. You write the document in AWS's own syntax, operators included, and
 * it is sent as you write it. Only its size is checked, where AWS publishes a
 * limit for the type.
 *
 * @param type - The policy's `Type`. A type this package doesn't know is
 *   allowed, so one AWS adds later works without an update.
 * @param document - The policy's `Content`.
 * @throws If `type` is a service or resource control policy: those hold IAM
 *   statements, not declarative settings.
 *
 * @example
 * ```ts
 * declarative.raw("INSPECTOR_POLICY", {
 *   inspector: {
 *     enablement: {
 *       ec2_scanning: {
 *         enable_in_regions: { "@@assign": ["eu-west-2"] },
 *         disable_in_regions: { "@@assign": [] },
 *       },
 *     },
 *   },
 * });
 * ```
 *
 * @see https://docs.aws.amazon.com/organizations/latest/userguide/syntax-inheritance.html
 * @see https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-organizations-policy.html
 */
export function raw(
  type: string,
  document: Readonly<Record<string, unknown>>,
): DeclarativePolicyContent {
  const instead = STATEMENT_POLICY_TYPES.get(type);
  if (instead !== undefined) {
    throw new Error(
      `declarative.raw: ${type} policies hold IAM statements, not declarative settings. ${instead}`,
    );
  }
  return declarativePolicyContent(type, document);
}
