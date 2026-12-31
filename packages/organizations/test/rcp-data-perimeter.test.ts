import { describe, expect, it } from "vitest";
import { Lazy } from "aws-cdk-lib";
import { buildFixture } from "@composurecdk/cdk-testing";
import type { StatementBuilder } from "@composurecdk/iam";
import {
  constraints,
  createResourceControlPolicyBuilder,
  dataPerimeter,
  target,
} from "../src/index.js";

const ORG = "o-a1b2c3d4e5";
const VENDOR = "111122223333";

/** A statement as CDK renders it into a policy document. */
const statementOf = (statement: StatementBuilder) =>
  statement.build().toStatementJson() as Record<string, unknown>;

const buildAndSynth = buildFixture(
  () =>
    createResourceControlPolicyBuilder()
      .name("DataPerimeter")
      .attachTo([target.ou("ou-ab12-cdef3456")]),
  "DataPerimeter",
);

/** The policy document as CloudFormation receives it. */
const contentOf = ({ stack, result }: ReturnType<typeof buildAndSynth>) =>
  stack.resolve(result.document) as { Statement: Record<string, unknown>[] };

describe("dataPerimeter", () => {
  describe("enforceOrgIdentities", () => {
    it("denies principals outside the organization, leaving AWS service principals out", () => {
      expect(statementOf(dataPerimeter.enforceOrgIdentities({ orgId: ORG }))).toEqual({
        Sid: "EnforceOrgIdentities",
        Effect: "Deny",
        Action: [...dataPerimeter.ORG_IDENTITY_ACTIONS],
        Resource: "*",
        Condition: {
          StringNotEqualsIfExists: { "aws:PrincipalOrgID": ORG },
          BoolIfExists: { "aws:PrincipalIsAWSService": "false" },
        },
      });
    });

    it("trusts the accounts and tagged resources it is given", () => {
      const statement = statementOf(
        dataPerimeter.enforceOrgIdentities({
          orgId: ORG,
          trustedAccounts: [VENDOR],
          exceptResourcesTagged: "dp:exclude:identity",
        }),
      );
      expect(statement.Condition).toEqual({
        StringNotEqualsIfExists: {
          "aws:PrincipalOrgID": ORG,
          "aws:PrincipalAccount": [VENDOR],
          "aws:ResourceTag/dp:exclude:identity": "true",
        },
        BoolIfExists: { "aws:PrincipalIsAWSService": "false" },
      });
    });

    it("leaves federation out of the default actions, which carries no org ID", () => {
      expect(dataPerimeter.ORG_IDENTITY_ACTIONS).not.toContain("sts:AssumeRoleWithWebIdentity");
      expect(dataPerimeter.ORG_IDENTITY_ACTIONS).not.toContain("sts:AssumeRoleWithSAML");
    });
  });

  describe("enforceConfusedDeputyProtection", () => {
    it("denies AWS services acting for another organization, where the request names a source", () => {
      expect(statementOf(dataPerimeter.enforceConfusedDeputyProtection({ orgId: ORG }))).toEqual({
        Sid: "EnforceConfusedDeputyProtection",
        Effect: "Deny",
        Action: [...dataPerimeter.CONFUSED_DEPUTY_ACTIONS],
        Resource: "*",
        Condition: {
          StringNotEqualsIfExists: { "aws:SourceOrgID": ORG },
          Null: { "aws:SourceAccount": "false" },
          Bool: { "aws:PrincipalIsAWSService": "true" },
        },
      });
    });

    it("trusts the source accounts it is given", () => {
      const statement = statementOf(
        dataPerimeter.enforceConfusedDeputyProtection({ orgId: ORG, trustedAccounts: [VENDOR] }),
      );
      expect(statement.Condition).toMatchObject({
        StringNotEqualsIfExists: { "aws:SourceOrgID": ORG, "aws:SourceAccount": [VENDOR] },
      });
    });
  });

  describe("enforceSecureTransport", () => {
    it("denies access without TLS", () => {
      expect(statementOf(dataPerimeter.enforceSecureTransport())).toEqual({
        Sid: "EnforceSecureTransport",
        Effect: "Deny",
        Action: [...dataPerimeter.SECURE_TRANSPORT_ACTIONS],
        Resource: "*",
        Condition: { BoolIfExists: { "aws:SecureTransport": "false" } },
      });
    });
  });

  it("replaces the default actions when given its own", () => {
    for (const statement of [
      dataPerimeter.enforceOrgIdentities({ orgId: ORG, actions: ["s3:*"] }),
      dataPerimeter.enforceConfusedDeputyProtection({ orgId: ORG, actions: ["s3:*"] }),
      dataPerimeter.enforceSecureTransport({ actions: ["s3:*"] }),
    ]) {
      expect(statementOf(statement).Action).toBe("s3:*");
    }
  });

  it("builds into one resource control policy, within its size limit, with the RCP principal", () => {
    const built = buildAndSynth((b) =>
      b
        .addStatements([
          dataPerimeter.enforceOrgIdentities({ orgId: ORG, trustedAccounts: [VENDOR] }),
          dataPerimeter.enforceConfusedDeputyProtection({ orgId: ORG, trustedAccounts: [VENDOR] }),
          dataPerimeter.enforceSecureTransport(),
        ])
        .exceptPrincipals(["arn:aws:iam::111122223333:role/BreakGlass"]),
    );
    const { Statement } = contentOf(built);
    expect(Statement.map((s) => s.Principal)).toEqual(["*", "*", "*"]);
    expect(Statement[0].Condition).toMatchObject({
      ArnNotLike: { "aws:PrincipalArn": ["arn:aws:iam::111122223333:role/BreakGlass"] },
    });
  });

  it("accepts an organization ID that is a token", () => {
    const orgId = Lazy.string({ produce: () => ORG });
    expect(() => dataPerimeter.enforceOrgIdentities({ orgId })).not.toThrow();
  });

  describe("rejects", () => {
    it.each([
      ["a malformed organization ID", { orgId: "o-short" }, /organization ID "o-short" is invalid/],
      ["a malformed trusted account", { orgId: ORG, trustedAccounts: ["1234"] }, /account ID/],
      ["a reserved tag key", { orgId: ORG, exceptResourcesTagged: "aws:x" }, /aws:/],
      ["an empty actions list", { orgId: ORG, actions: [] }, /actions must name at least one/],
    ])("%s", (_reason, options, message) => {
      expect(() => dataPerimeter.enforceOrgIdentities(options)).toThrow(message);
      expect(() => dataPerimeter.enforceConfusedDeputyProtection(options)).toThrow(message);
    });

    it("an empty actions list for secure transport", () => {
      expect(() => dataPerimeter.enforceSecureTransport({ actions: [] })).toThrow(
        /dataPerimeter.enforceSecureTransport: actions must name at least one/,
      );
    });
  });

  it("exposes the organization ID check in constraints", () => {
    expect(() => {
      constraints.validate.organizationId(ORG);
    }).not.toThrow();
  });
});
