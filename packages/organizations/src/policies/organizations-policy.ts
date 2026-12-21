import { Aspects, CfnResource, Stack, Token } from "aws-cdk-lib";
import { type IConstruct } from "constructs";
import { SERVICE_CONTROL_POLICY_QUOTAS } from "../scp-checks.js";
import { isRootId } from "../target.js";
import { warn } from "./warn.js";

const POLICY_TYPE = "AWS::Organizations::Policy";
const BUDGETS_ACTION_TYPE = "AWS::Budgets::BudgetsAction";

/**
 * The warning ids `warn` mode annotates with, one per check. Pass one to
 * `Annotations.of(construct).acknowledgeWarning(...)` to accept a known case.
 */
export const ORGANIZATIONS_POLICY_WARNINGS = {
  rootAttachment: "@composurecdk/organizations:root-attachment",
  attachmentQuota: "@composurecdk/organizations:attachment-quota",
  duplicateName: "@composurecdk/organizations:duplicate-name",
} as const;

/**
 * What a check does when it finds something.
 *
 * - `throw` — fail synth, listing every finding with its construct path.
 * - `warn` — annotate each construct involved and carry on.
 * - `off` — skip the check.
 */
export type OrganizationsCheckMode = "throw" | "warn" | "off";

/** Configuration for {@link organizationsPolicy}. */
export interface OrganizationsPolicyConfig {
  /**
   * A policy attached to the organization root, or a budget action that
   * attaches its SCP there.
   *
   * @default "throw"
   */
  readonly rootAttachments?: OrganizationsCheckMode;

  /**
   * Policies that may be attached to the root. A policy matches by its
   * `Type`, such as `"AISERVICES_OPT_OUT_POLICY"`, or its `Name`. A budget
   * action matches by its SCP's name, when that SCP is in the same stack.
   *
   * @default - none
   */
  readonly allowAtRoot?: {
    readonly types?: readonly string[];
    readonly names?: readonly string[];
  };

  /**
   * More policies of one type attached to one root, OU or account than AWS
   * allows.
   *
   * @default "throw"
   */
  readonly attachmentQuotas?: OrganizationsCheckMode;

  /**
   * Two policies of one type with the same name in one account.
   *
   * @default "throw"
   */
  readonly duplicateNames?: OrganizationsCheckMode;
}

/**
 * The most policies of each type AWS allows on one root, OU or account,
 * counting only direct attachments, and the AWS-managed policy that takes a
 * slot on every target. Types missing here are not counted. The SCP figure
 * lives with the other SCP quotas.
 *
 * @see https://docs.aws.amazon.com/organizations/latest/userguide/orgs_reference_limits.html
 */
const ATTACHMENT_QUOTAS: Readonly<Record<string, { max: number; managed?: string }>> = {
  SERVICE_CONTROL_POLICY: {
    max: SERVICE_CONTROL_POLICY_QUOTAS.maxAttachmentsPerTarget,
    managed: "FullAWSAccess",
  },
  RESOURCE_CONTROL_POLICY: { max: 5, managed: "RCPFullAWSAccess" },
  DECLARATIVE_POLICY_EC2: { max: 10 },
  BACKUP_POLICY: { max: 10 },
  TAG_POLICY: { max: 10 },
  CHATBOT_POLICY: { max: 5 },
  AISERVICES_OPT_OUT_POLICY: { max: 5 },
  SECURITYHUB_POLICY: { max: 10 },
};

/** One construct that attaches a policy to targets. */
interface Attachment {
  /** The `AWS::Organizations::Policy`, or the budget action that attaches one. */
  readonly node: CfnResource;
  /** The policy attached, for counting each policy once per target. */
  readonly policy: unknown;
  readonly type: string | undefined;
  readonly name: string | undefined;
  /** The targets whose IDs are known at synth. */
  readonly targets: readonly string[];
}

type Properties = Record<string, unknown>;

/**
 * The resource's logical ID, and its properties as the template will hold them, resolved, so a
 * value set by an L1 prop, a bare `CfnResource`'s `properties` or a property
 * override is seen alike. `_toCloudFormation` is internal, but present on
 * every aws-cdk-lib 2.x; `permissionsBoundaryPolicy` in `@composurecdk/iam`
 * reads resources the same way.
 */
function render(resource: CfnResource): { logicalId: string; props: Properties } {
  const rendered = Stack.of(resource).resolve(
    (resource as unknown as { _toCloudFormation(): object })._toCloudFormation(),
  ) as { Resources: Record<string, { Properties?: Properties }> };
  const [[logicalId, { Properties: props = {} }]] = Object.entries(rendered.Resources) as [
    [string, { Properties?: Properties }],
  ];
  return { logicalId, props };
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && !Token.isUnresolved(value) ? value : undefined;
}

/** The IDs in a `TargetIds` that are known at synth; a `Ref` or import is skipped. */
function targetsIn(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(text).filter((t): t is string => t !== undefined))];
}

