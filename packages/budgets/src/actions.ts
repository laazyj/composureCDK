import { Annotations, Aws, CfnResource, Token } from "aws-cdk-lib";
import { CfnBudgetsAction } from "aws-cdk-lib/aws-budgets";
import {
  type IGroup,
  type IManagedPolicy,
  type IRole,
  type IUser,
  PolicyDocument,
  PolicyStatement,
  Role,
  ServicePrincipal,
} from "aws-cdk-lib/aws-iam";
import { CfnPolicy } from "aws-cdk-lib/aws-organizations";
import type { ITopic } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";
import { resolve, type Resolvable } from "@composurecdk/core";
import { type StringConstraint, validateString } from "@composurecdk/cloudformation";
import {
  assertEmailSubscriberLimit,
  type NotificationType,
  type NotifySubscribers,
  resolveSubscribers,
} from "./notifications.js";

const ACTION_SOURCE =
  "https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-budgets-budgetsaction.html";

/** Per-list maximum for SCP targets, IAM principals of each kind and SSM instance IDs. */
const MAX_DEFINITION_ITEMS = 100;

/**
 * An action that applies a service control policy to accounts or
 * organizational units when the budget threshold is crossed: the standard
 * cost kill switch for a sandbox. `APPLY_SCP_POLICY` in CloudFormation.
 *
 * Only the organization's management account can apply SCPs, so the budget
 * must be deployed there.
 */
export interface BudgetScpActionDefinition {
  type: "APPLY_SCP_POLICY";
  /**
   * The SCP to attach: an `AWS::Organizations::Policy` construct, such as
   * `ref("freeze", (r) => r.policy)` to a sibling built by
   * `@composurecdk/organizations`, or the ID (`p-…`) of a policy managed
   * elsewhere. A policy construct must be a `SERVICE_CONTROL_POLICY` with no
   * targets of its own, or CloudFormation and the action would both own its
   * attachments.
   */
  policy: Resolvable<CfnPolicy | string>;
  /**
   * The accounts, organizational units or root to attach the policy to:
   * between 1 and 100. `target.ou(...)` and `target.account(...)` from
   * `@composurecdk/organizations` produce these.
   */
  targets: Resolvable<string>[];
}

/**
 * An action that attaches an IAM managed policy to roles, groups or users
 * when the budget threshold is crossed. `APPLY_IAM_POLICY` in CloudFormation.
 * At least one of `roles`, `groups` and `users` must be set.
 */
export interface BudgetIamPolicyActionDefinition {
  type: "APPLY_IAM_POLICY";
  /** The managed policy to attach, or its ARN. */
  policy: Resolvable<IManagedPolicy | string>;
  /**
   * Roles to attach the policy to, at most 100.
   *
   * @default - no roles
   */
  roles?: Resolvable<IRole>[];
  /**
   * Groups to attach the policy to, at most 100.
   *
   * @default - no groups
   */
  groups?: Resolvable<IGroup>[];
  /**
   * Users to attach the policy to, at most 100.
   *
   * @default - no users
   */
  users?: Resolvable<IUser>[];
}

/**
 * An action that stops EC2 or RDS instances through Systems Manager when the
 * budget threshold is crossed. `RUN_SSM_DOCUMENTS` in CloudFormation. The
 * instances must be in the budget's own account.
 */
export interface BudgetSsmActionDefinition {
  type: "RUN_SSM_DOCUMENTS";
  /** Which instances to stop. */
  subtype: "STOP_EC2_INSTANCES" | "STOP_RDS_INSTANCES";
  /** The Region the instances are in, e.g. `"eu-west-2"`. */
  region: string;
  /**
   * Between 1 and 100 instances: EC2 instance IDs (`i-…`) or RDS DB instance
   * identifiers.
   */
  instanceIds: Resolvable<string>[];
}

/**
 * What a budget action does when it runs. The `type` matches the action's
 * CloudFormation `ActionType`.
 */
export type BudgetActionDefinition =
  BudgetScpActionDefinition | BudgetIamPolicyActionDefinition | BudgetSsmActionDefinition;

/**
 * A budget action, accepted by {@link IBudgetBuilder.addAction}. The trigger
 * has the same shape as a {@link NotificationEntry}.
 *
 * @see https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-controls.html
 */
