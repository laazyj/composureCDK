import { describe, expect, it } from "vitest";
import { buildFixture } from "@composurecdk/cdk-testing";
import type { StatementBuilder } from "@composurecdk/iam";
import {
  createServiceControlPolicyBuilder,
  guardrails,
  scpGuardrails,
  target,
} from "../src/index.js";

const { GLOBAL_SERVICE_ACTIONS } = scpGuardrails;

const buildAndSynth = buildFixture(
  () =>
    createServiceControlPolicyBuilder()
      .name("Guardrails")
      .attachTo([target.root("r-aaaa")]),
  "Guardrails",
);

/** A statement as CDK renders it into a policy document. */
const statementOf = (statement: StatementBuilder) =>
  statement.build().toStatementJson() as Record<string, unknown>;

describe("scpGuardrails", () => {
  it("denyDisablingSecurityServices covers the quieter CloudTrail calls and both GuardDuty names", () => {
    expect(statementOf(scpGuardrails.denyDisablingSecurityServices())).toEqual({
      Sid: "DenyDisableLogging",
      Effect: "Deny",
      Action: [
        "cloudtrail:StopLogging",
        "cloudtrail:DeleteTrail",
        "cloudtrail:UpdateTrail",
        "cloudtrail:PutEventSelectors",
        "config:StopConfigurationRecorder",
        "config:DeleteConfigurationRecorder",
        "config:DeleteDeliveryChannel",
        "guardduty:DeleteDetector",
        "guardduty:DisassociateFromAdministratorAccount",
        "guardduty:DisassociateFromMasterAccount",
        "guardduty:StopMonitoringMembers",
      ],
      Resource: "*",
    });
  });

  describe("denyIamUsers", () => {
    const ACTIONS = [
      "iam:CreateUser",
      "iam:CreateAccessKey",
      "iam:CreateLoginProfile",
      "iam:CreateServiceSpecificCredential",
      "iam:UploadSSHPublicKey",
      "iam:UploadSigningCertificate",
    ];

    it("denies creating users and every long-lived credential a user can hold", () => {
      expect(statementOf(scpGuardrails.denyIamUsers())).toEqual({
        Sid: "DenyIamUserCreation",
        Effect: "Deny",
        Action: ACTIONS,
        Resource: "*",
      });
    });

    it("leaves UpdateAccessKey allowed, so a leaked key can still be deactivated", () => {
      expect(statementOf(scpGuardrails.denyIamUsers()).Action).not.toContain("iam:UpdateAccessKey");
    });

    it("exempts the users under each exceptUserPaths entry with NotResource", () => {
      expect(
        statementOf(scpGuardrails.denyIamUsers({ exceptUserPaths: ["/arq/", "/ci/deploy/"] })),
      ).toEqual({
        Sid: "DenyIamUserCreation",
        Effect: "Deny",
        Action: ACTIONS,
        NotResource: ["arn:aws:iam::*:user/arq/*", "arn:aws:iam::*:user/ci/deploy/*"],
      });
    });

    it("treats an empty exceptUserPaths as no exemption", () => {
      expect(statementOf(scpGuardrails.denyIamUsers({ exceptUserPaths: [] })).Resource).toBe("*");
    });

    it.each([
      ["the root path, which would exempt every user", "/"],
      ["a path without a leading slash", "arq/"],
      ["a path without a trailing slash", "/arq"],
      ["a wildcard", "/arq*/"],
      ["a space", "/my path/"],
      ["an over-long path", `/${"a".repeat(512)}/`],
    ])("rejects %s", (_reason, path) => {
      expect(() => scpGuardrails.denyIamUsers({ exceptUserPaths: [path] })).toThrow(
        /exceptUserPaths entry/,
      );
    });
  });

  describe("restrictRegions", () => {
    it("denies other regions, exempting the global services", () => {
      expect(statementOf(scpGuardrails.restrictRegions(["eu-west-2"]))).toEqual({
        Sid: "DenyOtherRegions",
        Effect: "Deny",
        NotAction: [...GLOBAL_SERVICE_ACTIONS],
        Resource: "*",
        Condition: { StringNotEquals: { "aws:RequestedRegion": ["eu-west-2"] } },
      });
    });

    it("exempts Budgets, which a budget kill-switch in a region-pinned account calls", () => {
      expect(GLOBAL_SERVICE_ACTIONS).toContain("budgets:*");
    });

    it("takes several regions and extra exempt actions, without duplicates", () => {
      const statement = statementOf(
        scpGuardrails.restrictRegions(["eu-west-2", "us-east-1"], {
          exemptActions: ["s3:ListAllMyBuckets", "iam:*"],
        }),
      );
      expect(statement.Condition).toEqual({
        StringNotEquals: { "aws:RequestedRegion": ["eu-west-2", "us-east-1"] },
      });
      expect(statement.NotAction).toEqual([...GLOBAL_SERVICE_ACTIONS, "s3:ListAllMyBuckets"]);
    });

    it("rejects an empty region list", () => {
      expect(() => scpGuardrails.restrictRegions([])).toThrow(
        /^scpGuardrails\.restrictRegions: allowedRegions must name at least one/,
      );
    });
  });

  describe("restrictInstanceTypes", () => {
    it("denies launching types outside the allowlist, wildcards included", () => {
      expect(statementOf(scpGuardrails.restrictInstanceTypes(["t3.micro", "t4g.*"]))).toEqual({
        Sid: "DenyDisallowedInstanceTypes",
        Effect: "Deny",
        Action: "ec2:RunInstances",
        Resource: "arn:aws:ec2:*:*:instance/*",
        Condition: { StringNotLike: { "ec2:InstanceType": ["t3.micro", "t4g.*"] } },
      });
    });

    it("rejects an empty allowlist", () => {
      expect(() => scpGuardrails.restrictInstanceTypes([])).toThrow(/allowedTypes must name/);
    });
  });

  it("returns a fresh builder each call, so extending one leaves the next untouched", () => {
    scpGuardrails.denyLeaveOrganization().sid("Changed");
    expect(statementOf(scpGuardrails.denyLeaveOrganization()).Sid).toBe("DenyLeaveOrg");
  });

  it("is still exported under its old name", () => {
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- pins the deprecated alias until it is removed
    expect(guardrails).toBe(scpGuardrails);
  });

  it("lets several guardrails share one policy", () => {
    const { result, stack } = buildAndSynth((b) =>
      b.addStatements([
        scpGuardrails.denyLeaveOrganization(),
        scpGuardrails.denyIamUsers(),
        scpGuardrails.denyDisablingSecurityServices(),
        scpGuardrails.restrictRegions(["eu-west-2"]),
        scpGuardrails.restrictInstanceTypes(["t4g.*"]),
      ]),
    );
    const { Statement } = stack.resolve(result.document) as { Statement: { Sid: string }[] };
    expect(Statement.map((s) => s.Sid)).toEqual([
      "DenyLeaveOrg",
      "DenyIamUserCreation",
      "DenyDisableLogging",
      "DenyOtherRegions",
      "DenyDisallowedInstanceTypes",
    ]);
  });
});
