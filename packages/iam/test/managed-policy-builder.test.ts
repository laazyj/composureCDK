import { describe, expect, it } from "vitest";
import { App, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import { assertUntaggable, buildFixture, newStack } from "@composurecdk/cdk-testing";
import { assertCopyPreservesState } from "@composurecdk/core/testing";
import { createManagedPolicyBuilder } from "../src/managed-policy-builder.js";
import { createStatementBuilder, WildcardResourceError } from "../src/statement-builder.js";
import { asForeignRealm } from "./foreign-realm.js";

const buildAndSynth = buildFixture(createManagedPolicyBuilder, "TestPolicy");

describe("ManagedPolicyBuilder", () => {
  it("creates a customer-managed policy with the supplied statements", () => {
    const { template } = buildAndSynth((b) =>
      b.managedPolicyName("ops-boundary").statements([
        new PolicyStatement({
          actions: ["s3:GetObject"],
          resources: ["arn:aws:s3:::my-bucket/*"],
        }),
      ]),
    );

    template.resourceCountIs("AWS::IAM::ManagedPolicy", 1);
    template.hasResourceProperties("AWS::IAM::ManagedPolicy", {
      ManagedPolicyName: "ops-boundary",
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: "Allow",
            Action: "s3:GetObject",
            Resource: "arn:aws:s3:::my-bucket/*",
          }),
        ]),
      }),
    });
  });

  it("appends statements added via addStatements to those from props", () => {
    const { template } = buildAndSynth((b) =>
      b
        .statements([
          new PolicyStatement({
            actions: ["s3:GetObject"],
            resources: ["arn:aws:s3:::bucket-a/*"],
          }),
        ])
        .addStatements([
          createStatementBuilder()
            .allow()
            .actions(["s3:PutObject"])
            .resources(["arn:aws:s3:::bucket-b/*"]),
        ]),
    );

    template.hasResourceProperties("AWS::IAM::ManagedPolicy", {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({ Action: "s3:GetObject" }),
          Match.objectLike({ Action: "s3:PutObject" }),
        ]),
      }),
    });
  });

  // See the matching case on RoleBuilder: `addStatements` is public API a
  // consumer calls with builders it constructed itself, so the ESM/CJS realm
  // boundary (ADR-0007) can sit across this call.
  it("builds StatementBuilders that came from another realm, guard included", () => {
    const { template } = buildAndSynth((b) =>
      b.addStatements([
        asForeignRealm(
          createStatementBuilder()
            .allow()
            .actions(["s3:PutObject"])
            .resources(["arn:aws:s3:::bucket-b/*"]),
        ),
      ]),
    );

    template.hasResourceProperties("AWS::IAM::ManagedPolicy", {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([Match.objectLike({ Action: "s3:PutObject" })]),
      }),
    });

    expect(() =>
      buildAndSynth((b) =>
        b.addStatements([
          asForeignRealm(
            createStatementBuilder().allow().actions(["ec2:DescribeInstances"]).resources(["*"]),
          ),
        ]),
      ),
    ).toThrow(WildcardResourceError);
  });

  describe("[COPY_STATE]", () => {
    it("preserves #extraStatements across .copy()", () => {
      assertCopyPreservesState({
        factory: () => createManagedPolicyBuilder().managedPolicyName("test"),
        configure: (b) => {
          b.addStatements([
            new PolicyStatement({
              actions: ["s3:GetObject"],
              resources: ["arn:aws:s3:::bucket-1/*"],
            }),
          ]);
        },
        mutate: (b) => {
          b.addStatements([
            new PolicyStatement({
              actions: ["s3:PutObject"],
              resources: ["arn:aws:s3:::bucket-2/*"],
            }),
          ]);
        },
        build: (b) => b.build(new Stack(new App(), "S"), "Policy"),
        inspect: (r) => {
          const stack = Stack.of(r.policy);
          const policies = Template.fromStack(stack).findResources("AWS::IAM::ManagedPolicy");
          const entry = Object.values(policies)[0] as
            { Properties: { PolicyDocument: { Statement: { Action: string }[] } } } | undefined;
          return (entry?.Properties.PolicyDocument.Statement ?? []).map((s) => s.Action).sort();
        },
      });
    });
  });
});

describe("tagging", () => {
  it("creates nothing aws-cdk-lib can tag", () => {
    assertUntaggable(
      createManagedPolicyBuilder()
        .statements([new PolicyStatement({ actions: ["s3:GetObject"], resources: ["*"] })])
        .build(newStack(), "Policy"),
    );
  });
});
