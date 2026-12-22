import { describe, expect, it } from "vitest";
import { App, CfnParameter, CfnResource, NestedStack, Stack, Stage } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { CfnOrganizationalUnit, CfnPolicy } from "aws-cdk-lib/aws-organizations";
import { type Construct } from "constructs";
import { TEST_ACCOUNT, testEnv, warnings, withAnnotationMethods } from "@composurecdk/cdk-testing";
import { createStatementBuilder } from "@composurecdk/iam";
import {
  ORGANIZATIONS_POLICY_WARNINGS,
  organizationsPolicy,
  type OrganizationsPolicyConfig,
} from "../src/policies/organizations-policy.js";
import { createServiceControlPolicyBuilder } from "../src/service-control-policy-builder.js";
import { target } from "../src/target.js";

const ROOT = "r-ab12";
const OU = "ou-ab12-cdef3456";
const ACCOUNT = TEST_ACCOUNT;

function tree(config?: OrganizationsPolicyConfig) {
  const app = new App();
  const stack = new Stack(app, "Org", { env: testEnv("us-east-1") });
  organizationsPolicy(app, config);
  return { app, stack };
}

/** A minimal policy of `type`, as an L1. */
function policy(
  scope: Construct,
  id: string,
  targetIds: string[] | undefined,
  type = "SERVICE_CONTROL_POLICY",
  name = id,
): CfnPolicy {
  return new CfnPolicy(scope, id, { name, type, content: {}, targetIds });
}

/**
 * A budget action that applies an SCP, as a bare `CfnResource`: the policy
 * reads the resource type, not the L1 class, and the L1 postdates this
 * package's aws-cdk-lib floor.
 */
function scpAction(scope: Construct, id: string, policyId: unknown, targetIds: string[]) {
  return new CfnResource(scope, id, {
    type: "AWS::Budgets::BudgetsAction",
    properties: {
      ActionType: "APPLY_SCP_POLICY",
      Definition: { ScpActionDefinition: { PolicyId: policyId, TargetIds: targetIds } },
    },
  });
}

/** The message synth fails with, or `""`. */
function synthError(app: App | Stage): string {
  try {
    app.synth({ force: true });
  } catch (error) {
    return (error as Error).message;
  }
  return "";
}