export interface BudgetActionEntry {
  /** Whether the action triggers on actual or forecasted spend. */
  notificationType: NotificationType;
  /**
   * Threshold value: a percentage of the budget limit when `thresholdType`
   * is `PERCENTAGE` (the default), or an absolute amount when it is
   * `ABSOLUTE_VALUE`.
   */
  threshold: number;
  /** @default "PERCENTAGE" */
  thresholdType?: "PERCENTAGE" | "ABSOLUTE_VALUE";
  /**
   * `AUTOMATIC` runs the action as soon as the threshold is crossed;
   * `MANUAL` notifies the subscribers and waits for someone to approve it.
   * There is no default: unattended changes and an approval nobody expected
   * are both costly surprises.
   */
  approvalModel: "AUTOMATIC" | "MANUAL";
  /**
   * Who is told when the action triggers or runs: up to one SNS topic and
   * up to ten email addresses, and at least one of them.
   */
  subscribers: NotifySubscribers;
  /** What the action does. */
  definition: BudgetActionDefinition;
  /**
   * The role AWS Budgets assumes to run and reverse the action. It must be
   * in the budget's account and trust `budgets.amazonaws.com`.
   *
   * @default - a role the builder creates, with only the permissions
   *   `definition` needs
   */
  executionRole?: Resolvable<IRole>;
}

/**
 * What the budget builder creates for one {@link BudgetActionEntry}.
 */
export interface BudgetActionResult {
  /** The `AWS::Budgets::BudgetsAction` construct. */
  action: CfnBudgetsAction;
  /**
   * The execution role the builder created for the action.
   *
   * @default - absent when the entry supplied its own `executionRole`
   */
  role?: Role;
}

// --- Constraints ---------------------------------------------------------

const SCP_POLICY_ID: StringConstraint = {
  name: "Budgets action SCP PolicyId",
  pattern: /^p-[0-9a-zA-Z_]{8,128}$/,
  allowed: '"p-" followed by 8 to 128 letters, digits or underscores',
  source:
    "https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-budgets-budgetsaction-scpactiondefinition.html",
};

// Copied from @composurecdk/organizations (src/target.ts), which this package
// does not depend on: the bodies of the root, OU and account ID formats.
const ROOT_BODY = "r-[0-9a-z]{4,32}";
const OU_BODY = "ou-[0-9a-z]{4,32}-[a-z0-9]{8,32}";
const ACCOUNT_BODY = "\\d{12}";
const ROOT_ID = new RegExp(`^${ROOT_BODY}$`);
const OU_ID = new RegExp(`^${OU_BODY}$`);

const SCP_TARGET_ID: StringConstraint = {
  name: "Budgets action SCP target ID",
  pattern: new RegExp(`^(?:${ROOT_BODY}|${OU_BODY}|${ACCOUNT_BODY})$`),
  allowed: 'a root ID ("r-…"), an organizational unit ID ("ou-…-…") or a 12-digit account ID',
  source: "https://docs.aws.amazon.com/organizations/latest/APIReference/API_AttachPolicy.html",
};

const IAM_POLICY_ARN: StringConstraint = {
  name: "Budgets action IAM PolicyArn",
  pattern:
    /^arn:aws(-eusc|-cn|-us-gov|-iso|-iso-[a-z])?:iam::(\d{12}|aws):policy(\/[\u0021-\u007F]+\/|\/)[\w+=,.@-]+$/,
  minLength: 25,
  maxLength: 684,
  allowed: "an IAM managed policy ARN",
  source:
    "https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-budgets-budgetsaction-iamactiondefinition.html",
};

const SSM_REGION: StringConstraint = {
  name: "Budgets action SSM Region",
  pattern: /^\w{2,4}-\w+(-\w+)?-\d$/,
  minLength: 9,
  maxLength: 20,
  allowed: 'a Region name such as "eu-west-2"',
  source:
    "https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-budgets-budgetsaction-ssmactiondefinition.html",
};

/** Validates the ID of the SCP a budget action applies. @throws on invalid input. */
export function validateScpPolicyId(value: string): void {
  validateString(value, SCP_POLICY_ID);
}

