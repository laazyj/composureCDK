import type { RemovalPolicy } from "aws-cdk-lib";
import { CfnOrganizationalUnit } from "aws-cdk-lib/aws-organizations";
import type { Construct } from "constructs";
import { type Lifecycle, type Resolvable, resolve } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import { ORGANIZATIONAL_UNIT_DEFAULTS } from "./defaults.js";
import { validateOrganizationalUnitName } from "./organizational-unit-constraints.js";
import { type PolicyTarget, validateOrganizationalUnitParentId } from "./target.js";

/**
 * Configuration properties for the organizational unit builder.
 */
export interface OrganizationalUnitBuilderProps {
  /**
   * The OU's name. Organizations rejects a second OU with the same name under
   * the same parent.
   *
   * @default - none; `build()` throws without one
   */
  name?: string;

  /**
   * The root or OU to create this OU in: `target.root(id)`, `target.ou(id)`,
   * or a `ref` to another OU builder's `target`. Changing it replaces the OU.
   *
   * @default - none; `build()` throws without one
   */
  parent?: Resolvable<PolicyTarget>;

  /**
   * What happens to the OU when it is removed from the stack or replaced.
   *
   * @default RemovalPolicy.RETAIN - see {@link ORGANIZATIONAL_UNIT_DEFAULTS}
   */
  removalPolicy?: RemovalPolicy;
}

/**
 * The build output of an {@link IOrganizationalUnitBuilder}.
 */
export interface OrganizationalUnitBuilderResult {
  /** The `AWS::Organizations::OrganizationalUnit` construct. */
  organizationalUnit: CfnOrganizationalUnit;
  /**
   * The OU as a policy target: its ID, from the resource's `Ref`. Pass it,
   * through a `ref`, to a policy builder's `attachTo` or to a child OU's
   * `parent`.
   */
  target: PolicyTarget;
}

/**
 * A fluent builder for an AWS Organizations organizational unit (OU).
 *
 * Wraps the {@link CfnOrganizationalUnit} L1 construct; CDK ships no
 * Organizations L2. The result's `target` lets policies and child OUs refer to
 * the OU by `ref`. Retained by default; see
 * {@link ORGANIZATIONAL_UNIT_DEFAULTS}. Deploy from the management account.
 *
 * @see https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_ous.html
 *
 * @example
 * ```ts
 * compose(
 *   {
 *     sites: createOrganizationalUnitBuilder().name("Sites").parent(target.root("r-ab12")),
 *     sitesBaseline: createServiceControlPolicyBuilder()
 *       .name("SitesBaseline")
 *       .addStatements([denyLeaveOrganization])
 *       .attachTo([ref("sites", (r: OrganizationalUnitBuilderResult) => r.target)]),
 *   },
 *   { sites: [], sitesBaseline: ["sites"] },
 * );
 * ```
 */
export type IOrganizationalUnitBuilder = ITaggedBuilder<
  OrganizationalUnitBuilderProps,
  OrganizationalUnitBuilder
>;

class OrganizationalUnitBuilder implements Lifecycle<OrganizationalUnitBuilderResult> {
  props: Partial<OrganizationalUnitBuilderProps> = {};

  build(
    scope: Construct,
    id: string,
    context: Record<string, object> = {},
  ): OrganizationalUnitBuilderResult {
    const label = `OrganizationalUnitBuilder "${id}"`;
    const { name, parent, removalPolicy } = { ...ORGANIZATIONAL_UNIT_DEFAULTS, ...this.props };

    if (name === undefined) throw new Error(`${label}: name(...) must be set.`);
    validateOrganizationalUnitName(name);

    if (parent === undefined) {
      throw new Error(
        `${label}: parent(...) must be set, to target.root(...), target.ou(...) ` +
          `or a ref to another organizational unit's target.`,
      );
    }
    const parentId = resolve(parent, context);
    validateOrganizationalUnitParentId(parentId);

    const organizationalUnit = new CfnOrganizationalUnit(scope, id, { name, parentId });
    if (removalPolicy) organizationalUnit.applyRemovalPolicy(removalPolicy);

    // `Ref`, not `attrId`: AWS recommends Ref for a child OU's ParentId.
    return { organizationalUnit, target: organizationalUnit.ref as PolicyTarget };
  }
}

/**
 * Creates a new {@link IOrganizationalUnitBuilder} for an AWS Organizations
 * organizational unit.
 */
export function createOrganizationalUnitBuilder(): IOrganizationalUnitBuilder {
  return taggedBuilder<OrganizationalUnitBuilderProps, OrganizationalUnitBuilder>(
    OrganizationalUnitBuilder,
  );
}
