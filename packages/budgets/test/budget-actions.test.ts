import { describe, it, expect } from "vitest";
import type { Stack } from "aws-cdk-lib";
import { Annotations, Match, Template } from "aws-cdk-lib/assertions";
import { Group, ManagedPolicy, Role, ServicePrincipal, User } from "aws-cdk-lib/aws-iam";
import { CfnBudget } from "aws-cdk-lib/aws-budgets";
import { CfnOrganizationalUnit, CfnPolicy } from "aws-cdk-lib/aws-organizations";
import { Topic } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";
import { buildFixture, newStack } from "@composurecdk/cdk-testing";
import { compose, ref } from "@composurecdk/core";
import { assertCopyPreservesState } from "@composurecdk/core/testing";
import type {
  BudgetActionDefinition,
  BudgetActionEntry,
  BudgetScpActionDefinition,
  BudgetSsmActionDefinition,
} from "../src/actions.js";
import { createBudgetBuilder } from "../src/budget-builder.js";
import { email } from "../src/email.js";

const OU = "ou-ab12-cdef3456";
const ACCOUNT = "123456789012";
const SUBSCRIBERS = { emails: [email("ops@example.com")] };

function entry(definition: BudgetActionDefinition, extra: Partial<BudgetActionEntry> = {}) {
  return {
    notificationType: "ACTUAL",
    threshold: 100,
    approvalModel: "AUTOMATIC",
    subscribers: SUBSCRIBERS,
    definition,
    ...extra,
  } satisfies BudgetActionEntry;
}

const SCP: BudgetScpActionDefinition = {
  type: "APPLY_SCP_POLICY",
  policy: "p-abcd1234",
  targets: [OU],
};

const STOP_EC2: BudgetSsmActionDefinition = {
  type: "RUN_SSM_DOCUMENTS",
  subtype: "STOP_EC2_INSTANCES",
  region: "eu-west-2",
  instanceIds: ["i-0123456789abcdef0"],
};

function detachedScp(scope: Construct, props: { targetIds?: string[]; type?: string } = {}) {
  return new CfnPolicy(scope, "Freeze", {
    name: "Freeze",
    type: props.type ?? "SERVICE_CONTROL_POLICY",
    content: { Version: "2012-10-17", Statement: [] },
    targetIds: props.targetIds,
  });
}

const build = buildFixture(() => createBudgetBuilder().limit({ amount: 150 }), "Ceiling");

/** Builds a budget with one action, `freeze`. Pass functions to create what the action needs in the stack. */
function buildWith(
  definition: BudgetActionDefinition | ((stack: Stack) => BudgetActionDefinition),
  extra: Partial<BudgetActionEntry> | ((stack: Stack) => Partial<BudgetActionEntry>) = {},
) {
  return build((b, stack) =>
    b.addAction(
      "freeze",
      entry(
        typeof definition === "function" ? definition(stack) : definition,
        typeof extra === "function" ? extra(stack) : extra,
      ),
    ),
  );
}

