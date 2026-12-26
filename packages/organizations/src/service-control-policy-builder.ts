import type { CfnPolicy } from "aws-cdk-lib/aws-organizations";
import { PolicyDocument, type PolicyStatement } from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";
import { COPY_STATE, type Lifecycle, type Resolvable } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import { isStatementBuilder, type StatementBuilder } from "@composurecdk/iam";
import { PolicyEnvelope } from "./policy-envelope.js";
import { toServiceControlPolicyStatement } from "./scp-checks.js";
import type { PolicyTarget } from "./target.js";

/**
 * Configuration properties for the service control policy builder.
 */
export interface ServiceControlPolicyBuilderProps {
  /**
   * The policy's name, shown in the Organizations console.
   *
   * @default - none; `build()` throws without one
   */
  name?: string;
  /**
   * What the policy is for.
   *
   * @default - no description
   */
  description?: string;
}

/**
 * The build output of an {@link IServiceControlPolicyBuilder}.
 */
export interface ServiceControlPolicyBuilderResult {
  /** The `AWS::Organizations::Policy` construct. */
  policy: CfnPolicy;
  /** The policy document, which is the policy's `Content`. */
  document: PolicyDocument;
}

/**
 * A fluent builder for an AWS Organizations service control policy (SCP).
 *
 * Wraps the {@link CfnPolicy} L1 construct — CDK ships no Organizations L2 —
 * with `Type` fixed to `SERVICE_CONTROL_POLICY`. Statements are IAM
 * statements, from `@composurecdk/iam`'s `createStatementBuilder()` or plain
 * CDK `PolicyStatement`s. Mistakes AWS would otherwise reject at deploy fail
 * at synth instead; the package README lists the checks.
 *
 * Deploy from the organization's management account, or a delegated
 * administrator for policy management, with the SCP policy type already
 * enabled on the root.
 *
 * @example
 * ```ts
 * createServiceControlPolicyBuilder()
 *   .name("DenyLeavingOrg")
 *   .addStatements([
 *     createStatementBuilder()
 *       .sid("DenyLeaveOrg")
 *       .deny()
 *       .actions(["organizations:LeaveOrganization"])
 *       .resources(["*"]),
 *   ])
 *   .attachTo([target.root("r-ab12")])
 *   .build(stack, "DenyLeavingOrg");
 * ```
 */
export type IServiceControlPolicyBuilder = ITaggedBuilder<
  ServiceControlPolicyBuilderProps,
  ServiceControlPolicyBuilder
>;

class ServiceControlPolicyBuilder implements Lifecycle<ServiceControlPolicyBuilderResult> {
  props: Partial<ServiceControlPolicyBuilderProps> = {};
  readonly #statements: (PolicyStatement | StatementBuilder)[] = [];
  readonly #exceptPrincipals: string[] = [];
  readonly #envelope = new PolicyEnvelope();

  /**
   * Append statements to the policy. Statement builders are built during
   * {@link build}, so their wildcard-resource guard runs then.
   */
  addStatements(statements: (PolicyStatement | StatementBuilder)[]): this {
    this.#statements.push(...statements);
    return this;
  }

  /**
   * Exempt principals from every `Deny` statement in the policy, by adding
   * `ArnNotLike: { "aws:PrincipalArn": [...] }` to each. Use it for
   * break-glass and pipeline roles. `Allow` statements are left alone.
   *
   * @param arnPatterns - IAM ARN patterns; wildcards are allowed, e.g.
   *   `"arn:aws:iam::*:role/OrganizationAccountAccessRole"`.
   * @see https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps_syntax.html
   */
  exceptPrincipals(arnPatterns: string[]): this {
    this.#exceptPrincipals.push(...arnPatterns);
    return this;
  }

  /**
   * Attach the policy to roots, OUs or accounts — the policy's `TargetIds`.
   * Build each target with {@link target}, or pass a `ref` to a sibling that
   * produces one. Repeated calls add to the list.
   */
  attachTo(targets: Resolvable<PolicyTarget>[]): this {
    this.#envelope.attachTo(targets);
    return this;
  }

  /**
   * Create the policy without attaching it anywhere. Without this, a policy
   * with no targets fails the build: a detached SCP deploys and does nothing,
   * which is almost always a mistake.
   */
  detached(): this {
    this.#envelope.detach();
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: ServiceControlPolicyBuilder): void {
    target.#statements.push(...this.#statements);
    target.#exceptPrincipals.push(...this.#exceptPrincipals);
    this.#envelope.copyInto(target.#envelope);
  }

  build(
    scope: Construct,
    id: string,
    context: Record<string, object> = {},
  ): ServiceControlPolicyBuilderResult {
    const label = `ServiceControlPolicyBuilder "${id}"`;
    if (this.#statements.length === 0) {
      throw new Error(`${label}: the policy has no statements. Add some with addStatements(...).`);
    }

    const document = new PolicyDocument({
      statements: this.#statements.map((s) =>
        toServiceControlPolicyStatement(
          isStatementBuilder(s) ? s.build() : s,
          this.#exceptPrincipals,
        ),
      ),
    });
    const policy = this.#envelope.build(scope, id, context, {
      label,
      name: this.props.name,
      description: this.props.description,
      type: "SERVICE_CONTROL_POLICY",
      content: document,
      plural: "service control policies",
      parts: "statements",
    });

    return { policy, document };
  }
}

/**
 * Creates a new {@link IServiceControlPolicyBuilder} for an AWS
 * Organizations service control policy.
 */
export function createServiceControlPolicyBuilder(): IServiceControlPolicyBuilder {
  return taggedBuilder<ServiceControlPolicyBuilderProps, ServiceControlPolicyBuilder>(
    ServiceControlPolicyBuilder,
  );
}