describe("organizationsPolicy — root attachments", () => {
  it("fails synth on a builder's policy attached to the root, naming its path", () => {
    const { app, stack } = tree();
    createServiceControlPolicyBuilder()
      .name("OrgBaseline")
      .addStatements([
        createStatementBuilder()
          .deny()
          .actions(["organizations:LeaveOrganization"])
          .resources(["*"]),
      ])
      .attachTo([target.root(ROOT)])
      .build(stack, "Baseline");

    expect(synthError(app)).toContain(
      'Org/Baseline: the SERVICE_CONTROL_POLICY "OrgBaseline" is attached to the organization root (r-ab12). ' +
        "A policy on the root reaches every member account at once, and the management account too " +
        "unless it is an SCP or RCP",
    );
  });

  it("fails synth through Template.fromStack, not only app.synth()", () => {
    const { stack } = tree();
    policy(stack, "Scp", [ROOT]);
    expect(() => Template.fromStack(stack)).toThrow("organization root");
  });

  it("passes a policy attached to OUs and accounts", () => {
    const { app, stack } = tree();
    policy(stack, "Scp", [OU, ACCOUNT]);
    expect(synthError(app)).toBe("");
  });

  it("sees a root target set by a property override", () => {
    const { app, stack } = tree();
    policy(stack, "Scp", [OU]).addPropertyOverride("TargetIds", [ROOT]);
    expect(synthError(app)).toContain("Org/Scp: the SERVICE_CONTROL_POLICY");
  });

  it("skips a target that is not known at synth", () => {
    const { app, stack } = tree();
    const param = new CfnParameter(stack, "Target");
    policy(stack, "Scp", [param.valueAsString]);
    expect(synthError(app)).toBe("");
  });

  it("allows a policy at the root by type or by name", () => {
    const { app, stack } = tree({
      allowAtRoot: { types: ["AISERVICES_OPT_OUT_POLICY"], names: ["KillSwitch"] },
    });
    policy(stack, "OptOut", [ROOT], "AISERVICES_OPT_OUT_POLICY");
    policy(stack, "KillSwitch", [ROOT]);
    policy(stack, "Other", [ROOT]);

    const message = synthError(app);
    expect(message).not.toContain("Org/OptOut");
    expect(message).not.toContain("Org/KillSwitch");
    expect(message).toContain('Org/Other: the SERVICE_CONTROL_POLICY "Other"');
  });

  it("describes a policy whose type or name is not known at synth", () => {
    const { app, stack } = tree({ allowAtRoot: { types: ["TAG_POLICY"], names: ["x"] } });
    const param = new CfnParameter(stack, "Name");
    policy(stack, "NoName", [ROOT], "SERVICE_CONTROL_POLICY", param.valueAsString);
    policy(stack, "NoType", [ROOT], param.valueAsString, "Named");

    const message = synthError(app);
    expect(message).toContain("Org/NoName: a SERVICE_CONTROL_POLICY is attached");
    expect(message).toContain("Org/NoType: an Organizations policy is attached");
  });

  it("checks a budget action that attaches its SCP to the root, by the SCP's name", () => {
    const { app, stack } = tree({ allowAtRoot: { names: ["Allowed"] } });
    const freeze = policy(stack, "Freeze", undefined);
    const allowed = policy(stack, "Allowed", undefined);
    scpAction(stack, "ByAttr", freeze.attrId, [ROOT]);
    scpAction(stack, "ByRef", freeze.ref, [OU, ROOT]);
    scpAction(stack, "AllowedAction", allowed.attrId, [ROOT]);

    const message = synthError(app);
    expect(message).toContain(
      'Org/ByAttr: the budget action attaches the SERVICE_CONTROL_POLICY "Freeze" to the organization root (r-ab12) when it runs',
    );
    expect(message).toContain(
      'Org/ByRef: the budget action attaches the SERVICE_CONTROL_POLICY "Freeze"',
    );
    expect(message).not.toContain("Org/AllowedAction");
  });

  it("checks a budget action whose SCP is not in its stack, without a name", () => {
    const { app, stack } = tree();
    const other = new Stack(app, "Other", { env: testEnv("us-east-1") });
    policy(stack, "Elsewhere", undefined);
    scpAction(other, "ById", "p-examplepolicyid111", [ROOT]);
    scpAction(other, "ByImport", { "Fn::ImportValue": "Scp" }, [ROOT]);
    scpAction(other, "ByMissingRef", { Ref: "Missing" }, [ROOT]);

    const message = synthError(app);
    for (const id of ["ById", "ByImport", "ByMissingRef"]) {
      expect(message).toContain(`Other/${id}: the budget action attaches a SERVICE_CONTROL_POLICY`);
    }
  });

  it("ignores a budget action that applies no SCP", () => {
    const { app, stack } = tree();
    new CfnResource(stack, "Iam", {
      type: "AWS::Budgets::BudgetsAction",
      properties: { ActionType: "APPLY_IAM_POLICY", Definition: { IamActionDefinition: {} } },
    });
    new CfnResource(stack, "Empty", { type: "AWS::Budgets::BudgetsAction" });
    expect(synthError(app)).toBe("");
  });

  it("warns on each construct in warn mode, acknowledgeable by id", () => {
    const { app, stack } = tree({ rootAttachments: "warn" });
    const p = policy(stack, "Scp", [ROOT]);
    expect(synthError(app)).toBe("");
    const found = warnings(p);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain("organization root");
  });

  it("gives each check's warnings that check's id, where addWarningV2 exists", () => {
    // Recorded from the call: below aws-cdk-lib 2.93.0 a warning's text
    // carries no id, so the floor suite can't read it from metadata.
    const calls: string[] = [];
    withAnnotationMethods(
      {
        addWarningV2(id: string) {
          calls.push(id);
        },
      },
      () => {
        const { app, stack } = tree({
          rootAttachments: "warn",
          attachmentQuotas: "warn",
          duplicateNames: "warn",
        });
        policy(stack, "AtRoot", [ROOT], "CHATBOT_POLICY", "Same");
        for (const id of ["Second", "Third", "Fourth", "Fifth"]) {
          policy(stack, id, [ROOT], "CHATBOT_POLICY");
        }
        policy(stack, "Duplicate", [ROOT], "CHATBOT_POLICY", "Same");
        expect(synthError(app)).toBe("");
      },
    );
    const { rootAttachment, attachmentQuota, duplicateName } = ORGANIZATIONS_POLICY_WARNINGS;
    expect(calls.filter((id) => id === rootAttachment)).toHaveLength(6);
    expect(calls.filter((id) => id === attachmentQuota)).toHaveLength(6);
    expect(calls.filter((id) => id === duplicateName)).toHaveLength(2);
  });

  it("falls back to addWarning where addWarningV2 is missing", () => {
    const calls: string[] = [];
    withAnnotationMethods(
      {
        addWarning(message: string) {
          calls.push(message);
        },
      },
      () => {
        const { app, stack } = tree({ rootAttachments: "warn" });
        policy(stack, "Scp", [ROOT]);
        expect(synthError(app)).toBe("");
      },
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("organization root");
  });

  it("does nothing when off", () => {
    const { app, stack } = tree({ rootAttachments: "off" });
    policy(stack, "Scp", [ROOT]);
    expect(synthError(app)).toBe("");
  });

  it("reports a finding once when the tree is synthesised again", () => {
    const { app, stack } = tree({ rootAttachments: "warn" });
    const p = policy(stack, "Scp", [ROOT]);
    synthError(app);
    synthError(app);
    expect(warnings(p)).toHaveLength(1);
  });

  it("does not reach into a nested Stage, which needs a call of its own", () => {
    const { app } = tree();
    const stage = new Stage(app, "Prod");
    const inStage = new Stack(stage, "Org");
    policy(inStage, "Scp", [ROOT]);
    expect(synthError(app)).toBe("");

    organizationsPolicy(stage);
    expect(synthError(stage)).toContain("Prod/Org/Scp");
  });
});

describe("organizationsPolicy — attachment quotas", () => {
  const many = (scope: Construct, n: number, type: string, targets: string[]) =>
    Array.from({ length: n }, (_, i) => policy(scope, `${type}${String(i)}`, targets, type));

  it("counts FullAWSAccess against the 10 SCPs a target takes", () => {
    const { app, stack } = tree();
    many(stack, 9, "SERVICE_CONTROL_POLICY", [OU]);
    expect(synthError(app)).toBe("");

    policy(stack, "Tenth", [OU]);
    expect(synthError(app)).toContain(
      `${OU} would have 10 SERVICE_CONTROL_POLICY attachments from this app, plus FullAWSAccess, and AWS allows at most 10 on one target: Org/SERVICE_CONTROL_POLICY0,`,
    );
  });

  it("counts an OU referenced in its stack by Ref or GetAtt as one target, and skips an import", () => {
    const { app, stack } = tree();
    const ou = new CfnOrganizationalUnit(stack, "Sites", { name: "Sites", parentId: ROOT });
    many(stack, 9, "SERVICE_CONTROL_POLICY", [ou.ref]);
    const other = new Stack(app, "Other", { env: testEnv("us-east-1") });
    for (let i = 0; i < 9; i++) policy(other, `Imported${String(i)}`, [ou.ref]);
    expect(synthError(app)).toBe("");

    policy(stack, "Tenth", [ou.attrId]);
    expect(synthError(app)).toContain(
      "Sites in Org would have 10 SERVICE_CONTROL_POLICY attachments from this app",
    );
  });

  it("counts policies across stacks", () => {
    const { app, stack } = tree();
    const other = new Stack(app, "Other");
    many(stack, 5, "SERVICE_CONTROL_POLICY", [ACCOUNT]);
    many(other, 5, "SERVICE_CONTROL_POLICY", [ACCOUNT]);
    expect(synthError(app)).toContain(`${ACCOUNT} would have 10 SERVICE_CONTROL_POLICY`);
  });

  it("counts a target listed twice in one policy once", () => {
    const { app, stack } = tree();
    many(stack, 8, "SERVICE_CONTROL_POLICY", [OU]);
    policy(stack, "Twice", [OU, OU]);
    expect(synthError(app)).toBe("");
  });

  it("counts RCPFullAWSAccess against the 5 RCPs a target takes", () => {
    const { app, stack } = tree();
    many(stack, 5, "RESOURCE_CONTROL_POLICY", [OU]);
    expect(synthError(app)).toContain(
      "5 RESOURCE_CONTROL_POLICY attachments from this app, plus RCPFullAWSAccess, and AWS allows at most 5",
    );
  });

  it("counts a type with no AWS-managed policy from zero", () => {
    const { app, stack } = tree();
    many(stack, 10, "TAG_POLICY", [OU]);
    expect(synthError(app)).toBe("");

    policy(stack, "Eleventh", [OU], "TAG_POLICY");
    expect(synthError(app)).toContain(
      "11 TAG_POLICY attachments from this app, and AWS allows at most 10",
    );
  });

  it.each(["S3_POLICY", "BEDROCK_POLICY", "INSPECTOR_POLICY", "UPGRADE_ROLLOUT_POLICY"])(
    "takes 10 of %s on a target, and no more",
    (type) => {
      const { app, stack } = tree();
      many(stack, 10, type, [OU]);
      expect(synthError(app)).toBe("");

      policy(stack, "Eleventh", [OU], type);
      expect(synthError(app)).toContain(
        `11 ${type} attachments from this app, and AWS allows at most 10`,
      );
    },
  );

  it("counts each type separately, and skips a type it has no quota for", () => {
    const { app, stack } = tree();
    many(stack, 9, "SERVICE_CONTROL_POLICY", [OU]);
    many(stack, 9, "TAG_POLICY", [OU]);
    many(stack, 20, "GUARDDUTY_POLICY", [OU]);
    expect(synthError(app)).toBe("");
  });

  it("counts a budget action's SCP where it would attach, and an attached one once", () => {
    const { app, stack } = tree();
    const [first] = many(stack, 9, "SERVICE_CONTROL_POLICY", [OU]) as [CfnPolicy];
    scpAction(stack, "SameAsAttached", first.attrId, [OU]);
    expect(synthError(app)).toBe("");

    const freeze = policy(stack, "Freeze", undefined);
    scpAction(stack, "Freezer", freeze.attrId, [OU]);
    expect(synthError(app)).toContain("Org/Freezer");
  });

  it("warns on every construct involved in warn mode", () => {
    const { app, stack } = tree({ attachmentQuotas: "warn" });
    const policies = many(stack, 6, "AISERVICES_OPT_OUT_POLICY", [OU]);
    expect(synthError(app)).toBe("");
    for (const p of policies) {
      expect(warnings(p)[0]?.message).toContain("6 AISERVICES_OPT_OUT_POLICY attachments");
    }
  });

  it("does nothing when off", () => {
    const { app, stack } = tree({ attachmentQuotas: "off" });
    many(stack, 6, "CHATBOT_POLICY", [OU]);
    expect(synthError(app)).toBe("");
  });
});

describe("organizationsPolicy — duplicate names", () => {
  it("fails synth on two policies of one type named alike in one account", () => {
    const { app, stack } = tree();
    const other = new Stack(app, "Other", { env: testEnv("eu-west-2") });
    policy(stack, "First", [OU], "SERVICE_CONTROL_POLICY", "Guardrails");
    policy(other, "Second", [OU], "SERVICE_CONTROL_POLICY", "Guardrails");

    expect(synthError(app)).toContain(
      `2 SERVICE_CONTROL_POLICYs are named "Guardrails" in account ${ACCOUNT}: Org/First, Other/Second.`,
    );
  });

  it("allows one name across types, accounts and environment-agnostic stacks", () => {
    const { app, stack } = tree();
    const elsewhere = new Stack(app, "Elsewhere", { env: { account: "222222222222" } });
    const agnostic = new Stack(app, "Agnostic");
    const agnostic2 = new Stack(app, "Agnostic2");
    policy(stack, "Scp", [OU], "SERVICE_CONTROL_POLICY", "Shared");
    policy(stack, "Tag", [OU], "TAG_POLICY", "Shared");
    policy(elsewhere, "Scp", [OU], "SERVICE_CONTROL_POLICY", "Shared");
    policy(agnostic, "Scp", [OU], "SERVICE_CONTROL_POLICY", "Shared");
    policy(agnostic2, "Scp", [OU], "SERVICE_CONTROL_POLICY", "Shared");
    expect(synthError(app)).toBe("");
  });

  it("compares an environment-agnostic stack with itself, including its nested stacks", () => {
    const { app } = tree();
    const agnostic = new Stack(app, "Agnostic");
    const nested = new NestedStack(agnostic, "Nested");
    policy(agnostic, "First", [OU], "SERVICE_CONTROL_POLICY", "Shared");
    policy(nested, "Second", [OU], "SERVICE_CONTROL_POLICY", "Shared");
    expect(synthError(app)).toContain('are named "Shared" in stack Agnostic:');
  });

  it("skips a name not known at synth, and budget actions", () => {
    const { app, stack } = tree();
    const param = new CfnParameter(stack, "Name");
    policy(stack, "First", [OU], "SERVICE_CONTROL_POLICY", param.valueAsString);
    policy(stack, "Second", [OU], "SERVICE_CONTROL_POLICY", param.valueAsString);
    const freeze = policy(stack, "Freeze", undefined);
    scpAction(stack, "Action", freeze.attrId, [OU]);
    expect(synthError(app)).toBe("");
  });

  it("warns on each policy in warn mode, and does nothing when off", () => {
    const warned = tree({ duplicateNames: "warn" });
    const a = policy(warned.stack, "First", [OU], "TAG_POLICY", "Same");
    const b = policy(warned.stack, "Second", [OU], "TAG_POLICY", "Same");
    expect(synthError(warned.app)).toBe("");
    for (const p of [a, b]) {
      expect(warnings(p)[0]?.message).toContain('2 TAG_POLICYs are named "Same"');
    }

    const off = tree({ duplicateNames: "off" });
    policy(off.stack, "First", [OU], "TAG_POLICY", "Same");
    policy(off.stack, "Second", [OU], "TAG_POLICY", "Same");
    expect(synthError(off.app)).toBe("");
  });
});