describe("BudgetBuilder actions", () => {
  describe("the action", () => {
    it("creates one BudgetsAction per addAction, named after the budget by Ref", () => {
      const { result, template } = buildWith(SCP);

      template.resourceCountIs("AWS::Budgets::BudgetsAction", 1);
      template.hasResourceProperties("AWS::Budgets::BudgetsAction", {
        BudgetName: { Ref: Match.stringLikeRegexp("^Ceiling") },
        ActionType: "APPLY_SCP_POLICY",
        ApprovalModel: "AUTOMATIC",
        NotificationType: "ACTUAL",
        ActionThreshold: { Type: "PERCENTAGE", Value: 100 },
        Subscribers: [{ Address: "ops@example.com", Type: "EMAIL" }],
        ExecutionRoleArn: {
          "Fn::GetAtt": [Match.stringLikeRegexp("^CeilingFreezeActionRole"), "Arn"],
        },
      });
      expect(Object.keys(result.actions)).toEqual(["freeze"]);
      expect(result.actions.freeze.role).toBeDefined();
    });

    it("keys construct ids by the action key", () => {
      const { stack, result } = buildWith(SCP);

      expect(result.actions.freeze.action.node.id).toBe("CeilingFreezeAction");
      expect(result.actions.freeze.role?.node.id).toBe("CeilingFreezeActionRole");
      expect(stack.node.tryFindChild("CeilingFreezeAction")).toBeDefined();
    });

    it("passes an absolute threshold, forecast trigger and manual approval through", () => {
      const { template } = buildWith(SCP, {
        notificationType: "FORECASTED",
        threshold: 120,
        thresholdType: "ABSOLUTE_VALUE",
        approvalModel: "MANUAL",
      });

      template.hasResourceProperties("AWS::Budgets::BudgetsAction", {
        ApprovalModel: "MANUAL",
        NotificationType: "FORECASTED",
        ActionThreshold: { Type: "ABSOLUTE_VALUE", Value: 120 },
      });
    });

    it("returns {} when there are no actions", () => {
      const result = createBudgetBuilder().limit({ amount: 1 }).build(newStack(), "B");
      expect(result.actions).toEqual({});
    });

    it("rejects an empty key, and keys that would share a construct id", () => {
      const builder = createBudgetBuilder().addAction("freeze", entry(SCP));
      expect(() => builder.addAction("freeze", entry(SCP))).toThrow(/share a construct id/);
      expect(() => builder.addAction("Freeze", entry(SCP))).toThrow(/share a construct id/);
      expect(() => builder.addAction("", entry(SCP))).toThrow(/non-empty key/);
    });
  });

  describe("subscribers", () => {
    it("grants Budgets publish on an SNS subscriber", () => {
      const { template } = buildWith(SCP, (stack) => ({
        subscribers: { sns: new Topic(stack, "Alerts") },
      }));

      template.hasResourceProperties("AWS::Budgets::BudgetsAction", {
        Subscribers: [{ Address: { Ref: Match.stringLikeRegexp("^Alerts") }, Type: "SNS" }],
      });
      template.hasResourceProperties("AWS::SNS::TopicPolicy", {
        PolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Action: "SNS:Publish",
              Principal: { Service: "budgets.amazonaws.com" },
            }),
          ]),
        }),
      });
    });

    it("throws without a subscriber", () => {
      expect(() => buildWith(SCP, { subscribers: {} })).toThrow(/at least one subscriber/);
    });

    it("throws with more than ten email subscribers", () => {
      const emails = Array.from({ length: 11 }, (_, i) => email(`ops${String(i)}@example.com`));
      expect(() => buildWith(SCP, { subscribers: { emails } })).toThrow(/at most 10/);
    });
  });

  describe("execution role", () => {
    it("trusts budgets.amazonaws.com from this account only", () => {
      const { template } = buildWith(SCP);

      template.hasResourceProperties("AWS::IAM::Role", {
        AssumeRolePolicyDocument: {
          Statement: [
            Match.objectLike({
              Principal: { Service: "budgets.amazonaws.com" },
              Condition: {
                StringEquals: { "aws:SourceAccount": { Ref: "AWS::AccountId" } },
                ArnLike: { "aws:SourceArn": Match.anyValue() },
              },
            }),
          ],
        },
      });
    });

    it("uses a supplied role and creates none", () => {
      const { result, template } = buildWith(SCP, (stack) => ({
        executionRole: new Role(stack, "Mine", {
          assumedBy: new ServicePrincipal("budgets.amazonaws.com"),
        }),
      }));

      expect(result.actions.freeze.role).toBeUndefined();
      template.resourceCountIs("AWS::IAM::Role", 1);
      template.hasResourceProperties("AWS::Budgets::BudgetsAction", {
        ExecutionRoleArn: { "Fn::GetAtt": [Match.stringLikeRegexp("^Mine"), "Arn"] },
      });
    });

    it("resolves a role passed by ref", () => {
      const stack = newStack();
      compose(
        {
          role: {
            build: (scope, id) => ({
              role: new Role(scope, id, {
                assumedBy: new ServicePrincipal("budgets.amazonaws.com"),
              }),
            }),
          },
          budget: createBudgetBuilder()
            .limit({ amount: 1 })
            .addAction(
              "freeze",
              entry(SCP, { executionRole: ref("role", (r: { role: Role }) => r.role) }),
            ),
        },
        { role: [], budget: ["role"] },
      ).build(stack, "Sys");

      Template.fromStack(stack).resourceCountIs("AWS::IAM::Role", 1);
    });
  });

  describe("APPLY_SCP_POLICY", () => {
    it("scopes AttachPolicy and DetachPolicy to the policy and its targets", () => {
      const { template } = buildWith({ ...SCP, targets: [OU, ACCOUNT] });

      template.hasResourceProperties("AWS::Budgets::BudgetsAction", {
        Definition: { ScpActionDefinition: { PolicyId: "p-abcd1234", TargetIds: [OU, ACCOUNT] } },
      });
      const statement = inlineStatements(template)[0];
      expect(statement.Action).toEqual([
        "organizations:AttachPolicy",
        "organizations:DetachPolicy",
      ]);
      const resources = JSON.stringify(statement.Resource);
      expect(resources).toContain(":organizations::*:policy/o-*/service_control_policy/p-abcd1234");
      expect(resources).toContain(`:organizations::*:ou/o-*/${OU}`);
      expect(resources).toContain(`:organizations::*:account/o-*/${ACCOUNT}`);
    });

    it("takes a detached CfnPolicy, by its Id and Arn", () => {
      const { template } = buildWith((stack) => ({ ...SCP, policy: detachedScp(stack) }));

      template.hasResourceProperties("AWS::Budgets::BudgetsAction", {
        Definition: {
          ScpActionDefinition: {
            PolicyId: { "Fn::GetAtt": [Match.stringLikeRegexp("^Freeze"), "Id"] },
          },
        },
      });
      expect(inlineStatements(template)[0].Resource).toContainEqual({
        "Fn::GetAtt": [expect.stringMatching(/^Freeze/), "Arn"],
      });
    });

    it("rejects a policy CloudFormation attaches", () => {
      expect(() =>
        buildWith((stack) => ({ ...SCP, policy: detachedScp(stack, { targetIds: [OU] }) })),
      ).toThrow(/attached to targets in CloudFormation/);
    });

    it("rejects a construct that is not an Organizations policy", () => {
      const notAPolicy = (stack: Stack) =>
        new CfnBudget(stack, "Other", {
          budget: { budgetType: "COST", timeUnit: "MONTHLY" },
        }) as unknown as CfnPolicy;
      expect(() => buildWith((stack) => ({ ...SCP, policy: notAPolicy(stack) }))).toThrow(
        /AWS::Organizations::Policy construct or a policy ID/,
      );
    });

    it("takes a policy and a target from siblings by ref", () => {
      const stack = newStack();
      compose(
        {
          ou: {
            build: (scope, id) => ({
              ou: new CfnOrganizationalUnit(scope, id, { name: "Sandbox", parentId: "r-ab12" }),
            }),
          },
          freeze: { build: (scope) => ({ policy: detachedScp(scope) }) },
          budget: createBudgetBuilder()
            .limit({ amount: 1 })
            .addAction(
              "freeze",
              entry({
                ...SCP,
                policy: ref("freeze", (r: { policy: CfnPolicy }) => r.policy),
                targets: [ref("ou", (r: { ou: CfnOrganizationalUnit }) => r.ou.attrId)],
              }),
            ),
        },
        { ou: [], freeze: [], budget: ["ou", "freeze"] },
      ).build(stack, "Sys");

      const template = Template.fromStack(stack);
      template.hasResourceProperties("AWS::Budgets::BudgetsAction", {
        Definition: {
          ScpActionDefinition: {
            TargetIds: [{ "Fn::GetAtt": [Match.stringLikeRegexp("ou"), "Id"] }],
          },
        },
      });
      // The target's kind is unknown at synth, so its ARN wildcards the resource type.
      expect(JSON.stringify(inlineStatements(template)[0].Resource)).toContain(
        ":organizations::*:*/o-*/",
      );
    });

    it("rejects a policy that is not an SCP", () => {
      expect(() =>
        buildWith((stack) => ({ ...SCP, policy: detachedScp(stack, { type: "TAG_POLICY" }) })),
      ).toThrow(/TAG_POLICY/);
    });

    it("rejects a malformed policy ID or target", () => {
      expect(() => buildWith({ ...SCP, policy: "p-x" })).toThrow(/SCP PolicyId/);
      expect(() => buildWith({ ...SCP, targets: ["ou-nope"] })).toThrow(/SCP target ID/);
    });

    it("rejects no targets or more than 100", () => {
      expect(() => buildWith({ ...SCP, targets: [] })).toThrow(/1 to 100/);
      const many = Array.from({ length: 101 }, (_, i) => String(100000000000 + i));
      expect(() => buildWith({ ...SCP, targets: many })).toThrow(/1 to 100/);
    });

    it("warns when an action targets the organization root", () => {
      const { stack } = buildWith({ ...SCP, targets: ["r-ab12"] });

      Annotations.fromStack(stack).hasWarning(
        "*",
        Match.stringLikeRegexp("organization root \\(r-ab12\\)"),
      );
    });

    it("does not warn for OU and account targets", () => {
      const { stack } = buildWith(SCP);
      Annotations.fromStack(stack).hasNoWarning("*", Match.stringLikeRegexp("organization root"));
    });
  });

  describe("APPLY_IAM_POLICY", () => {
    it("attaches by name, and scopes the role to those principals and that policy", () => {
      const { template } = buildWith((stack) => ({
        type: "APPLY_IAM_POLICY",
        policy: ManagedPolicy.fromAwsManagedPolicyName("AWSDenyAll"),
        roles: [Role.fromRoleName(stack, "Dev", "dev")],
        groups: [Group.fromGroupName(stack, "Devs", "devs")],
        users: [User.fromUserName(stack, "Alice", "alice")],
      }));

      template.hasResourceProperties("AWS::Budgets::BudgetsAction", {
        ActionType: "APPLY_IAM_POLICY",
        Definition: {
          IamActionDefinition: {
            PolicyArn: Match.anyValue(),
            Roles: ["dev"],
            Groups: ["devs"],
            Users: ["alice"],
          },
        },
      });
      const statements = inlineStatements(template);
      expect(statements.map((s) => s.Action)).toEqual([
        ["iam:AttachRolePolicy", "iam:DetachRolePolicy"],
        ["iam:AttachGroupPolicy", "iam:DetachGroupPolicy"],
        ["iam:AttachUserPolicy", "iam:DetachUserPolicy"],
      ]);
      for (const s of statements) {
        expect(Object.keys(s.Condition as object)).toEqual(["ArnEquals"]);
        expect(s.Condition).toHaveProperty(["ArnEquals", "iam:PolicyARN"]);
      }
    });

    it("takes a policy ARN", () => {
      const arn = "arn:aws:iam::123456789012:policy/DenyLaunch";
      const { template } = buildWith((stack) => ({
        type: "APPLY_IAM_POLICY",
        policy: arn,
        roles: [Role.fromRoleName(stack, "R", "r")],
      }));

      template.hasResourceProperties("AWS::Budgets::BudgetsAction", {
        Definition: { IamActionDefinition: { PolicyArn: arn, Roles: ["r"] } },
      });
    });

    it("rejects a malformed ARN, and no principals", () => {
      expect(() =>
        buildWith((stack) => ({
          type: "APPLY_IAM_POLICY",
          policy: "DenyLaunch",
          roles: [Role.fromRoleName(stack, "R", "r")],
        })),
      ).toThrow(/IAM PolicyArn/);
      expect(() =>
        buildWith({ type: "APPLY_IAM_POLICY", policy: "arn:aws:iam::aws:policy/AWSDenyAll" }),
      ).toThrow(/at least one role, group or user/);
    });
  });

  describe("RUN_SSM_DOCUMENTS", () => {
    it("stops EC2 instances, scoped to those instances, that Region's documents and calls via SSM", () => {
      const { template } = buildWith(STOP_EC2);

      template.hasResourceProperties("AWS::Budgets::BudgetsAction", {
        ActionType: "RUN_SSM_DOCUMENTS",
        Definition: {
          SsmActionDefinition: {
            Subtype: "STOP_EC2_INSTANCES",
            Region: "eu-west-2",
            InstanceIds: ["i-0123456789abcdef0"],
          },
        },
      });
      const [automation, scoped, describe] = inlineStatements(template);
      expect(automation.Action).toBe("ssm:StartAutomationExecution");
      const docs = JSON.stringify(automation.Resource);
      expect(docs).toContain(":ssm:eu-west-2:*:document/AWS-StopEC2Instance");
      expect(docs).toContain(":ssm:eu-west-2:*:automation-definition/AWS-StartEC2Instance:*");
      expect(docs).not.toContain("Rds");
      expect(scoped.Action).toEqual(["ec2:StopInstances", "ec2:StartInstances"]);
      const instances = JSON.stringify(scoped.Resource);
      expect(instances).toContain(":ec2:eu-west-2:");
      expect(instances).toContain(":instance/i-0123456789abcdef0");
      const viaSsm = { "ForAnyValue:StringEquals": { "aws:CalledVia": ["ssm.amazonaws.com"] } };
      expect(scoped.Condition).toEqual(viaSsm);
      expect(describe.Action).toBe("ec2:DescribeInstanceStatus");
      expect(describe.Condition).toEqual(viaSsm);
    });

    it("stops RDS instances by identifier", () => {
      const { template } = buildWith({
        ...STOP_EC2,
        subtype: "STOP_RDS_INSTANCES",
        instanceIds: ["reporting"],
      });

      const [automation, scoped, describe] = inlineStatements(template);
      expect(JSON.stringify(automation.Resource)).toContain("document/AWS-StopRdsInstance");
      expect(scoped.Action).toEqual(["rds:StopDBInstance", "rds:StartDBInstance"]);
      expect(JSON.stringify(scoped.Resource)).toContain(":db:reporting");
      expect(describe.Action).toBe("rds:DescribeDBInstances");
    });

    it("rejects a malformed region and an empty instance list", () => {
      expect(() => buildWith({ ...STOP_EC2, region: "london" })).toThrow(/SSM Region/);
      expect(() => buildWith({ ...STOP_EC2, instanceIds: [] })).toThrow(/1 to 100/);
    });
  });

  describe("[COPY_STATE]", () => {
    it("copies actions", () => {
      assertCopyPreservesState({
        factory: () => createBudgetBuilder().limit({ amount: 1 }),
        configure: (b) => {
          b.addAction("freeze", entry(SCP));
        },
        mutate: (b) => {
          b.addAction("later", entry(SCP));
        },
        build: (b) => b.build(newStack(), "B"),
        inspect: (result) => Object.keys(result.actions),
      });
    });
  });
});

interface Statement {
  Action: unknown;
  Resource: unknown;
  Condition?: unknown;
}

function inlineStatements(template: Template): Statement[] {
  const roles = template.findResources("AWS::IAM::Role");
  const [role] = Object.values(roles) as {
    Properties: { Policies: { PolicyDocument: { Statement: Statement[] } }[] };
  }[];
  return role.Properties.Policies[0].PolicyDocument.Statement;
}
