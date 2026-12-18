import { CfnResource, DefaultStackSynthesizer, Stack, Stage } from "aws-cdk-lib";
import { type IConstruct } from "constructs";
import { contextQualifier } from "../cdk-bootstrap-grants.js";

/** The resource types a permissions boundary applies to, as CDK's own Stack boundary has them. */
const BOUNDED_TYPES: ReadonlySet<string> = new Set(["AWS::IAM::Role", "AWS::IAM::User"]);

/** Configuration for {@link permissionsBoundaryPolicy}. */
export interface PermissionsBoundaryPolicyConfig {
  /**
   * The name of the customer-managed policy to use as the boundary, in the
   * stack's own account. It may contain the placeholders
   * `PermissionsBoundary.fromName` accepts, each filled in per stack:
   * `${Qualifier}`, `${AWS::AccountId}`, `${AWS::Region}` and `${AWS::Partition}`.
   *
   * @example "cdk-${Qualifier}-permissions-boundary-${AWS::AccountId}-${AWS::Region}"
   */
  readonly name: string;

  /**
   * Scopes to leave alone: a stack deployed some other way, such as with CLI
   * credentials, or a single role. Everything under each is skipped.
   *
   * @default - none
   */
  readonly exclude?: readonly IConstruct[];
}

const LABEL = "permissionsBoundaryPolicy";

/** A resource as `_toCloudFormation` renders it, once resolved. */
interface Rendered {
  Resources: Record<string, { Properties?: Record<string, unknown> }>;
}

/**
 * Whether `resource` will synthesise with a `PermissionsBoundary`, however it
 * was set: an L1 prop, a bare `CfnResource`'s `properties`, or a property
 * override, which is how CDK's own Stack boundary sets it. Only the rendered
 * resource shows all three, and `_toCloudFormation` is how CDK renders it for
 * the template; it is internal, but present on every aws-cdk-lib 2.x.
 */
function hasBoundary(resource: CfnResource): boolean {
  const { Resources } = Stack.of(resource).resolve(
    (resource as unknown as { _toCloudFormation(): Rendered })._toCloudFormation(),
  ) as Rendered;
  return Object.values(Resources).some((r) => r.Properties?.PermissionsBoundary !== undefined);
}

/**
 * The boundary's ARN for `stack`, with its placeholders filled in as
 * `PermissionsBoundary.fromName` fills them. An environment-agnostic stack's
 * account and region are tokens, which resolve to `Ref`s at deploy, where
 * `fromName` throws.
 */
function boundaryArn(stack: Stack, name: string): string {
  // The stack's own synthesizer first, as CDK reads it. `bootstrapQualifier`
  // arrived in aws-cdk-lib 2.54.0, so feature-detect it; below that, the
  // context is the only source.
  const { bootstrapQualifier } = stack.synthesizer as unknown as { bootstrapQualifier?: string };
  const qualifier =
    bootstrapQualifier ??
    contextQualifier(stack, LABEL) ??
    DefaultStackSynthesizer.DEFAULT_QUALIFIER;
  return `arn:\${AWS::Partition}:iam::\${AWS::AccountId}:policy/${name}`
    .replaceAll("${Qualifier}", qualifier)
    .replaceAll("${AWS::Partition}", stack.partition)
    .replaceAll("${AWS::AccountId}", stack.account)
    .replaceAll("${AWS::Region}", stack.region);
}

/**
 * Why the policy cannot bound `node` in time, or `undefined` if it can. A
 * nested Stage synthesises before the policy's own Stage validates, and CDK
 * hashes a nested stack's template for its asset before validation, so a
 * boundary added there would never deploy.
 */
function tooLate(node: IConstruct, ownStage: Stage | undefined): string | undefined {
  const stage = Stage.of(node);
  if (stage !== undefined && stage !== ownStage) {
    return (
      `It is in Stage "${stage.node.path}", which synthesises before ${LABEL} runs: ` +
      "call the policy on that Stage as well"
    );
  }
  const stack = Stack.of(node);
  if (stack.nestedStackParent !== undefined) {
    return (
      `It is in nested stack "${stack.node.path}", whose template CDK hashes before ` +
      `${LABEL} runs, so a boundary added then would never deploy: apply one with ` +
      "aws-iam's PermissionsBoundary.of(nestedStack), or set one on the role"
    );
  }
  return undefined;
}

/**
 * Gives every IAM role and user under `scope` a permissions boundary, and
 * fails synth on any it cannot reach in time.
 *
 * CDK's own boundary — `permissionsBoundary` on a `Stack` or `Stage` — is an
 * Aspect, and so misses the roles CDK creates after Aspects have run: the
 * `CustomResourceProvider` roles behind `crossRegionReferences`, which it adds
 * while resolving references. This policy runs as construct validation, which
 * comes after that, so it reaches those roles too.
 *
 * A role or user that already has a boundary, however it was set, keeps it.
 * Every other role and user under `scope` that is not in `exclude` gets the
 * named policy as its boundary.
 *
 * Synth fails instead on a role or user without a boundary in a nested
 * `Stage` or a `NestedStack`, which the policy cannot change in time; the
 * error says what to do.
 *
 * Call it once on any scope, before `app.synth()`; constructs added afterwards
 * are still covered.
 *
 * @param scope - Any construct; the policy applies to its whole subtree.
 * @param config - The boundary's name, and scopes to leave alone.
 * @throws when `name` is empty.
 *
 * @example
 * ```ts
 * // The boundary `cdk bootstrap --example-permissions-boundary` creates.
 * permissionsBoundaryPolicy(app, {
 *   name: "cdk-${Qualifier}-permissions-boundary-${AWS::AccountId}-${AWS::Region}",
 * });
 * ```
 */
export function permissionsBoundaryPolicy(
  scope: IConstruct,
  config: PermissionsBoundaryPolicyConfig,
): void {
  const { name, exclude = [] } = config;
  if (name === "") throw new Error(`${LABEL}: name must not be empty.`);
  const excluded = new Set<IConstruct>(exclude);

  scope.node.addValidation({
    validate(): string[] {
      const ownStage = Stage.isStage(scope) ? scope : Stage.of(scope);
      const errors: string[] = [];

      for (const node of scope.node.findAll()) {
        if (!CfnResource.isCfnResource(node) || !BOUNDED_TYPES.has(node.cfnResourceType)) continue;
        if (node.node.scopes.some((s) => excluded.has(s)) || hasBoundary(node)) continue;

        const reason = tooLate(node, ownStage);
        if (reason !== undefined) {
          errors.push(
            `${node.node.path}: ${node.cfnResourceType} has no permissions boundary. ` +
              `${reason}, or pass it in exclude.`,
          );
          continue;
        }

        node.addPropertyOverride("PermissionsBoundary", boundaryArn(Stack.of(node), name));
      }
      return errors;
    },
  });
}
