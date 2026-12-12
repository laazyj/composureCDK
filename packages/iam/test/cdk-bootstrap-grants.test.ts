import { describe, expect, it } from "vitest";
import { App, BOOTSTRAP_QUALIFIER_CONTEXT, Stack } from "aws-cdk-lib";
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
  options: CdkBootstrapAssumeOptions,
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
  // Each label is the fragment `cdk bootstrap` names its role with.
  it.each<CdkBootstrapRole>(["deploy", "file-publishing", "image-publishing", "lookup"])(
    "names the %s role as cdk bootstrap does",
    (role) => {
      const stack = newStack({ env: testEnv("eu-west-2") });

      expect(grantedStatements(stack, [role], { regions: ["eu-west-2"] })).toEqual([
        {
          Action: "sts:AssumeRole",
          Effect: "Allow",
          Resource: roleArn(`cdk-hnb659fds-${role}-role-${TEST_ACCOUNT}-eu-west-2`),
        },
      ]);
    },
  );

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

  it("defaults to the stack's account, and takes its region as a token", () => {
    const stack = newStack();

    expect(grantedStatements(stack, ["lookup"], { regions: [stack.region] })).toEqual([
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

  /** A stack in eu-west-2 whose app sets the bootstrap qualifier context. */
  const stackWithQualifierContext = (value: unknown) =>
    new Stack(new App({ context: { [BOOTSTRAP_QUALIFIER_CONTEXT]: value } }), "TestStack", {
      env: testEnv("eu-west-2"),
    });

  describe("qualifier", () => {
    it.each<[string, string | undefined, string]>([
      ["follows the bootstrap qualifier context", undefined, "ctxqual"],
      ["takes an explicit qualifier over the context", "explicit", "explicit"],
    ])("%s", (_, explicit, qualifier) => {
      const stack = stackWithQualifierContext("ctxqual");

      expect(
        grantedStatements(stack, ["lookup"], { regions: ["eu-west-2"], qualifier: explicit }),
      ).toEqual([
        {
          Action: "sts:AssumeRole",
          Effect: "Allow",
          Resource: roleArn(`cdk-${qualifier}-lookup-role-${TEST_ACCOUNT}-eu-west-2`),
        },
      ]);
    });
  });

  describe("rejects", () => {
    const regions = ["eu-west-2"];

    it("an empty role list", () => {
      expect(() => cdkBootstrapGrants.assume([], { regions })).toThrow(
        /at least one bootstrap role/,
      );
    });

    it.each<[string, CdkBootstrapAssumeOptions]>([
      ["accounts", { regions, accounts: [] }],
      ["regions", { regions: [] }],
      ["regions", {} as CdkBootstrapAssumeOptions],
    ])("an empty %s list", (name, options) => {
      expect(() => cdkBootstrapGrants.assume(["lookup"], options)).toThrow(
        new RegExp(`${name} must not be empty`),
      );
    });

    it.each<[string, CdkBootstrapAssumeOptions]>([
      ["accounts", { regions, accounts: ["*"] }],
      ["accounts", { regions, accounts: ["12345678901?"] }],
      ["regions", { regions: ["eu-*"] }],
      ["qualifier", { regions, qualifier: "*" }],
      ["qualifier", { regions, qualifier: "" }],
    ])("a wildcard or empty value in %s", (name, options) => {
      expect(() => cdkBootstrapGrants.assume(["lookup"], options)).toThrow(
        new RegExp(`${name} must be named without a wildcard`),
      );
    });

    it("not a bootstrap qualifier context that an explicit qualifier overrides", () => {
      const stack = stackWithQualifierContext("*");

      expect(() =>
        grantedStatements(stack, ["lookup"], { regions: ["eu-west-2"], qualifier: "explicit" }),
      ).not.toThrow();
    });

    it("a wildcard in the bootstrap qualifier context", () => {
      expect(() =>
        grantedStatements(stackWithQualifierContext("*"), ["lookup"], { regions: ["eu-west-2"] }),
      ).toThrow(/qualifier must be named without a wildcard/);
    });

    it("a bootstrap qualifier context that is not a string", () => {
      expect(() =>
        grantedStatements(stackWithQualifierContext(42), ["lookup"], { regions: ["eu-west-2"] }),
      ).toThrow(/bootstrapQualifier context must be a quoted string \(got number\)/);
    });

    it("a grantee that is not a construct", () => {
      const notAConstruct = {
        grantPrincipal: new ServicePrincipal("codebuild.amazonaws.com"),
      };
      expect(() => {
        cdkBootstrapGrants.assume(["lookup"], { regions }).applyTo(notAConstruct, {});
      }).toThrow(/grantee's principal must be a construct/);
    });
  });
});