/** The logical ID a resolved `Ref` or `Fn::GetAtt` points at, if it is one. */
function referencedLogicalId(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { Ref: ref, "Fn::GetAtt": getAtt } = value as { Ref?: unknown; "Fn::GetAtt"?: unknown };
  return text(ref) ?? (Array.isArray(getAtt) ? text(getAtt[0]) : undefined);
}

/**
 * The attachments the resources make, policies first. A budget action's SCP
 * is matched to its `AWS::Organizations::Policy` where it references one in
 * the same stack, so it has that policy's name and counts as that policy.
 */
function attachmentsOf(resources: Iterable<CfnResource>): Attachment[] {
  const policies: Attachment[] = [];
  const actions: CfnResource[] = [];
  const byLogicalId = new Map<Stack, Map<string, Attachment>>();

  for (const node of resources) {
    if (node.cfnResourceType !== POLICY_TYPE) {
      actions.push(node);
      continue;
    }
    const { logicalId, props } = render(node);
    const policy: Attachment = {
      node,
      policy: node,
      type: text(props.Type),
      name: text(props.Name),
      targets: targetsIn(props.TargetIds),
    };
    policies.push(policy);
    entry(byLogicalId, Stack.of(node), () => new Map()).set(logicalId, policy);
  }

  const applied = actions.flatMap((node): Attachment[] => {
    const { Definition: definition } = render(node).props as {
      Definition?: { ScpActionDefinition?: { PolicyId?: unknown; TargetIds?: unknown } };
    };
    const scp = definition?.ScpActionDefinition;
    if (scp === undefined) return [];
    const logicalId = referencedLogicalId(scp.PolicyId);
    const policy =
      logicalId === undefined ? undefined : byLogicalId.get(Stack.of(node))?.get(logicalId);
    return [
      {
        node,
        policy: policy?.node ?? JSON.stringify(scp.PolicyId),
        type: "SERVICE_CONTROL_POLICY",
        name: policy?.name,
        targets: targetsIn(scp.TargetIds),
      },
    ];
  });

  return [...policies, ...applied];
}

/** A finding, and the constructs it is about. */
interface Finding {
  readonly nodes: readonly IConstruct[];
  readonly message: string;
}

function label(a: Attachment): string {
  if (a.type === undefined) return "an Organizations policy";
  return a.name === undefined ? `a ${a.type}` : `the ${a.type} "${a.name}"`;
}

function rootAttachments(
  attachments: readonly Attachment[],
  allow: OrganizationsPolicyConfig["allowAtRoot"] = {},
): Finding[] {
  const types = new Set(allow.types);
  const names = new Set(allow.names);
  return attachments.flatMap((a): Finding[] => {
    const roots = a.targets.filter(isRootId);
    if (roots.length === 0) return [];
    if (a.type !== undefined && types.has(a.type)) return [];
    if (a.name !== undefined && names.has(a.name)) return [];

    const what =
      a.node.cfnResourceType === POLICY_TYPE
        ? `${label(a)} is attached to the organization root (${roots.join(", ")})`
        : `the budget action attaches ${label(a)} to the organization root (${roots.join(", ")}) when it runs`;
    return [
      {
        nodes: [a.node],
        message:
          `${a.node.node.path}: ${what}. A policy on the root reaches every member account at once, ` +
          `so it can't be tried on a test OU first. Attach it to organizational units, or ` +
          `list it in allowAtRoot if the root is intended.`,
      },
    ];
  });
}

/** The entry for `key`, made by `create` the first time. */
function entry<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) map.set(key, (value = create()));
  return value;
}

function attachmentQuotas(attachments: readonly Attachment[]): Finding[] {
  interface Slots {
    readonly type: string;
    readonly target: string;
    /** Each policy attached, and the constructs that attach it. */
    readonly policies: Map<unknown, IConstruct[]>;
  }
  const slots = new Map<string, Slots>();
  for (const a of attachments) {
    const { type } = a;
    if (type === undefined || !(type in ATTACHMENT_QUOTAS)) continue;
    for (const target of a.targets) {
      const { policies } = entry(slots, `${type} ${target}`, (): Slots => ({
        type,
        target,
        policies: new Map(),
      }));
      entry(policies, a.policy, (): IConstruct[] => []).push(a.node);
    }
  }

  return [...slots.values()].flatMap(({ type, target, policies }): Finding[] => {
    const { max, managed } = ATTACHMENT_QUOTAS[type];
    if (policies.size + (managed === undefined ? 0 : 1) <= max) return [];
    const nodes = [...policies.values()].flat();
    return [
      {
        nodes,
        message:
          `${target} would have ${String(policies.size)} ${type} attachments from this app` +
          `${managed === undefined ? "" : `, plus ${managed}`}, and AWS allows at most ` +
          `${String(max)} on one target: ${nodes.map((n) => n.node.path).join(", ")}. ` +
          `Combine policies, or attach some to a parent OU, where inherited policies don't count.`,
      },
    ];
  });
}