/** Validates an SCP budget action's target ID. @throws on invalid input. */
export function validateScpTargetId(value: string): void {
  validateString(value, SCP_TARGET_ID);
}

/** Validates the ARN of the policy an IAM budget action attaches. @throws on invalid input. */
export function validateIamPolicyArn(value: string): void {
  validateString(value, IAM_POLICY_ARN);
}

/** Validates the Region of an SSM budget action. @throws on invalid input. */
export function validateSsmRegion(value: string): void {
  validateString(value, SSM_REGION);
}

// --- Build ---------------------------------------------------------------

interface ResolvedDefinition {
  cfn: CfnBudgetsAction.DefinitionProperty;
  statements: PolicyStatement[];
  /** The organization roots an SCP action targets, which earn a warning. */
  rootTargets?: string[];
}

/**
 * Builds the `AWS::Budgets::BudgetsAction` for one entry, and its execution
 * role unless the entry supplies one. Returns the SNS topics it notifies, so
 * the caller can grant Budgets permission to publish to them.
 */
export function buildBudgetAction(
  scope: Construct,
  id: string,
  label: string,
  budgetName: string,
  entry: BudgetActionEntry,
  context: Record<string, object>,
): { result: BudgetActionResult; snsTopics: ITopic[] } {
  const resolved = resolveDefinition(entry.definition, label, context);

  assertEmailSubscriberLimit(entry.subscribers, label);
  const subscribers = resolveSubscribers(entry.subscribers, context);

  let role: Role | undefined;
  let executionRoleArn: string;
  if (entry.executionRole !== undefined) {
    executionRoleArn = resolve(entry.executionRole, context).roleArn;
  } else {
    role = new Role(scope, `${id}Role`, {
      assumedBy: new ServicePrincipal("budgets.amazonaws.com", {
        conditions: {
          StringEquals: { "aws:SourceAccount": Aws.ACCOUNT_ID },
          ArnLike: { "aws:SourceArn": `arn:${Aws.PARTITION}:budgets::${Aws.ACCOUNT_ID}:budget/*` },
        },
      }),
      description: `Lets AWS Budgets run and reverse the ${label} action.`,
      inlinePolicies: {
        BudgetAction: new PolicyDocument({ statements: resolved.statements }),
      },
    });
    executionRoleArn = role.roleArn;
  }

  const action = new CfnBudgetsAction(scope, id, {
    budgetName,
    actionType: entry.definition.type,
    approvalModel: entry.approvalModel,
    notificationType: entry.notificationType,
    actionThreshold: {
      type: entry.thresholdType ?? "PERCENTAGE",
      value: entry.threshold,
    },
    definition: resolved.cfn,
    executionRoleArn,
    subscribers: subscribers.cfn.map((s) => ({ address: s.address, type: s.subscriptionType })),
  });

  if (resolved.rootTargets?.length) warnOnRootTargets(action, label, resolved.rootTargets);

  return { result: role ? { action, role } : { action }, snsTopics: subscribers.snsTopics };
}

function resolveDefinition(
  definition: BudgetActionDefinition,
  label: string,
  context: Record<string, object>,
): ResolvedDefinition {
  switch (definition.type) {
    case "APPLY_SCP_POLICY":
      return resolveScpDefinition(definition, label, context);
    case "APPLY_IAM_POLICY":
      return resolveIamDefinition(definition, label, context);
    case "RUN_SSM_DOCUMENTS":
      return resolveSsmDefinition(definition, label, context);
  }
}

function resolveScpDefinition(
  definition: BudgetScpActionDefinition,
  label: string,
  context: Record<string, object>,
): ResolvedDefinition {
  const policy = resolve(definition.policy, context);
  let policyId: string;
  let policyArn: string;
  if (typeof policy === "string") {
    validateScpPolicyId(policy);
    policyId = policy;
    policyArn = organizationsArn(`policy/o-*/service_control_policy/${policy}`);
  } else {
    assertDetachedScp(policy, label);
    policyId = policy.attrId;
    policyArn = policy.attrArn;
  }

  const targetIds = definition.targets.map((t) => resolve(t, context));
  assertCount(targetIds.length, 1, `${label}: an SCP action's targets`);
  targetIds.forEach(validateScpTargetId);

  return {
    cfn: { scpActionDefinition: { policyId, targetIds } },
    statements: [
      new PolicyStatement({
        sid: "AttachAndDetachTheScp",
        actions: ["organizations:AttachPolicy", "organizations:DetachPolicy"],
        resources: [policyArn, ...targetIds.map(targetArn)],
      }),
    ],
    rootTargets: targetIds.filter((t) => ROOT_ID.test(t)),
  };
}

