import { Stack, Token } from "aws-cdk-lib";
import type { PolicyDocument } from "aws-cdk-lib/aws-iam";
import { CfnPolicy } from "aws-cdk-lib/aws-organizations";
import type { Construct, IConstruct, IValidation } from "constructs";
import { type Resolvable, resolve } from "@composurecdk/core";
import { validatePolicyDescription, validatePolicyName } from "./policy-constraints.js";
import { quotasFor } from "./policy-types.js";
import { type PolicyTarget, validatePolicyTargetId } from "./target.js";

/** What a builder gives {@link PolicyEnvelope.build} to put in the envelope. */
export interface PolicySpec {
  /** Names the builder in error messages. */
  readonly label: string;
  readonly name: string | undefined;
  readonly description: string | undefined;
  /** The policy's `Type`. */
  readonly type: string;
  /** The policy's `Content`: a `PolicyDocument`, or a plain JSON object. */
  readonly content: object;
  /** What the size error calls policies of this type, e.g. `"service control policies"`. */
  readonly plural: string;
  /** What the size error says to split across policies, e.g. `"statements"`. */
  readonly parts: string;
}

/**
 * Everything about an Organizations policy but its content: the name,
 * description, targets and size are handled alike for every type.
 *
 * Each policy builder holds one and forwards its `attachTo()` and
 * `detached()` to it. It is not a base class, because `Builder()` finds a
 * builder's methods on its own prototype only: an inherited `attachTo()`
 * would silently become a prop setter.
 */
export class PolicyEnvelope {
  readonly #targets: Resolvable<PolicyTarget>[] = [];
  #detached = false;

  attachTo(targets: Resolvable<PolicyTarget>[]): void {
    this.#targets.push(...targets);
  }

  detach(): void {
    this.#detached = true;
  }

  /** Copies the targets and detachment onto `target`, for a builder's `[COPY_STATE]` hook (ADR-0005). */
  copyInto(target: PolicyEnvelope): void {
    target.#targets.push(...this.#targets);
    target.#detached = this.#detached;
  }

  /**
   * Creates the policy, once its name, description and targets are checked.
   *
   * @throws If the name is missing, the name, description or a target is
   * invalid, or the policy has no targets and was not detached on purpose.
   */
  build(
    scope: Construct,
    id: string,
    context: Record<string, object>,
    spec: PolicySpec,
  ): CfnPolicy {
    const { label, name, description, type, content } = spec;
    if (name === undefined) throw new Error(`${label}: name(...) must be set.`);
    validatePolicyName(name);
    if (description !== undefined) validatePolicyDescription(description);

    const targetIds = this.#targets.map((t) => resolve(t, context));
    targetIds.forEach(validatePolicyTargetId);
    if (this.#detached && targetIds.length > 0) {
      throw new Error(`${label}: detached() and attachTo(...) cannot both be set.`);
    }
    if (!this.#detached && targetIds.length === 0) {
      throw new Error(
        `${label}: the policy has no targets, so it would deploy and do nothing. ` +
          `Attach it with attachTo(...), or call detached() if that is intended.`,
      );
    }

    const policy = new CfnPolicy(scope, id, {
      name,
      description,
      type,
      content,
      targetIds: targetIds.length > 0 ? targetIds : undefined,
    });

    const quotas = quotasFor(type);
    if (quotas !== undefined) {
      policy.node.addValidation(sizeQuotaValidation(policy, spec, quotas.maxCharacters));
    }
    return policy;
  }
}

/**
 * Checks the content against its type's size quota when the app synthesises,
 * so statements added to a returned document after `build()` are counted too.
 * The content is measured as CloudFormation sends it: resolved (so merged,
 * where it is a `PolicyDocument` and `@aws-cdk/aws-iam:minimizePolicies` is
 * on) and minified. Content holding a token cannot be measured at synth, so
 * it is skipped (ADR-0010 rule 6).
 */
function sizeQuotaValidation(
  scope: IConstruct,
  { content, plural, parts }: PolicySpec,
  maxCharacters: number,
): IValidation {
  return {
    validate: () => {
      // A PolicyDocument is itself a token to CDK, so its JSON is searched instead.
      const json: unknown = (content as Partial<PolicyDocument>).toJSON?.() ?? content;
      if (holdsToken(json)) return [];
      const length = JSON.stringify(Stack.of(scope).resolve(content)).length;
      if (length <= maxCharacters) return [];
      return [
        `The policy document is ${String(length)} characters; ${plural} ` +
          `allow at most ${String(maxCharacters)}. Split the ${parts} across more than one policy. ` +
          `See https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies.html.`,
      ];
    },
  };
}

/**
 * Whether a JSON value holds a token anywhere. `JSON.stringify` can't tell: it
 * writes a token held as an object, number or list as ordinary text.
 */
function holdsToken(value: unknown): boolean {
  // The second test finds a list token that a PolicyStatement rendered as one string.
  if (Token.isUnresolved(value) || Token.isUnresolved([value])) return true;
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).some(([key, entry]) => holdsToken(key) || holdsToken(entry));
}
