import { RemovalPolicy } from "aws-cdk-lib";
import type { OrganizationalUnitBuilderProps } from "./organizational-unit-builder.js";

/**
 * Defaults applied to every organizational unit built with
 * {@link createOrganizationalUnitBuilder}. Each can be overridden through the
 * builder's fluent API.
 */
export const ORGANIZATIONAL_UNIT_DEFAULTS: Partial<OrganizationalUnitBuilderProps> = {
  /**
   * Retain the OU when it leaves the stack, or when a change replaces it.
   * Accounts and the policies attached to an OU outlive any one stack, and
   * removing an OU from code is rarely meant to take it out of the
   * organization. CloudFormation's own default is `Delete`, which fails while
   * the OU still holds accounts or child OUs.
   *
   * The cost: an OU removed from the code stays in the organization, so adding
   * one with the same name under the same parent fails with
   * `DuplicateOrganizationalUnitException` until the old one is deleted by hand.
   *
   * @see https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_ous.html
   */
  removalPolicy: RemovalPolicy.RETAIN,
};