/**
 * The policy must be an SCP with no targets of its own. A policy CloudFormation
 * attaches would be detached by the action's reversal, and re-attached by the
 * next deploy: two owners for one attachment.
 */
function assertDetachedScp(policy: CfnPolicy, label: string): void {
  // A brand check, not instanceof: the ESM and CJS copies of aws-cdk-lib can
  // both load in one process (ADR-0011).
  if (
    !CfnResource.isCfnResource(policy) ||
    policy.cfnResourceType !== CfnPolicy.CFN_RESOURCE_TYPE_NAME
  ) {
    throw new Error(
      `${label}: an SCP action's policy must be an AWS::Organizations::Policy construct or a policy ID ("p-…").`,
    );
  }
  if (!Token.isUnresolved(policy.type) && policy.type !== "SERVICE_CONTROL_POLICY") {
    throw new Error(
      `${label}: policy ${policy.node.path} is a ${policy.type}; an SCP action applies a SERVICE_CONTROL_POLICY.`,
    );
  }
  const targets = policy.targetIds;
  if (targets !== undefined && (Token.isUnresolved(targets) || targets.length > 0)) {
    throw new Error(
      `${label}: policy ${policy.node.path} is attached to targets in CloudFormation, so the ` +
        `deployment and the action would both manage its attachments. Create it with no targets ` +
        `(detached() on @composurecdk/organizations' SCP builder).`,
    );
  }
}

function resolveIamDefinition(
  definition: BudgetIamPolicyActionDefinition,
  label: string,
  context: Record<string, object>,
): ResolvedDefinition {
  const policy = resolve(definition.policy, context);
  const policyArn = typeof policy === "string" ? policy : policy.managedPolicyArn;
  validateIamPolicyArn(policyArn);

  const roles = (definition.roles ?? []).map((r) => resolve(r, context));
  const groups = (definition.groups ?? []).map((g) => resolve(g, context));
  const users = (definition.users ?? []).map((u) => resolve(u, context));
  if (roles.length + groups.length + users.length === 0) {
    throw new Error(`${label}: an IAM policy action needs at least one role, group or user.`);
  }
  assertCount(roles.length, 0, `${label}: an IAM policy action's roles`);
  assertCount(groups.length, 0, `${label}: an IAM policy action's groups`);
  assertCount(users.length, 0, `${label}: an IAM policy action's users`);

  const principalArns = [
    ["Role", roles.map((r) => r.roleArn)],
    ["Group", groups.map((g) => g.groupArn)],
    ["User", users.map((u) => u.userArn)],
  ] as const;
  const statements = principalArns
    .filter(([, arns]) => arns.length > 0)
    .map(
      ([kind, arns]) =>
        new PolicyStatement({
          sid: `AttachAndDetachThePolicyOn${kind}s`,
          actions: [`iam:Attach${kind}Policy`, `iam:Detach${kind}Policy`],
          resources: arns,
          conditions: { ArnEquals: { "iam:PolicyARN": policyArn } },
        }),
    );

  return {
    cfn: {
      iamActionDefinition: {
        policyArn,
        ...(roles.length > 0 && { roles: roles.map((r) => r.roleName) }),
        ...(groups.length > 0 && { groups: groups.map((g) => g.groupName) }),
        ...(users.length > 0 && { users: users.map((u) => u.userName) }),
      },
    },
    statements,
  };
}

