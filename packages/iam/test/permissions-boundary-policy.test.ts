import { describe, expect, it } from "vitest";
import * as cdk from "aws-cdk-lib";
import {
  App,
  BOOTSTRAP_QUALIFIER_CONTEXT,
  CfnResource,
  DefaultStackSynthesizer,
  NestedStack,
  Stack,
  type StackProps,
  Stage,
} from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { AccountRootPrincipal, ManagedPolicy, Role, User } from "aws-cdk-lib/aws-iam";
import { Topic } from "aws-cdk-lib/aws-sns";
import { TEST_ACCOUNT, newStack, testEnv } from "@composurecdk/cdk-testing";
import { permissionsBoundaryPolicy } from "../src/policies/permissions-boundary-policy.js";

// `PermissionsBoundary` and `IStackSynthesizer.bootstrapQualifier` (2.54.0) and
// `crossRegionReferences` (2.50.0) postdate this package's aws-cdk-lib floor, so
// probe for the first rather than import it, gate on it, and pass the props
// through a cast the floor's types don't check.
const PermissionsBoundary = (cdk as Record<string, unknown>).PermissionsBoundary as
  { fromName(name: string): object } | undefined;
const isModern = PermissionsBoundary !== undefined;

/** A name with the qualifier, account and region placeholders; not one the CDK CLI creates. */
const NAME = "pb-${Qualifier}-${AWS::AccountId}-${AWS::Region}";

/** The ARN the policy renders for `name` in a stack on `testEnv`. */
const boundary = (name: string) => ({
  "Fn::Join": ["", ["arn:", { Ref: "AWS::Partition" }, `:iam::${TEST_ACCOUNT}:policy/${name}`]],
});

const addRole = (scope: Stack, id = "Role") =>
  new Role(scope, id, { assumedBy: new AccountRootPrincipal() });

/** The `PermissionsBoundary` of every resource of `type` in `stack`, by logical ID. */
function boundaries(stack: Stack, type = "AWS::IAM::Role"): Record<string, unknown> {
  const resources = Template.fromStack(stack).findResources(type);
  return Object.fromEntries(
    Object.entries(resources).map(([id, r]) => [
      id,
      (r.Properties as Record<string, unknown> | undefined)?.PermissionsBoundary,
    ]),
  );
}

