import { validateTag } from "@composurecdk/cloudformation";
import { createStatementBuilder, type StatementBuilder } from "@composurecdk/iam";
import { validateOrganizationId } from "./policy-constraints.js";
import { validateAccountId } from "./target.js";

/**
 * Curated `Deny` statements for a resource control policy data perimeter:
 * only your organization's identities reach your resources, AWS services
 * reach them only on your organization's behalf, and only over TLS. Each
 * factory returns a fresh statement builder, without a principal: the
 * resource control policy builder adds the `"Principal": "*"` an RCP needs.
 *
 * They are for resource control policies only, and follow AWS's published
 * examples. See the package README for rollout and exemptions.
 *
 * @see https://github.com/aws-samples/data-perimeter-policy-examples/tree/main/resource_control_policies
 * @see https://github.com/aws-samples/resource-control-policy-examples
 *
 * @module
 */

/**
 * The actions {@link enforceOrgIdentities} covers by default: AWS's
 * `EnforceOrgIdentities` example (December 2026). It names only some STS
 * actions: federation (`AssumeRoleWithSAML`, `AssumeRoleWithWebIdentity`)
 * carries no `aws:PrincipalOrgID`, and `SetSourceIdentity` and `TagSession`
 * are part of it.
 *
 * @see https://github.com/aws-samples/data-perimeter-policy-examples/blob/main/resource_control_policies/identity_perimeter_rcp.json
 */
export const ORG_IDENTITY_ACTIONS: readonly string[] = Object.freeze([
  "s3:*",
  "sts:AssumeRole",
  "sts:DecodeAuthorizationMessage",
  "sts:GetAccessKeyInfo",
  "sts:GetFederationToken",
  "sts:GetServiceBearerToken",
  "sts:GetSessionToken",
  "sts:SetContext",
  "kms:*",
  "sqs:*",
  "secretsmanager:*",
  "cognito-idp:*",
  "logs:*",
  "dynamodb:*",
  "ecr:*",
  "aoss:*",
  "codeartifact:*",
  "dsql:*",
  "events:*",
  "elasticfilesystem:*",
  "schemas:*",
  "signer:*",
  "sns:*",
  "ssm-incidents:*",
  "cloudtrail-data:*",
  "acm-pca:*",
]);

/**
 * The actions {@link enforceConfusedDeputyProtection} covers by default:
 * AWS's `EnforceConfusedDeputyProtection` example (December 2026).
 *
 * @see https://github.com/aws-samples/data-perimeter-policy-examples/blob/main/resource_control_policies/identity_perimeter_rcp.json
 */
export const CONFUSED_DEPUTY_ACTIONS: readonly string[] = Object.freeze([
  "s3:*",
  "sts:*",
  "kms:*",
  "sqs:*",
  "secretsmanager:*",
  "cognito-identity:*",
  "cognito-idp:*",
  "logs:*",
  "dynamodb:*",
  "ecr:*",
  "aoss:*",
  "codeartifact:*",
  "dsql:*",
  "events:*",
  "elasticfilesystem:*",
  "schemas:*",
  "signer:*",
  "sns:*",
  "ssm-incidents:*",
  "cloudtrail-data:*",
  "acm-pca:*",
]);

/**
 * The actions {@link enforceSecureTransport} covers by default: AWS's
 * HTTPS-only RCP example (December 2026).
 *
 * @see https://github.com/aws-samples/resource-control-policy-examples/blob/main/Restrict-resource-access-patterns/Restrict-access-to-only-HTTPS-connections-to-your-resources.json
 */
export const SECURE_TRANSPORT_ACTIONS: readonly string[] = Object.freeze([
  "s3:*",
  "sts:*",
  "kms:*",
  "sqs:*",
  "secretsmanager:*",
  "cognito-identity:*",
  "cognito-idp:*",
  "logs:*",
  "dynamodb:*",
  "ecr:*",
  "aoss:*",
]);

/** Options shared by {@link enforceOrgIdentities} and {@link enforceConfusedDeputyProtection}. */
export interface OrganizationPerimeterOptions {
  /** Your organization's ID, `o-` and 10 to 32 lowercase letters or digits. */
  orgId: string;
  /**
   * Accounts outside the organization to trust as well, by 12-digit ID: a
   * vendor's account, or an AWS service account such as Elastic Load
   * Balancing's for access logs in some regions.
   *
   * @default - only the organization
   */
  trustedAccounts?: string[];
  /**
   * A tag key that exempts a resource tagged with it set to `"true"`, such as
   * `"dp:exclude:identity"`. Only for resources whose service supports
   * tag-based authorization. Anyone who can tag the resource can exempt it,
   * so pair it with an SCP that limits who can set the tag.
   *
   * @default - no tag exempts a resource
   */
  exceptResourcesTagged?: string;
  /**
   * The actions to deny, replacing the default list. AWS adds services that
   * support RCPs, so name new ones here until the default catches up.
   *
   * @default - the factory's default list
   */
  actions?: string[];
}

