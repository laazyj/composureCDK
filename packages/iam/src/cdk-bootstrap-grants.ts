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
 * library does not keep its own copy of CDK's bootstrap naming.
 */
const ROLE_ARN_TEMPLATES: Record<CdkBootstrapRole, string> = {
  deploy: DefaultStackSynthesizer.DEFAULT_DEPLOY_ROLE_ARN,
  "file-publishing": DefaultStackSynthesizer.DEFAULT_FILE_ASSET_PUBLISHING_ROLE_ARN,
  "image-publishing": DefaultStackSynthesizer.DEFAULT_IMAGE_ASSET_PUBLISHING_ROLE_ARN,
  lookup: DefaultStackSynthesizer.DEFAULT_LOOKUP_ROLE_ARN,
};

/** Options for {@link cdkBootstrapGrants.assume}. */
export interface CdkBootstrapAssumeOptions {
  /**
   * The accounts whose bootstrap roles may be assumed. List them to deploy
   * beyond the grantee's own account, such as from a pipeline account.
   *
   * @default the account of the grantee's stack
   */
  readonly accounts?: readonly string[];

  /**
   * The regions whose bootstrap roles may be assumed. List every region the
   * app deploys to.
   *
   * @default the region of the grantee's stack
   */
  readonly regions?: readonly string[];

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
function checkValue(name: string, value: string): void {
  if (!Token.isUnresolved(value) && (value === "" || /[*?]/.test(value))) {
    throw new Error(
      `${LABEL}: ${name} must be named without a wildcard (got "${value}"). ` +
        "List every value the CI job needs instead.",
    );
  }
}

/** Rejects an empty list, and checks each value in it. */
function checkValues(name: string, values: readonly string[] | undefined): void {
  if (values === undefined) return;
  if (values.length === 0) {
    throw new Error(`${LABEL}: ${name} must not be empty; omit it to use the default.`);
  }
  for (const value of values) checkValue(name, value);
}

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

/**
 * Consumer-side grants on the roles `cdk bootstrap` creates. Pass one to a
 * grantee builder's `grant(...)`. See ADR-0013.
 *
 * @example
 * ```ts
 * // Deploys from main.
 * createRoleBuilder()
 *   .assumedBy(mainPrincipal)
 *   .grant(cdkBootstrapGrants.assume(["deploy", "file-publishing", "lookup"]));
 *
 * // Runs a pull request's template-only `cdk diff`, and can change nothing.
 * createRoleBuilder()
 *   .assumedBy(pullRequestPrincipal)
 *   .grant(cdkBootstrapGrants.assume(["lookup"]));
 * ```
 */
export const cdkBootstrapGrants = {
  /**
   * `sts:AssumeRole` on the named bootstrap roles, one exact ARN for each
   * role, account and region. Widening beyond the grantee's own account and
   * region is an explicit `accounts` or `regions` list; a wildcard throws.
   *
   * @param roles - The bootstrap roles the job uses; at least one.
   * @throws when `roles`, `accounts` or `regions` is empty, when a value
   *   contains a wildcard, or, once applied, when the grantee's principal is not a
   *   construct.
   */
  assume(
    roles: readonly CdkBootstrapRole[],
    options: CdkBootstrapAssumeOptions = {},
  ): Grant<IGrantable> {
    if (roles.length === 0) {
      throw new Error(`${LABEL}: name at least one bootstrap role.`);
    }
    checkValues("accounts", options.accounts);
    checkValues("regions", options.regions);
    if (options.qualifier !== undefined) checkValue("qualifier", options.qualifier);
    const uniqueRoles = unique(roles);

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
          options.qualifier ??
          (stack.node.tryGetContext(BOOTSTRAP_QUALIFIER_CONTEXT) as string | undefined) ??
          DefaultStackSynthesizer.DEFAULT_QUALIFIER;

        const resources = unique(options.accounts ?? [stack.account]).flatMap((account) =>
          unique(options.regions ?? [stack.region]).flatMap((region) =>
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
