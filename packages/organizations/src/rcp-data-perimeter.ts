import { type StringConstraint, validateString, validateTag } from "@composurecdk/cloudformation";
import { createStatementBuilder, type StatementBuilder } from "@composurecdk/iam";
import { validateOrganizationId } from "./policy-constraints.js";
import { validateAccountId } from "./target.js";

/**
 * Curated `Deny` statements for a resource control policy data perimeter:
 * only your organization's identities reach your resources, AWS services
 * reach them only on your organization's behalf, only over TLS, and only
 * trusted OIDC identities assume your roles. Each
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

/** Options for {@link enforceTrustedOidcTenants}. */
export interface EnforceTrustedOidcTenantsOptions {
  /**
   * The OIDC provider, as its condition keys name it: the issuer URL without
   * `https://`, such as `"token.actions.githubusercontent.com"`.
   */
  provider: string;
  /**
   * The trusted values of {@link claim}: exact values, or patterns when
   * {@link match} is `"pattern"`.
   */
  values: string[];
  /**
   * The token claim to compare. Only `sub` is shown to work in an RCP, in
   * AWS's example. IAM evaluates other claims in role trust policies, such as
   * GitHub's `repository_owner_id`; test that an RCP does too before relying
   * on one.
   *
   * @default "sub"
   */
  claim?: string;
  /**
   * `"exact"` compares with `StringNotEqualsIfExists`; `"pattern"` with
   * `StringNotLikeIfExists`, so `*` and `?` match, as a GitHub `sub` needs
   * (`repo:my-org/*`).
   *
   * @default "exact"
   */
  match?: "exact" | "pattern";
  /**
   * As for {@link OrganizationPerimeterOptions.exceptResourcesTagged}.
   *
   * @default - no tag exempts a resource
   */
  exceptResourcesTagged?: string;
}

/**
 * Denies assuming a role with a web identity token from `provider` unless the
 * token's claim matches a trusted value: a backstop for role trust policies
 * that trust the provider too loosely, such as one that would accept any
 * GitHub repository's workflow.
 *
 * It applies to every token from `provider`, because every OIDC token has a
 * `sub`, and denies one that lacks {@link EnforceTrustedOidcTenantsOptions.claim}.
 *
 * Each provider needs a statement of its own, and Sids are unique within a
 * policy, so give the second and later ones a Sid of their own with `.sid()`.
 *
 * @throws If the provider, claim or tag key is malformed, or `values` is
 *   empty.
 * @see https://github.com/aws-samples/data-perimeter-policy-examples/blob/main/resource_control_policies/identity_perimeter_rcp.json
 */
export function enforceTrustedOidcTenants(
  options: EnforceTrustedOidcTenantsOptions,
): StatementBuilder {
  const { provider, values, claim = "sub", match = "exact", exceptResourcesTagged } = options;
  validateString(provider, OIDC_PROVIDER);
  validateString(claim, OIDC_CLAIM);
  requireSome("enforceTrustedOidcTenants", "values", values);
  return createStatementBuilder()
    .sid("EnforceTrustedOIDCTenants")
    .deny()
    .actions(["sts:AssumeRoleWithWebIdentity"])
    .resources(["*"])
    .conditions({
      [match === "pattern" ? "StringNotLikeIfExists" : "StringNotEqualsIfExists"]: {
        [`${provider}:${claim}`]: [...values],
        ...exemptTag(exceptResourcesTagged),
      },
      // On sub, not the compared claim: a token without that claim is then
      // denied, where a guard on the claim itself would let it through.
      Null: { [`${provider}:sub`]: "false" },
    });
}

/**
 * Denies assuming a role with a web identity token from any OIDC provider not
 * in `providers`.
 *
 * Every web identity federation counts, so list each provider your accounts
 * use: an Amazon Cognito identity pool (`cognito-identity.amazonaws.com`),
 * and each EKS cluster's own provider for IAM roles for service accounts
 * (`oidc.eks.<region>.amazonaws.com/id/<id>`).
 *
 * @throws If a provider is malformed, or `providers` is empty.
 * @see https://github.com/aws-samples/data-perimeter-policy-examples/blob/main/resource_control_policies/identity_perimeter_rcp.json
 */
export function enforceTrustedOidcProviders(providers: string[]): StatementBuilder {
  requireSome("enforceTrustedOidcProviders", "providers", providers);
  for (const provider of providers) validateString(provider, OIDC_PROVIDER);
  return createStatementBuilder()
    .sid("EnforceTrustedOIDCProviders")
    .deny()
    .actions(["sts:AssumeRoleWithWebIdentity"])
    .resources(["*"])
    .conditions({
      // The keys are ANDed: denied when the token is from none of them.
      Null: Object.fromEntries(providers.map((provider) => [`${provider}:sub`, "true"])),
    });
}

const OIDC_PROVIDER: StringConstraint = {
  name: "dataPerimeter OIDC provider",
  pattern: /^[A-Za-z0-9.-]+(?:\/[A-Za-z0-9._~-]+)*$/,
  maxLength: 255,
  allowed:
    'the issuer URL without "https://" or a trailing "/", e.g. "token.actions.githubusercontent.com"',
  source:
    "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_iam-condition-keys.html",
};

const OIDC_CLAIM: StringConstraint = {
  name: "dataPerimeter OIDC claim",
  pattern: /^[A-Za-z0-9_.-]+$/,
  allowed: 'a claim name such as "sub" or "repository_owner_id"',
  source:
    "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_iam-condition-keys.html",
};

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
  return {
    [orgKey]: orgId,
    ...(trustedAccounts.length > 0 ? { [accountKey]: [...trustedAccounts] } : {}),
    ...exemptTag(exceptResourcesTagged),
  };
}

function actionsOf(
  factory: string,
  actions: string[] | undefined,
  defaults: readonly string[],
): string[] {
  if (actions !== undefined) requireSome(factory, "actions", actions);
  return actions ?? [...defaults];
}

/** The condition entry that exempts resources tagged `<key>: "true"`, after checking the key. */
function exemptTag(key: string | undefined): Record<string, string> {
  if (key === undefined) return {};
  validateTag(key, "true");
  return { [`aws:ResourceTag/${key}`]: "true" };
}

function requireSome(factory: string, param: string, values: string[]): void {
  if (values.length === 0) {
    throw new Error(`dataPerimeter.${factory}: ${param} must name at least one value.`);
  }
}
