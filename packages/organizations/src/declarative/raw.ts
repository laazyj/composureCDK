import { type DeclarativePolicyContent, declarativePolicyContent } from "./content.js";

/** The types whose content is IAM statements, and the builder to use for each instead. */
const STATEMENT_POLICY_BUILDERS: ReadonlyMap<string, string> = new Map([
  ["SERVICE_CONTROL_POLICY", "createServiceControlPolicyBuilder"],
  ["RESOURCE_CONTROL_POLICY", "createResourceControlPolicyBuilder"],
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
  const builder = STATEMENT_POLICY_BUILDERS.get(type);
  if (builder !== undefined) {
    throw new Error(
      `declarative.raw: ${type} policies hold IAM statements, not declarative settings. ` +
        `Use ${builder}().`,
    );
  }
  return declarativePolicyContent(type, document);
}
