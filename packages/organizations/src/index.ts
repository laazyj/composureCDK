import type { ConstraintNamespace } from "@composurecdk/cloudformation";
import {
  validateOrganizationId,
  validatePolicyDescription,
  validatePolicyName,
} from "./policy-constraints.js";
import { validateOrganizationalUnitName } from "./organizational-unit-constraints.js";
import * as scpGuardrails from "./scp-guardrails.js";
import {
  validateAccountId,
  validateOrganizationalUnitId,
  validateOrganizationalUnitParentId,
  validatePolicyTargetId,
  validateRootId,
} from "./target.js";

export {
  createDeclarativePolicyBuilder,
  type DeclarativePolicyBuilderProps,
  type DeclarativePolicyBuilderResult,
  type IDeclarativePolicyBuilder,
} from "./declarative-policy-builder.js";
export * as declarative from "./declarative/index.js";
export * as dataPerimeter from "./rcp-data-perimeter.js";
export type { DeclarativePolicyContent } from "./declarative/content.js";
export {
  createResourceControlPolicyBuilder,
  type IResourceControlPolicyBuilder,
  type ResourceControlPolicyBuilderProps,
  type ResourceControlPolicyBuilderResult,
} from "./resource-control-policy-builder.js";
export {
  createServiceControlPolicyBuilder,
  type IServiceControlPolicyBuilder,
  type ServiceControlPolicyBuilderProps,
  type ServiceControlPolicyBuilderResult,
} from "./service-control-policy-builder.js";
export {
  createOrganizationalUnitBuilder,
  type IOrganizationalUnitBuilder,
  type OrganizationalUnitBuilderProps,
  type OrganizationalUnitBuilderResult,
} from "./organizational-unit-builder.js";
export { ORGANIZATIONAL_UNIT_DEFAULTS } from "./defaults.js";
export { SERVICE_CONTROL_POLICY_QUOTAS } from "./scp-checks.js";
export { target, type PolicyTarget } from "./target.js";
// An `export * as` can't carry @deprecated: editors and lint rules ignore it there.
export {
  scpGuardrails,
  /**
   * @deprecated Use `scpGuardrails`, the same set under a name that says it is
   * for SCPs only. This name will be removed in a later breaking release.
   */
  scpGuardrails as guardrails,
};
export {
  organizationsPolicy,
  type OrganizationsPolicyConfig,
  type OrganizationsCheckMode,
  ORGANIZATIONS_POLICY_WARNINGS,
} from "./policies/organizations-policy.js";

/**
 * This package's AWS-property constraints, grouped by application strategy.
 * The `constraints.validate.*` / `constraints.sanitize.*` shape is identical in
 * every builder package; the underlying constraint definitions stay
 * module-private — this namespace is their only public surface. See ADR-0010.
 */
export const constraints = {
  validate: {
    policyName: validatePolicyName,
    policyDescription: validatePolicyDescription,
    rootId: validateRootId,
    organizationalUnitId: validateOrganizationalUnitId,
    accountId: validateAccountId,
    policyTargetId: validatePolicyTargetId,
    organizationalUnitName: validateOrganizationalUnitName,
    organizationalUnitParentId: validateOrganizationalUnitParentId,
    organizationId: validateOrganizationId,
  },
  sanitize: {},
} satisfies ConstraintNamespace;
