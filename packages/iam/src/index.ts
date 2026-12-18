export {
  createRoleBuilder,
  type IRoleBuilder,
  type RoleBuilderProps,
  type RoleBuilderResult,
} from "./role-builder.js";
export { ROLE_DEFAULTS } from "./role-defaults.js";
export {
  createManagedPolicyBuilder,
  type IManagedPolicyBuilder,
  type ManagedPolicyBuilderProps,
  type ManagedPolicyBuilderResult,
} from "./managed-policy-builder.js";
export { createServiceRoleBuilder } from "./service-role-builder.js";
export {
  createStatementBuilder,
  isStatementBuilder,
  StatementBuilder,
  WildcardResourceError,
} from "./statement-builder.js";
export {
  createOpenIdConnectProviderBuilder,
  type IOpenIdConnectProviderBuilder,
  type OpenIdConnectProviderBuilderProps,
  type OpenIdConnectProviderBuilderResult,
} from "./open-id-connect-provider-builder.js";
export {
  createOidcProviderNativeBuilder,
  type IOidcProviderNativeBuilder,
  type OidcProviderNativeBuilderProps,
  type OidcProviderNativeBuilderResult,
} from "./oidc-provider-native-builder.js";
export { OIDC_PROVIDER_NATIVE_DEFAULTS } from "./oidc-provider-native-defaults.js";
export {
  openIdConnectPrincipal,
  oidcClaim,
  type ConditionOperator,
  type OidcClaimReference,
  type OpenIdConnectPrincipalOptions,
} from "./open-id-connect-principal.js";
export * as githubActions from "./github-actions.js";
export {
  cdkBootstrapGrants,
  type CdkBootstrapAssumeOptions,
  type CdkBootstrapRole,
} from "./cdk-bootstrap-grants.js";
export {
  permissionsBoundaryPolicy,
  type PermissionsBoundaryPolicyConfig,
} from "./policies/permissions-boundary-policy.js";