function resolveSsmDefinition(
  definition: BudgetSsmActionDefinition,
  label: string,
  context: Record<string, object>,
): ResolvedDefinition {
  validateSsmRegion(definition.region);
  const instanceIds = definition.instanceIds.map((i) => resolve(i, context));
  assertCount(instanceIds.length, 1, `${label}: an SSM action's instanceIds`);

  const { region, subtype } = definition;
  const ssm = SSM_SUBTYPES[subtype];
  // The automation runs with the execution role's credentials, so the instance
  // calls arrive via SSM: aws:CalledVia keeps the role from making them directly.
  const viaSsm = { "ForAnyValue:StringEquals": { "aws:CalledVia": ["ssm.amazonaws.com"] } };
  const arn = (resource: string): string => `arn:${Aws.PARTITION}:${resource}`;

  return {
    cfn: { ssmActionDefinition: { subtype, region, instanceIds } },
    statements: [
      new PolicyStatement({
        sid: "RunTheAutomation",
        actions: ["ssm:StartAutomationExecution"],
        resources: [
          ...ssm.documents.flatMap((doc) => [
            arn(`ssm:${region}:*:document/${doc}`),
            arn(`ssm:${region}:*:automation-definition/${doc}:*`),
          ]),
          arn(`ssm:${region}:${Aws.ACCOUNT_ID}:automation-execution/*`),
        ],
      }),
      new PolicyStatement({
        sid: `StopAndStartThe${ssm.service}Instances`,
        actions: [...ssm.stopAndStart],
        resources: instanceIds.map((i) => arn(ssm.instanceArn(region, i))),
        conditions: viaSsm,
      }),
      new PolicyStatement({
        sid: `Describe${ssm.service}Instances`,
        actions: [ssm.describe],
        resources: ["*"],
        conditions: viaSsm,
      }),
    ],
  };
}

/**
 * What each SSM subtype runs and touches, after AWS's managed policy
 * `AWSBudgetsActions_RolePolicyForResourceAdministrationWithSSM`, scoped to
 * the action's Region and instances. The Start documents and actions are
 * there so the action can be reversed.
 *
 * @see https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AWSBudgetsActions_RolePolicyForResourceAdministrationWithSSM.html
 */
const SSM_SUBTYPES = {
  STOP_EC2_INSTANCES: {
    service: "Ec2",
    documents: ["AWS-StopEC2Instance", "AWS-StartEC2Instance"],
    stopAndStart: ["ec2:StopInstances", "ec2:StartInstances"],
    // DescribeInstanceStatus has no resource-level permissions.
    describe: "ec2:DescribeInstanceStatus",
    instanceArn: (region: string, id: string) => `ec2:${region}:${Aws.ACCOUNT_ID}:instance/${id}`,
  },
  STOP_RDS_INSTANCES: {
    service: "Rds",
    documents: ["AWS-StopRdsInstance", "AWS-StartRdsInstance"],
    stopAndStart: ["rds:StopDBInstance", "rds:StartDBInstance"],
    describe: "rds:DescribeDBInstances",
    instanceArn: (region: string, id: string) => `rds:${region}:${Aws.ACCOUNT_ID}:db:${id}`,
  },
} as const satisfies Record<BudgetSsmActionDefinition["subtype"], unknown>;

/** Organizations ARNs name the management account and organization, neither known at synth; the IDs after them are globally unique. */
function organizationsArn(resource: string): string {
  return `arn:${Aws.PARTITION}:organizations::*:${resource}`;
}

function targetArn(targetId: string): string {
  if (Token.isUnresolved(targetId)) return organizationsArn(`*/o-*/${targetId}`);
  if (ROOT_ID.test(targetId)) return organizationsArn(`root/o-*/${targetId}`);
  if (OU_ID.test(targetId)) return organizationsArn(`ou/o-*/${targetId}`);
  return organizationsArn(`account/o-*/${targetId}`);
}

function assertCount(count: number, min: number, what: string): void {
  if (count < min || count > MAX_DEFINITION_ITEMS) {
    throw new Error(
      `${what} has ${String(count)} entries; AWS Budgets allows ${String(min)} to ${String(MAX_DEFINITION_ITEMS)}. See ${ACTION_SOURCE}.`,
    );
  }
}

function warnOnRootTargets(action: CfnBudgetsAction, label: string, roots: string[]): void {
  Annotations.of(action).addWarningV2(
    "@composurecdk/budgets:scp-action-root-target",
    `${label}: the action attaches its SCP to the organization root (${roots.join(", ")}), which ` +
      `reaches every member account at once. Target an OU or account instead, or acknowledge ` +
      `this warning if an organization-wide action is intended.`,
  );
}