/**
 * The account a policy's stack deploys to, or that stack's path when its
 * account is not known at synth: two environment-agnostic stacks may deploy
 * to different organizations.
 */
function accountOf(node: IConstruct): string {
  let stack = Stack.of(node);
  while (stack.nestedStackParent !== undefined) stack = stack.nestedStackParent;
  return Token.isUnresolved(stack.account)
    ? `stack ${stack.node.path}`
    : `account ${stack.account}`;
}

function duplicateNames(attachments: readonly Attachment[]): Finding[] {
  const named = new Map<
    string,
    { where: string; type: string; name: string; nodes: IConstruct[] }
  >();
  for (const { node, type, name } of attachments) {
    if (node.cfnResourceType !== POLICY_TYPE || type === undefined || name === undefined) continue;
    const where = accountOf(node);
    entry(named, `${where} ${type} ${name}`, () => ({ where, type, name, nodes: [] })).nodes.push(
      node,
    );
  }

  return [...named.values()].flatMap(({ where, type, name, nodes }): Finding[] => {
    if (nodes.length < 2) return [];
    return [
      {
        nodes,
        message:
          `${String(nodes.length)} ${type}s are named "${name}" in ${where}: ` +
          `${nodes.map((n) => n.node.path).join(", ")}. Organizations rejects a policy ` +
          `whose name is already in use, so all but the first to deploy fail.`,
      },
    ];
  });
}

/**
 * Fails synth on AWS Organizations policies attached to the organization
 * root, over AWS's attachment quotas, or sharing a name. No single builder
 * can check these rules, because they span every policy in the app:
 *
 * - **Root attachments.** A policy on the organization root reaches every
 *   member account at once, and AWS
 *   [strongly recommends](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps.html)
 *   testing an SCP on an OU before it goes there. A budget action that
 *   attaches an SCP to the root when it runs is checked too. `allowAtRoot`
 *   lists the policies meant for the root.
 * - **Attachment quotas.** Each root, OU and account takes a limited number
 *   of policies of each type, and `FullAWSAccess` and `RCPFullAWSAccess`
 *   take one slot each. A budget action's SCP counts where it would attach.
 * - **Duplicate names.** Two policies of one type with one name in one
 *   account: the second fails to deploy.
 *
 * Every check is on, and throws, unless configured otherwise. It reads
 * `AWS::Organizations::Policy` and `AWS::Budgets::BudgetsAction` resources
 * however they were made, so it covers policies from the builder, from the
 * L1, and from other libraries. It sees only this app: policies attached
 * outside it, and target IDs that are not known at synth, are not counted.
 *
 * Call it once on any scope, before `app.synth()`; constructs added
 * afterwards are still covered. Like any Aspect, it does not reach into a
 * nested `Stage`: call it on each Stage.
 *
 * @param scope - Any construct; the policy applies to its whole subtree.
 * @param config - Each check's mode, and the policies allowed at the root.
 *
 * @example
 * ```ts
 * organizationsPolicy(app, {
 *   allowAtRoot: { types: ["AISERVICES_OPT_OUT_POLICY"] },
 * });
 * ```
 */
export function organizationsPolicy(
  scope: IConstruct,
  config: OrganizationsPolicyConfig = {},
): void {
  const found = new Set<CfnResource>();

  Aspects.of(scope).add({
    visit(node: IConstruct): void {
      if (
        CfnResource.isCfnResource(node) &&
        (node.cfnResourceType === POLICY_TYPE || node.cfnResourceType === BUDGETS_ACTION_TYPE)
      ) {
        found.add(node);
      }
    },
  });

  // Validation rather than the visit itself, so every policy has been found,
  // and each is read as it will synthesise.
  scope.node.addValidation({
    validate(): string[] {
      const attachments = attachmentsOf(found);
      const checks: [OrganizationsCheckMode, string, () => Finding[]][] = [
        [
          config.rootAttachments ?? "throw",
          ORGANIZATIONS_POLICY_WARNINGS.rootAttachment,
          () => rootAttachments(attachments, config.allowAtRoot),
        ],
        [
          config.attachmentQuotas ?? "throw",
          ORGANIZATIONS_POLICY_WARNINGS.attachmentQuota,
          () => attachmentQuotas(attachments),
        ],
        [
          config.duplicateNames ?? "throw",
          ORGANIZATIONS_POLICY_WARNINGS.duplicateName,
          () => duplicateNames(attachments),
        ],
      ];

      const errors: string[] = [];
      for (const [mode, id, check] of checks) {
        if (mode === "off") continue;
        for (const { nodes, message } of check()) {
          if (mode === "throw") errors.push(message);
          else for (const node of nodes) warn(node, id, message);
        }
      }
      return errors;
    },
  });
}
