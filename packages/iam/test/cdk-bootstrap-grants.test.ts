import { describe, expect, it } from "vitest";
import { App, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { ServicePrincipal } from "aws-cdk-lib/aws-iam";
import {
  TEST_ACCOUNT,
  assertCapabilitiesCovered,
  newStack,
  testEnv,
} from "@composurecdk/cdk-testing";
import { createRoleBuilder } from "../src/role-builder.js";
import {
  type CdkBootstrapAssumeOptions,
  type CdkBootstrapRole,
  cdkBootstrapGrants,
} from "../src/cdk-bootstrap-grants.js";

const roleArn = (name: string, account = TEST_ACCOUNT) => ({
  "Fn::Join": ["", ["arn:", { Ref: "AWS::Partition" }, `:iam::${account}:role/${name}`]],
});

/** Grants `roles` to a role in `stack`, and returns the statements it got. */
const grantedStatements = (
  stack: Stack,
  roles: CdkBootstrapRole[],
  options?: CdkBootstrapAssumeOptions,
) => {
  createRoleBuilder()
    .assumedBy(new ServicePrincipal("codebuild.amazonaws.com"))
    .grant(cdkBootstrapGrants.assume(roles, options))
    .build(stack, "CiRole");
  const policies = Object.values(Template.fromStack(stack).findResources("AWS::IAM::Policy"));
  expect(policies).toHaveLength(1);
  return (policies[0].Properties as { PolicyDocument: { Statement: unknown[] } }).PolicyDocument
    .Statement;
};

it("covers every capability cdkBootstrapGrants exposes", () => {
  assertCapabilitiesCovered(cdkBootstrapGrants, ["assume"]);
});

describe("cdkBootstrapGrants.assume", () => {
  it("grants only the named roles, in the stack's own account and region", () => {
    const stack = newStack({ env: testEnv("eu-west-2") });

    expect(grantedStatements(stack, ["lookup"])).toEqual([
      {
        Action: "sts:AssumeRole",
        Effect: "Allow",
        Resource: roleArn(`cdk-hnb659fds-lookup-role-${TEST_ACCOUNT}-eu-west-2`),
      },
    ]);
  });

  it("grants one ARN per account, region and role, without repeats", () => {
    const stack = newStack({ env: testEnv("eu-west-2") });

    const [statement] = grantedStatements(stack, ["deploy", "lookup", "deploy"], {
      accounts: ["111111111111", "222222222222"],
      regions: ["eu-west-2", "us-east-1", "eu-west-2"],
    });

    const arns = ["111111111111", "222222222222"].flatMap((account) =>
      ["eu-west-2", "us-east-1"].flatMap((region) =>
        ["deploy", "lookup"].map((role) =>
          roleArn(`cdk-hnb659fds-${role}-role-${account}-${region}`, account),
        ),
      ),
    );
    expect(statement).toEqual({ Action: "sts:AssumeRole", Effect: "Allow", Resource: arns });
  });

  it("uses the stack's pseudo-parameters in an environment-agnostic stack", () => {
    const stack = newStack();

    expect(grantedStatements(stack, ["lookup"])).toEqual([
      {
        Action: "sts:AssumeRole",
        Effect: "Allow",
        Resource: {
          "Fn::Join": [
            "",
            [
              "arn:",
              { Ref: "AWS::Partition" },
              ":iam::",
              { Ref: "AWS::AccountId" },
              ":role/cdk-hnb659fds-lookup-role-",
              { Ref: "AWS::AccountId" },
              "-",
              { Ref: "AWS::Region" },
            ],
          ],
        },
      },
    ]);
  });

  describe("qualifier", () => {
    const lookupArnFor = (stack: Stack, options?: CdkBootstrapAssumeOptions) =>
      (grantedStatements(stack, ["lookup"], options)[0] as { Resource: unknown }).Resource;

    it.each<[string, CdkBootstrapAssumeOptions | undefined, string]>([
      ["follows the bootstrap qualifier context", undefined, "ctxqual"],
      ["takes an explicit qualifier over the context", { qualifier: "explicit" }, "explicit"],
    ])("%s", (_, options, qualifier) => {
      const app = new App({ context: { "@aws-cdk/core:bootstrapQualifier": "ctxqual" } });
      const stack = new Stack(app, "TestStack", { env: testEnv("eu-west-2") });

      expect(lookupArnFor(stack, options)).toEqual(
        roleArn(`cdk-${qualifier}-lookup-role-${TEST_ACCOUNT}-eu-west-2`),
      );
    });
  });

  describe("rejects", () => {
    it("an empty role list", () => {
      expect(() => cdkBootstrapGrants.assume([])).toThrow(/at least one bootstrap role/);
    });

    it.each<[string, CdkBootstrapAssumeOptions]>([
      ["accounts", { accounts: [] }],
      ["regions", { regions: [] }],
    ])("an empty %s list", (name, options) => {
      expect(() => cdkBootstrapGrants.assume(["lookup"], options)).toThrow(
        new RegExp(`${name} must not be empty`),
      );
    });

    it.each<[string, CdkBootstrapAssumeOptions]>([
      ["accounts", { accounts: ["*"] }],
      ["accounts", { accounts: ["12345678901?"] }],
      ["regions", { regions: ["eu-*"] }],
      ["qualifier", { qualifier: "*" }],
      ["qualifier", { qualifier: "" }],
    ])("a wildcard or empty value in %s", (name, options) => {
      expect(() => cdkBootstrapGrants.assume(["lookup"], options)).toThrow(
        new RegExp(`${name} must be named without a wildcard`),
      );
    });

    it("a grantee that is not a construct", () => {
      const notAConstruct = {
        grantPrincipal: new ServicePrincipal("codebuild.amazonaws.com"),
      };
      expect(() => {
        cdkBootstrapGrants.assume(["lookup"]).applyTo(notAConstruct, {});
      }).toThrow(/grantee's principal must be a construct/);
    });
  });
});
