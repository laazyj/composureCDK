import type { CfnPolicy } from "aws-cdk-lib/aws-organizations";
import type { PolicyDocument, PolicyStatement } from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";
import { COPY_STATE, type Lifecycle, type Resolvable } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import type { StatementBuilder } from "@composurecdk/iam";
import { PolicyEnvelope } from "./policy-envelope.js";
import { toPolicyDocument } from "./policy-statements.js";
import { toResourceControlPolicyStatement } from "./rcp-checks.js";
import type { PolicyTarget } from "./target.js";

/**
 * Configuration properties for the resource control policy builder.
 */
export interface ResourceControlPolicyBuilderProps {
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
 * The build output of an {@link IResourceControlPolicyBuilder}.
 */
export interface ResourceControlPolicyBuilderResult {
  /** The `AWS::Organizations::Policy` construct. */
  policy: CfnPolicy;
  /** The policy document, which is the policy's `Content`. */
  document: PolicyDocument;
}

/**
 * A fluent builder for an AWS Organizations resource control policy (RCP).
 *
 * An RCP limits what can be done to the resources in member accounts,
 * whoever is asking. It wraps the {@link CfnPolicy} L1 construct with `Type`
 * fixed to `RESOURCE_CONTROL_POLICY`.
 *
 * Statements are IAM statements, from `@composurecdk/iam`'s
 * `createStatementBuilder()` or plain CDK `PolicyStatement`s, but RCPs accept
 * [less of the language](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_rcps_syntax.html)
 * than SCPs do. Leave the principal out: the builder adds the
 * `"Principal": "*"` every RCP statement needs. Mistakes AWS would otherwise
 * reject at deploy fail at synth instead; the package README lists the checks.
 *
 * RCPs apply only to
 * [the services AWS lists](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_rcps.html#rcp-supported-services).
 * The builder doesn't check a statement's actions against that list.
 *
 * Deploy from the organization's management account, or a delegated
 * administrator for policy management, with the RCP policy type already
 * enabled on the root.
 *
 * @example
 * ```ts
 * createResourceControlPolicyBuilder()
 *   .name("RequireTls")
 *   .addStatements([
 *     createStatementBuilder()
 *       .sid("DenyInsecureTransport")
 *       .deny()
 *       .actions(["s3:*"])
 *       .resources(["*"])
 *       .conditions({ BoolIfExists: { "aws:SecureTransport": "false" } }),
 *   ])
 *   .attachTo([target.ou("ou-ab12-cdef3456")])
 *   .build(stack, "RequireTls");
 * ```
 */
export type IResourceControlPolicyBuilder = ITaggedBuilder<
  ResourceControlPolicyBuilderProps,
  ResourceControlPolicyBuilder
>;

class ResourceControlPolicyBuilder implements Lifecycle<ResourceControlPolicyBuilderResult> {
  props: Partial<ResourceControlPolicyBuilderProps> = {};
  readonly #statements: (PolicyStatement | StatementBuilder)[] = [];
  readonly #exceptPrincipals: string[] = [];
  readonly #envelope = new PolicyEnvelope();

  /**
   * Append `Deny` statements to the policy. Statement builders are built, and
   * every statement is checked, during {@link build}.
   */
  addStatements(statements: (PolicyStatement | StatementBuilder)[]): this {
    this.#statements.push(...statements);
    return this;
  }

  /**
   * Exempt IAM principals from every statement in the policy, by adding
   * `ArnNotLike: { "aws:PrincipalArn": [...] }` to each.
   *
   * Name the account in each pattern. An RCP also applies to principals
   * outside the organization, so `arn:aws:iam::*:role/Admin` exempts a role
   * of that name in any AWS account.
   *
   * It is not for AWS services that call with their own service principal.
   * To exempt those, add
   * `BoolIfExists: { "aws:PrincipalIsAWSService": "false" }` to the
   * statement's conditions.
   *
   * @param arnPatterns - IAM ARN patterns, e.g.
   *   `"arn:aws:iam::111122223333:role/BreakGlass"`; wildcards are allowed.
   * @see https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_condition-keys.html#condition-keys-principalarn
   * @see https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_condition-keys.html#condition-keys-principalisawsservice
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
   * with no targets fails the build: a detached RCP deploys and does nothing,
   * which is almost always a mistake.
   */
  detached(): this {
    this.#envelope.detach();
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: ResourceControlPolicyBuilder): void {
    target.#statements.push(...this.#statements);
    target.#exceptPrincipals.push(...this.#exceptPrincipals);
    this.#envelope.copyInto(target.#envelope);
  }

  build(
    scope: Construct,
    id: string,
    context: Record<string, object> = {},
  ): ResourceControlPolicyBuilderResult {
    const label = `ResourceControlPolicyBuilder "${id}"`;
    const document = toPolicyDocument(label, this.#statements, (statement) =>
      toResourceControlPolicyStatement(label, statement, this.#exceptPrincipals),
    );
    const policy = this.#envelope.build(scope, id, context, {
      label,
      name: this.props.name,
      description: this.props.description,
      type: "RESOURCE_CONTROL_POLICY",
      content: document,
      plural: "resource control policies",
      parts: "statements",
    });

    return { policy, document };
  }
}

/**
 * Creates a new {@link IResourceControlPolicyBuilder} for an AWS
 * Organizations resource control policy.
 */
export function createResourceControlPolicyBuilder(): IResourceControlPolicyBuilder {
  return taggedBuilder<ResourceControlPolicyBuilderProps, ResourceControlPolicyBuilder>(
    ResourceControlPolicyBuilder,
  );
}
