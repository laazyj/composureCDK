import { describe, expect, it } from "vitest";
import { App, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import {
  AccountPrincipal,
  AnyPrincipal,
  ArnPrincipal,
  Effect,
  type IPrincipal,
  PolicyStatement,
  StarPrincipal,
} from "aws-cdk-lib/aws-iam";
import { buildFixture, newStack, tagsPerResource } from "@composurecdk/cdk-testing";
import { compose, ref } from "@composurecdk/core";
import { assertCopyPreservesState } from "@composurecdk/core/testing";
import { createStatementBuilder } from "@composurecdk/iam";
import {
  createResourceControlPolicyBuilder,
  type IResourceControlPolicyBuilder,
} from "../src/resource-control-policy-builder.js";
import { type PolicyTarget, target } from "../src/target.js";

const OU = target.ou("ou-ab12-cdef3456");
const ACCOUNT = target.account("123456789012");
const BREAK_GLASS = "arn:aws:iam::111122223333:role/BreakGlass";

const denyInsecure = () =>
  createStatementBuilder()
    .sid("DenyInsecure")
    .deny()
    .actions(["s3:*"])
    .resources(["*"])
    .conditions({ BoolIfExists: { "aws:SecureTransport": "false" } });

/** A `Deny` as a CDK statement, for the tests about the caller's own statement. */
const cdkDeny = (principals?: IPrincipal[]) =>
  new PolicyStatement({ effect: Effect.DENY, actions: ["s3:*"], resources: ["*"], principals });

const buildAndSynth = buildFixture(
  () => createResourceControlPolicyBuilder().name("Perimeter"),
  "Perimeter",
);

/** The statements as CloudFormation receives them. */
const statementsOf = ({ stack, result }: ReturnType<typeof buildAndSynth>) =>
  (stack.resolve(result.document) as { Statement: Record<string, unknown>[] }).Statement;

/** Builds a policy holding only `statement`. */
const buildWith = (statement: Parameters<IResourceControlPolicyBuilder["addStatements"]>[0][0]) =>
  buildAndSynth((b) => b.addStatements([statement]).attachTo([OU]));

/** A minimal valid builder, for tests that vary one thing. */
const valid = (b: IResourceControlPolicyBuilder) =>
  b.addStatements([denyInsecure()]).attachTo([OU]);

describe("ResourceControlPolicyBuilder", () => {
  it("creates one RCP with the statements as content and the targets as TargetIds", () => {
    const { template, result } = buildAndSynth((b) =>
      valid(b).description("Data perimeter").attachTo([ACCOUNT]),
    );

    template.resourceCountIs("AWS::Organizations::Policy", 1);
    template.hasResourceProperties("AWS::Organizations::Policy", {
      Name: "Perimeter",
      Description: "Data perimeter",
      Type: "RESOURCE_CONTROL_POLICY",
      TargetIds: ["ou-ab12-cdef3456", "123456789012"],
      Content: {
        Version: "2012-10-17",
        Statement: [
          {
            Sid: "DenyInsecure",
            Effect: "Deny",
            Principal: "*",
            Action: "s3:*",
            Resource: "*",
            Condition: { BoolIfExists: { "aws:SecureTransport": "false" } },
          },
        ],
      },
    });
    expect(result.policy.cfnResourceType).toBe("AWS::Organizations::Policy");
    expect(result.document.statementCount).toBe(1);
  });

  describe("principal", () => {
    it('adds "*" to a copy of a statement that has none', () => {
      const statement = cdkDeny();
      expect(statementsOf(buildWith(statement))[0].Principal).toBe("*");
      expect(statement.principals).toEqual([]);
    });

    it('accepts StarPrincipal, which renders "*"', () => {
      expect(statementsOf(buildWith(cdkDeny([new StarPrincipal()])))[0].Principal).toBe("*");
    });

    it('keeps "*" when CDK merges the statements', () => {
      const context = { "@aws-cdk/aws-iam:minimizePolicies": true };
      const stack = new Stack(new App({ context }), "Merged");
      createResourceControlPolicyBuilder()
        .name("P")
        .addStatements(
          ["s3:Get*", "sqs:*"].map((action) =>
            createStatementBuilder().deny().actions([action]).resources(["*"]),
          ),
        )
        .attachTo([OU])
        .build(stack, "Policy");

      Template.fromStack(stack).hasResourceProperties("AWS::Organizations::Policy", {
        Content: {
          Statement: [
            { Effect: "Deny", Principal: "*", Action: ["s3:Get*", "sqs:*"], Resource: "*" },
          ],
        },
      });
    });

    it.each<[string, IPrincipal]>([
      ["AnyPrincipal", new AnyPrincipal()],
      ['ArnPrincipal("*")', new ArnPrincipal("*")],
      ["an account", new AccountPrincipal("123456789012")],
    ])("rejects %s, and says to use a condition", (_, principal) => {
      expect(() => buildWith(cdkDeny([principal]))).toThrow(
        /a statement has a Principal that is not exactly "\*".*with a condition/,
      );
    });

    it("rejects a NotPrincipal", () => {
      const statement = denyInsecure().notPrincipals([new ArnPrincipal(BREAK_GLASS)]);
      expect(() => buildWith(statement)).toThrow(
        /^ResourceControlPolicyBuilder "Perimeter": statement "DenyInsecure" has a NotPrincipal/,
      );
    });
  });

  describe("exceptPrincipals", () => {
    it("adds an ArnNotLike aws:PrincipalArn condition to every statement", () => {
      const built = buildAndSynth((b) =>
        valid(b)
          .addStatements([cdkDeny([new StarPrincipal()])])
          .exceptPrincipals([BREAK_GLASS]),
      );

      const exemption = { ArnNotLike: { "aws:PrincipalArn": [BREAK_GLASS] } };
      expect(statementsOf(built)).toMatchObject([
        {
          Principal: "*",
          Condition: { BoolIfExists: { "aws:SecureTransport": "false" }, ...exemption },
        },
        { Principal: "*", Condition: exemption },
      ]);
    });

    it("leaves the caller's statement unchanged", () => {
      const statement = cdkDeny([new StarPrincipal()]);
      buildAndSynth((b) =>
        b.addStatements([statement]).attachTo([OU]).exceptPrincipals([BREAK_GLASS]),
      );
      expect(statement.toStatementJson()).toEqual({
        Effect: "Deny",
        Principal: "*",
        Action: "s3:*",
        Resource: "*",
      });
    });
  });

  describe("validation", () => {
    it("rejects an Allow", () => {
      const statement = createStatementBuilder()
        .sid("AllowBucket")
        .allow()
        .actions(["s3:*"])
        .resources(["arn:aws:s3:::bucket"]);
      expect(() => buildWith(statement)).toThrow(
        /"AllowBucket" has the effect Allow, but RCPs can only deny/,
      );
    });

    it("rejects a NotAction", () => {
      const statement = createStatementBuilder().deny().notActions(["s3:*"]).resources(["*"]);
      expect(() => buildWith(statement)).toThrow(
        /^ResourceControlPolicyBuilder "Perimeter": a statement has a NotAction, which RCPs/,
      );
    });

    it.each([[["*"]], [["s3:*", "*"]]])('rejects "*" in the actions %j', (actions) => {
      expect(() => buildWith(denyInsecure().actions(actions))).toThrow(
        /has the action "\*", which RCPs do not support/,
      );
    });

    it("rejects a statement with no action or no resource", () => {
      expect(() => buildWith(createStatementBuilder().deny().resources(["*"]))).toThrow(
        /: a statement is invalid: .*action/,
      );
      expect(() => buildWith(createStatementBuilder().deny().actions(["s3:*"]))).toThrow(
        /: a statement has no resource, and every RCP statement needs one/,
      );
    });

    it("accepts NotResource", () => {
      const statement = createStatementBuilder()
        .deny()
        .actions(["s3:*"])
        .notResources(["arn:aws:s3:::public/*"]);
      expect(statementsOf(buildWith(statement))[0].NotResource).toBe("arn:aws:s3:::public/*");
    });

    it("rejects a policy with no statements", () => {
      expect(() => buildAndSynth((b) => b.attachTo([OU]))).toThrow(
        /ResourceControlPolicyBuilder "Perimeter": the policy has no statements/,
      );
    });

    it("throws when there are no targets, unless detached", () => {
      expect(() => buildAndSynth((b) => b.addStatements([denyInsecure()]))).toThrow(/no targets/);

      const { template } = buildAndSynth((b) => b.addStatements([denyInsecure()]).detached());
      template.hasResourceProperties("AWS::Organizations::Policy", { TargetIds: Match.absent() });
    });

    it("accepts a document of 5,120 characters, and no more", () => {
      const withSid = (sid: string) => buildWith(denyInsecure().sid(sid));
      const { stack, result } = withSid("S");
      const pad = "S".repeat(5_120 - JSON.stringify(stack.resolve(result.document)).length);

      expect(() => withSid(`S${pad}`)).not.toThrow();
      expect(() => withSid(`SS${pad}`)).toThrow(
        /is 5121 characters; resource control policies allow at most 5120\. Split the statements/,
      );
    });
  });

  it("resolves targets from a ref", () => {
    const stack = newStack();
    compose(
      {
        ou: { build: () => ({ id: OU }) },
        policy: createResourceControlPolicyBuilder()
          .name("Sandbox")
          .addStatements([denyInsecure()])
          .attachTo([ref("ou", (r: { id: PolicyTarget }) => r.id)]),
      },
      { ou: [], policy: ["ou"] },
    ).build(stack, "Org");

    Template.fromStack(stack).hasResourceProperties("AWS::Organizations::Policy", {
      TargetIds: [OU],
    });
  });

  it("applies builder tags to the policy", () => {
    const { template } = buildAndSynth((b) => valid(b).tag("project", "sandbox"));
    expect(Object.values(tagsPerResource(template, "AWS::Organizations::Policy"))[0]).toEqual(
      expect.arrayContaining([{ Key: "project", Value: "sandbox" }]),
    );
  });

  it("copy() preserves statements, exemptions, targets and detachment", () => {
    const build = (b: IResourceControlPolicyBuilder) => b.build(newStack(), "P");
    const inspect = (r: ReturnType<typeof build>): unknown => r.document.toJSON();

    assertCopyPreservesState({
      factory: () => createResourceControlPolicyBuilder().name("P"),
      configure: (b) => b.addStatements([denyInsecure()]).exceptPrincipals([BREAK_GLASS]),
      mutate: (b) => b.addStatements([denyInsecure().sid("Other")]),
      build: (b) => build(b.attachTo([OU])),
      inspect,
    });
    assertCopyPreservesState({
      factory: () => createResourceControlPolicyBuilder().name("P").addStatements([denyInsecure()]),
      configure: (b) => b.attachTo([OU]),
      mutate: (b) => b.attachTo([ACCOUNT]),
      build,
      inspect: (r) => r.policy.targetIds,
    });
    assertCopyPreservesState({
      factory: () => createResourceControlPolicyBuilder().name("P").addStatements([denyInsecure()]),
      configure: (b) => b.detached(),
      mutate: (b) => b.exceptPrincipals([BREAK_GLASS]),
      build,
      inspect,
    });
  });
});
