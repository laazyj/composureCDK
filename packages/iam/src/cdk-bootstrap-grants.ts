import { BOOTSTRAP_QUALIFIER_CONTEXT, DefaultStackSynthesizer, Stack, Token } from "aws-cdk-lib";
import { Grant as IamGrant, type IGrantable } from "aws-cdk-lib/aws-iam";
import { Construct } from "constructs";
import type { Grant } from "@composurecdk/core";

/**
 * A role `cdk bootstrap` creates that a CI job may assume. `cfn-exec` is left
 * out: CloudFormation assumes it, not the caller.
 *
 * - `deploy`: creates and executes change sets (`cdk deploy`, and a
 *   change-set `cdk diff`).
 * - `file-publishing`: uploads file assets to the bootstrap bucket.
 * - `image-publishing`: pushes container image assets to the bootstrap
 *   repository.
 * - `lookup`: read-only. Context lookups, and the deployed template a
 *   template-only `cdk diff` reads.
 */
export type CdkBootstrapRole = "deploy" | "file-publishing" | "image-publishing" | "lookup";

/**
 * Each role's ARN template, as `DefaultStackSynthesizer` defines it, so the
 * library does not keep its own copy of CDK's bootstrap naming. CDK types each
 * template as its literal, so `satisfies` checks every label against the role
 * name in its template: a swapped pair fails to compile.
 */
const ROLE_ARN_TEMPLATES = {
  deploy: DefaultStackSynthesizer.DEFAULT_DEPLOY_ROLE_ARN,
  "file-publishing": DefaultStackSynthesizer.DEFAULT_FILE_ASSET_PUBLISHING_ROLE_ARN,
  "image-publishing": DefaultStackSynthesizer.DEFAULT_IMAGE_ASSET_PUBLISHING_ROLE_ARN,
  lookup: DefaultStackSynthesizer.DEFAULT_LOOKUP_ROLE_ARN,
} satisfies { [R in CdkBootstrapRole]: `${string}-${R}-role-${string}` };

/** Options for {@link cdkBootstrapGrants.assume}. */
export interface CdkBootstrapAssumeOptions {
  /**
   * The accounts whose bootstrap roles may be assumed. List them to deploy
   * beyond the grantee's own account, such as from a pipeline account. The list
   * replaces the default: include the grantee's own account if CI deploys there
   * too.
   *
   * @default the account of the grantee's stack
   */
  readonly accounts?: readonly string[];

  /**
   * The regions whose bootstrap roles may be assumed: every region the app
   * deploys to. Required, because the CI role's stack is in one region and the
   * app often deploys to more.
   */
  readonly regions: readonly string[];

  /**
   * The bootstrap qualifier (`cdk bootstrap --qualifier`).
   *
   * @default the app's `@aws-cdk/core:bootstrapQualifier` context, otherwise
   *   `hnb659fds`. A qualifier set on a stack's own synthesizer is not read:
   *   the grantee's stack usually isn't the one CI deploys, so name it here.
   */
  readonly qualifier?: string;
}

const LABEL = "cdkBootstrapGrants.assume";

/** Rejects an empty value, and any IAM wildcard in a literal one. */
function checkValue(name: string, value: string, label = LABEL): void {
  if (!Token.isUnresolved(value) && (value === "" || /[*?]/.test(value))) {
    throw new Error(
      `${label}: ${name} must be named without a wildcard (got "${value}"). ` +
        "List every value the CI job needs instead.",
    );
  }
}

/** Rejects a missing or empty list, and checks each value in it. */
function checkValues(name: string, values: readonly string[] | undefined, optional = false): void {
  if (values === undefined && optional) return;
  if (values === undefined || values.length === 0) {
    throw new Error(`${LABEL}: ${name} must not be empty.`);
  }
  for (const value of values) checkValue(name, value);
}

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

/**
 * The app's bootstrap-qualifier context, checked as an explicit qualifier is.
 * `label` names the caller in an error.
 */
export function contextQualifier(stack: Stack, label = LABEL): string | undefined {
  const value: unknown = stack.node.tryGetContext(BOOTSTRAP_QUALIFIER_CONTEXT);
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new Error(
      `${label}: the ${BOOTSTRAP_QUALIFIER_CONTEXT} context must be a quoted string (got ${typeof value}).`,
    );
  }
  checkValue("qualifier", value, label);
  return value;
}

/**
 * Consumer-side grants on the roles `cdk bootstrap` creates. Pass one to a
 * grantee builder's `grant(...)`. See ADR-0013.
 *
 * @example
 * ```ts
 * const regions = ["eu-west-2", "us-east-1"];
 *
 * // Deploys from main.
 * createRoleBuilder()
 *   .assumedBy(mainPrincipal)
 *   .grant(cdkBootstrapGrants.assume(["deploy", "file-publishing", "lookup"], { regions }));
 *
 * // Runs a pull request's template-only `cdk diff`, and can change nothing.
 * createRoleBuilder()
 *   .assumedBy(pullRequestPrincipal)
 *   .grant(cdkBootstrapGrants.assume(["lookup"], { regions }));
 * ```
 */
export const cdkBootstrapGrants = {
  /**
   * `sts:AssumeRole` on the named bootstrap roles, one exact ARN for each
   * role, account and region. Reaching beyond the grantee's own account is an
   * explicit `accounts` list; a wildcard throws.
   *
   * @param roles - The bootstrap roles the job uses; at least one.
   * @throws when `roles` or `regions` is missing or empty, `accounts` is empty, or a value contains
   *   a wildcard; once applied, when the grantee's principal is not a construct,
   *   or, with no `qualifier` given, the bootstrap-qualifier context is not a
   *   string or contains a wildcard.
   */
  assume(
    roles: readonly CdkBootstrapRole[],
    options: CdkBootstrapAssumeOptions,
  ): Grant<IGrantable> {
    if (roles.length === 0) {
      throw new Error(`${LABEL}: name at least one bootstrap role.`);
    }
    checkValues("accounts", options.accounts, true);
    checkValues("regions", options.regions);
    const { qualifier: explicitQualifier } = options;
    if (explicitQualifier !== undefined) checkValue("qualifier", explicitQualifier);
    const uniqueRoles = unique(roles);
    const uniqueAccounts = options.accounts && unique(options.accounts);
    const uniqueRegions = unique(options.regions);

    // A plain Grant rather than grantVia: there is no resource to resolve, only
    // the grantee's own stack.
    return {
      applyTo(grantee) {
        const scope = grantee.grantPrincipal;
        if (!Construct.isConstruct(scope)) {
          throw new Error(`${LABEL}: the grantee's principal must be a construct, such as a role.`);
        }
        const stack = Stack.of(scope);
        const qualifier =
          explicitQualifier ?? contextQualifier(stack) ?? DefaultStackSynthesizer.DEFAULT_QUALIFIER;

        const resources = (uniqueAccounts ?? [stack.account]).flatMap((account) =>
          uniqueRegions.flatMap((region) =>
            uniqueRoles.map((role) =>
              ROLE_ARN_TEMPLATES[role]
                .replaceAll("${Qualifier}", qualifier)
                .replaceAll("${AWS::Partition}", stack.partition)
                .replaceAll("${AWS::AccountId}", account)
                .replaceAll("${AWS::Region}", region),
            ),
          ),
        );

        IamGrant.addToPrincipal({ grantee, actions: ["sts:AssumeRole"], resourceArns: resources });
      },
    };
  },
};