describe("permissionsBoundaryPolicy", () => {
  it("bounds every role and user, filling the name's placeholders from the stack", () => {
    const app = new App();
    const stack = new Stack(app, "Stack", { env: testEnv("eu-west-2") });
    addRole(stack);
    new User(stack, "User");
    new CfnResource(stack, "Bare", { type: "AWS::IAM::User" });
    permissionsBoundaryPolicy(app, { name: NAME });

    const expected = boundary(`pb-hnb659fds-${TEST_ACCOUNT}-eu-west-2`);
    expect(Object.values(boundaries(stack))).toEqual([expected]);
    expect(Object.values(boundaries(stack, "AWS::IAM::User"))).toEqual([expected, expected]);
  });

  it.runIf(isModern)("bounds the cross-region export roles CDK adds after Aspects run", () => {
    const app = new App();
    const crossRegion = (region: string) =>
      ({ env: testEnv(region), crossRegionReferences: true }) as StackProps;
    const producer = new Stack(app, "Producer", crossRegion("us-east-1"));
    const consumer = new Stack(app, "Consumer", crossRegion("eu-west-2"));
    const topic = new Topic(producer, "Topic");
    new CfnResource(consumer, "Reader", {
      type: "AWS::SSM::Parameter",
      properties: { Type: "String", Value: topic.topicArn },
    });
    permissionsBoundaryPolicy(app, { name: "pb" });

    for (const stack of [producer, consumer]) {
      const roles = boundaries(stack);
      expect(Object.keys(roles)).toEqual([
        expect.stringMatching(/^CustomCrossRegionExport(Writer|Reader)CustomResourceProviderRole/),
      ]);
      expect(Object.values(roles)).toEqual([boundary("pb")]);
    }
  });

  it.runIf(isModern)("keeps the boundary a Stack's own permissionsBoundary sets", () => {
    const app = new App();
    const stack = new Stack(app, "Stack", {
      env: testEnv("eu-west-2"),
      permissionsBoundary: PermissionsBoundary?.fromName("stack-pb"),
    } as StackProps);
    addRole(stack);
    permissionsBoundaryPolicy(app, { name: "app-pb" });

    expect(Object.values(boundaries(stack))).toEqual([boundary("stack-pb")]);
  });

  it("keeps a boundary a role already has, set on the role", () => {
    const app = new App();
    const stack = new Stack(app, "Stack", { env: testEnv("eu-west-2") });
    new Role(stack, "FromProp", {
      assumedBy: new AccountRootPrincipal(),
      permissionsBoundary: ManagedPolicy.fromManagedPolicyName(stack, "RolePb", "role-pb"),
    });
    new CfnResource(stack, "Raw", {
      type: "AWS::IAM::Role",
      properties: { AssumeRolePolicyDocument: {}, PermissionsBoundary: "raw-pb" },
    });
    permissionsBoundaryPolicy(app, { name: "app-pb" });

    expect(Object.values(boundaries(stack))).toEqual([boundary("role-pb"), "raw-pb"]);
  });

  it.runIf(isModern)("reads the qualifier from the stack's synthesizer first", () => {
    const app = new App({ context: { [BOOTSTRAP_QUALIFIER_CONTEXT]: "custom" } });
    const stack = new Stack(app, "Stack", {
      env: testEnv("eu-west-2"),
      synthesizer: new DefaultStackSynthesizer({ qualifier: "fromsynth" }),
    });
    addRole(stack);
    permissionsBoundaryPolicy(app, { name: "pb-${Qualifier}" });

    expect(Object.values(boundaries(stack))).toEqual([boundary("pb-fromsynth")]);
  });

  it("reads the qualifier from the app's bootstrap-qualifier context", () => {
    const app = new App({ context: { [BOOTSTRAP_QUALIFIER_CONTEXT]: "custom" } });
    const stack = new Stack(app, "Stack", { env: testEnv("eu-west-2") });
    addRole(stack);
    // The account-wide name `cdk bootstrap --example-permissions-boundary` creates.
    permissionsBoundaryPolicy(app, { name: "cdk-${Qualifier}-permissions-boundary" });

    expect(Object.values(boundaries(stack))).toEqual([boundary("cdk-custom-permissions-boundary")]);
  });

  it("resolves an environment-agnostic stack's account and region at deploy", () => {
    const app = new App();
    const stack = new Stack(app, "Stack");
    addRole(stack);
    permissionsBoundaryPolicy(app, { name: NAME });

    expect(Object.values(boundaries(stack))).toEqual([
      {
        "Fn::Join": [
          "",
          [
            "arn:",
            { Ref: "AWS::Partition" },
            ":iam::",
            { Ref: "AWS::AccountId" },
            ":policy/pb-hnb659fds-",
            { Ref: "AWS::AccountId" },
            "-",
            { Ref: "AWS::Region" },
          ],
        ],
      },
    ]);
  });

  it("fails synth on an unbounded role in a nested stack, whose template hash is already fixed", () => {
    const app = new App();
    const stack = new Stack(app, "Stack", { env: testEnv("eu-west-2") });
    const nested = new NestedStack(stack, "Nested");
    addRole(nested);
    new Role(nested, "Bounded", {
      assumedBy: new AccountRootPrincipal(),
      permissionsBoundary: ManagedPolicy.fromManagedPolicyName(nested, "Pb", "role-pb"),
    });
    permissionsBoundaryPolicy(app, { name: "pb" });

    let message = "";
    try {
      app.synth();
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(
      'Stack/Nested/Role/Resource: AWS::IAM::Role has no permissions boundary. It is in nested stack "Stack/Nested"',
    );
    expect(message).not.toContain("Bounded");
  });

  it("leaves everything under an excluded scope alone", () => {
    const app = new App();
    const kept = new Stack(app, "Kept", { env: testEnv("eu-west-2") });
    const skipped = new Stack(app, "Skipped", { env: testEnv("eu-west-2") });
    addRole(kept, "Bounded");
    const single = addRole(kept, "Single");
    addRole(skipped);
    permissionsBoundaryPolicy(app, { name: "pb", exclude: [skipped, single] });

    expect(Object.values(boundaries(kept))).toEqual([boundary("pb"), undefined]);
    expect(Object.values(boundaries(skipped))).toEqual([undefined]);
  });

  it("covers roles added after the policy is installed, on a scope below the app", () => {
    const stack = newStack({ env: testEnv("eu-west-2") });
    permissionsBoundaryPolicy(stack, { name: "pb" });
    addRole(stack);

    expect(Object.values(boundaries(stack))).toEqual([boundary("pb")]);
  });

  it("fails synth on a role in a nested Stage the policy cannot reach in time", () => {
    const app = new App();
    const stage = new Stage(app, "Prod");
    addRole(new Stack(stage, "Stack", { env: testEnv("eu-west-2") }));
    permissionsBoundaryPolicy(app, { name: "pb" });

    expect(() => app.synth()).toThrow(
      'Prod/Stack/Role/Resource: AWS::IAM::Role has no permissions boundary. It is in Stage "Prod"',
    );
  });

  it("passes a nested Stage the policy is also called on", () => {
    const app = new App();
    const stage = new Stage(app, "Prod");
    const stack = new Stack(stage, "Stack", { env: testEnv("eu-west-2") });
    addRole(stack);
    permissionsBoundaryPolicy(app, { name: "pb" });
    permissionsBoundaryPolicy(stage, { name: "pb" });

    expect(() => app.synth()).not.toThrow();
    expect(Object.values(boundaries(stack))).toEqual([boundary("pb")]);
  });

  it("throws on an empty name", () => {
    expect(() => {
      permissionsBoundaryPolicy(new App(), { name: "" });
    }).toThrow("name must not be empty");
  });
});