/** Options for {@link enforceSecureTransport}. */
export interface EnforceSecureTransportOptions {
  /**
   * The actions to deny without TLS, replacing {@link SECURE_TRANSPORT_ACTIONS}.
   *
   * @default - {@link SECURE_TRANSPORT_ACTIONS}
   */
  actions?: string[];
}

/**
 * Denies access to your resources by principals outside your organization,
 * unless the caller's account is in `trustedAccounts`. Calls an AWS service
 * makes with its own service principal are left to
 * {@link enforceConfusedDeputyProtection}. See the README for the access it
 * breaks, and how to exempt it.
 *
 * @throws If `orgId`, a trusted account or the tag key is malformed, or
 *   `actions` is empty.
 * @see https://github.com/aws-samples/data-perimeter-policy-examples/blob/main/resource_control_policies/README.md
 */
export function enforceOrgIdentities(options: OrganizationPerimeterOptions): StatementBuilder {
  return createStatementBuilder()
    .sid("EnforceOrgIdentities")
    .deny()
    .actions(actionsOf("enforceOrgIdentities", options.actions, ORG_IDENTITY_ACTIONS))
    .resources(["*"])
    .conditions({
      StringNotEqualsIfExists: notTrusted(options, "aws:PrincipalOrgID", "aws:PrincipalAccount"),
      BoolIfExists: { "aws:PrincipalIsAWSService": "false" },
    });
}

/**
 * Denies AWS services access to your resources unless they act for your
 * organization or a trusted account. It applies only where the request
 * carries `aws:SourceAccount`, so services that act through a service role
 * you pass, or a KMS grant, are unaffected.
 *
 * @throws If `orgId`, a trusted account or the tag key is malformed, or
 *   `actions` is empty.
 * @see https://docs.aws.amazon.com/IAM/latest/UserGuide/confused-deputy.html#cross-service-confused-deputy-prevention
 * @see https://github.com/aws-samples/data-perimeter-policy-examples/blob/main/resource_control_policies/README.md
 */
export function enforceConfusedDeputyProtection(
  options: OrganizationPerimeterOptions,
): StatementBuilder {
  return createStatementBuilder()
    .sid("EnforceConfusedDeputyProtection")
    .deny()
    .actions(actionsOf("enforceConfusedDeputyProtection", options.actions, CONFUSED_DEPUTY_ACTIONS))
    .resources(["*"])
    .conditions({
      StringNotEqualsIfExists: notTrusted(options, "aws:SourceOrgID", "aws:SourceAccount"),
      Null: { "aws:SourceAccount": "false" },
      Bool: { "aws:PrincipalIsAWSService": "true" },
    });
}

/**
 * Denies access to your resources over an unencrypted connection.
 *
 * @throws If `actions` is empty.
 * @see https://github.com/aws-samples/resource-control-policy-examples/blob/main/Restrict-resource-access-patterns/Restrict-access-to-only-HTTPS-connections-to-your-resources.json
 */
export function enforceSecureTransport(
  options: EnforceSecureTransportOptions = {},
): StatementBuilder {
  return createStatementBuilder()
    .sid("EnforceSecureTransport")
    .deny()
    .actions(actionsOf("enforceSecureTransport", options.actions, SECURE_TRANSPORT_ACTIONS))
    .resources(["*"])
    .conditions({ BoolIfExists: { "aws:SecureTransport": "false" } });
}

/**
 * The condition that leaves trusted callers out: the organization, the
 * trusted accounts and any exempt tag. Under one `IfExists` operator the
 * keys are ANDed, so the statement denies only a caller that matches none.
 * Validates each of them first, so a factory throws where it is called.
 */
function notTrusted(
  { orgId, trustedAccounts = [], exceptResourcesTagged }: OrganizationPerimeterOptions,
  orgKey: string,
  accountKey: string,
): Record<string, unknown> {
  validateOrganizationId(orgId);
  trustedAccounts.forEach(validateAccountId);
  if (exceptResourcesTagged !== undefined) validateTag(exceptResourcesTagged, "true");
  return {
    [orgKey]: orgId,
    ...(trustedAccounts.length > 0 ? { [accountKey]: [...trustedAccounts] } : {}),
    ...(exceptResourcesTagged === undefined
      ? {}
      : { [`aws:ResourceTag/${exceptResourcesTagged}`]: "true" }),
  };
}

function actionsOf(
  factory: string,
  actions: string[] | undefined,
  defaults: readonly string[],
): string[] {
  if (actions?.length === 0) {
    throw new Error(`dataPerimeter.${factory}: actions must name at least one action.`);
  }
  return actions ?? [...defaults];
}
