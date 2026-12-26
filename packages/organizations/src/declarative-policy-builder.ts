import type { CfnPolicy } from "aws-cdk-lib/aws-organizations";
import type { Construct } from "constructs";
import { COPY_STATE, type Lifecycle, type Resolvable, resolve } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import {
  type DeclarativePolicyContent,
  isDeclarativePolicyContent,
} from "./declarative/content.js";
import { PolicyEnvelope } from "./policy-envelope.js";
import type { PolicyTarget } from "./target.js";

/**
 * Configuration properties for the declarative policy builder.
 */
export interface DeclarativePolicyBuilderProps {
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
  /**
   * What the policy sets, from a `declarative.*` function, or a `ref` that
   * produces one. It also decides the policy's `Type`. A policy has one
   * content, so a second call replaces the first.
   *
   * @default - none; `build()` throws without one
   */
  content?: Resolvable<DeclarativePolicyContent>;
}

/**
 * The build output of an {@link IDeclarativePolicyBuilder}.
 */
export interface DeclarativePolicyBuilderResult {
  /** The `AWS::Organizations::Policy` construct. */
  policy: CfnPolicy;
}

/**
 * A fluent builder for an AWS Organizations declarative policy: every policy
 * type but service and resource control policies, which hold IAM statements.
 *
 * Wraps the {@link CfnPolicy} L1 construct, as CDK ships no Organizations L2.
 * The `declarative.*` functions write each type's content.
 *
 * Deploy from the organization's management account, or a delegated
 * administrator for policy management, with the content's policy type already
 * enabled on the root. Unlike a service control policy, a policy on the root
 * [reaches the management account](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies.html)
 * too.
 *
 * @example
 * ```ts
 * createDeclarativePolicyBuilder()
 *   .name("S3BlockPublic")
 *   .content(declarative.s3({ blockPublicAccess: "all" }))
 *   .attachTo([target.ou("ou-ab12-cdef3456")])
 *   .build(stack, "S3BlockPublic");
 * ```
 */
export type IDeclarativePolicyBuilder = ITaggedBuilder<
  DeclarativePolicyBuilderProps,
  DeclarativePolicyBuilder
>;

class DeclarativePolicyBuilder implements Lifecycle<DeclarativePolicyBuilderResult> {
  props: Partial<DeclarativePolicyBuilderProps> = {};
  readonly #envelope = new PolicyEnvelope();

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
   * with no targets fails the build: a detached policy deploys and does
   * nothing, which is almost always a mistake.
   */
  detached(): this {
    this.#envelope.detach();
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: DeclarativePolicyBuilder): void {
    this.#envelope.copyInto(target.#envelope);
  }

  build(
    scope: Construct,
    id: string,
    context: Record<string, object> = {},
  ): DeclarativePolicyBuilderResult {
    const label = `DeclarativePolicyBuilder "${id}"`;
    if (this.props.content === undefined) {
      throw new Error(
        `${label}: content(...) must be set. Pass it a declarative.* value, ` +
          `such as declarative.s3({ blockPublicAccess: "all" }).`,
      );
    }
    const content: unknown = resolve(this.props.content, context);
    if (!isDeclarativePolicyContent(content)) {
      throw new Error(
        `${label}: content(...) was given a value that no declarative.* function made. ` +
          `To write the policy document yourself, use declarative.raw(type, document).`,
      );
    }

    const policy = this.#envelope.build(scope, id, context, {
      label,
      name: this.props.name,
      description: this.props.description,
      type: content.type,
      content: content.document,
      plural: `${content.type} policies`,
      parts: "settings",
    });
    return { policy };
  }
}

/**
 * Creates a new {@link IDeclarativePolicyBuilder} for an AWS Organizations
 * declarative policy.
 */
export function createDeclarativePolicyBuilder(): IDeclarativePolicyBuilder {
  return taggedBuilder<DeclarativePolicyBuilderProps, DeclarativePolicyBuilder>(
    DeclarativePolicyBuilder,
  );
}
