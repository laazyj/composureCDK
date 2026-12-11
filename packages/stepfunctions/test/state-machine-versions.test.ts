import { describe, expect, it } from "vitest";
import { Duration } from "aws-cdk-lib";
import { Annotations, Match, Template } from "aws-cdk-lib/assertions";
import { Pass, StateMachineType } from "aws-cdk-lib/aws-stepfunctions";
import type { Alarm } from "aws-cdk-lib/aws-cloudwatch";
import { Construct } from "constructs";
import { assertAssignable, buildFixture, newStack } from "@composurecdk/cdk-testing";
import { assertCopyPreservesState } from "@composurecdk/core/testing";
import { DEFAULT_RETAINED_VERSIONS } from "../src/defaults.js";
import { createStateMachineBuilder } from "../src/state-machine-builder.js";
import {
  canaryDeployment,
  DEFAULT_CANARY_DEPLOYMENT,
  INEFFECTIVE_ROLLBACK_ALARMS_WARNING_ID,
  linearDeployment,
  type StateMachineAliasResult,
} from "../src/state-machine-alias.js";
import { VERSION_PRUNER_TAG_KEY } from "../src/version-pruner.js";

const passThrough = (scope: Construct) => new Pass(scope, "PassThrough");

const buildAndSynth = buildFixture(
  () => createStateMachineBuilder().definition(passThrough).timeout(Duration.minutes(5)),
  "Workflow",
);

const versioned = buildFixture(
  () =>
    createStateMachineBuilder()
      .definition(passThrough)
      .timeout(Duration.minutes(5))
      .publishVersion(),
  "Workflow",
);

describe("versions", () => {
  it("publishes nothing unless asked", () => {
    const { template, result } = buildAndSynth();

    template.resourceCountIs("AWS::StepFunctions::StateMachineVersion", 0);
    expect(result.version).toBeUndefined();
    expect(result.aliases).toEqual({});
  });

  it("publishes a version tied to the state machine's revision", () => {
    const { template } = versioned((b) => b.publishVersion({ description: "release" }));

    template.hasResourceProperties("AWS::StepFunctions::StateMachineVersion", {
      StateMachineArn: { Ref: Match.stringLikeRegexp("^Workflow") },
      StateMachineRevisionId: {
        "Fn::GetAtt": [Match.stringLikeRegexp("^Workflow"), "StateMachineRevisionId"],
      },
      Description: "release",
    });
  });

  it("keeps a replaced version, so an alias can roll back to it", () => {
    const { template } = versioned();

    // Both policies: CloudFormation's validation (W3011) warns on one alone.
    template.hasResource("AWS::StepFunctions::StateMachineVersion", {
      UpdateReplacePolicy: "Retain",
      DeletionPolicy: "Retain",
    });
  });

  it("prunes to the default retention, re-running for each published version", () => {
    const { template, result } = versioned();

    expect(result.versionPruner).toBeDefined();
    expect(result.versionPrunerLogGroup).toBeDefined();
    template.hasResourceProperties("Custom::StepFunctionsVersionPruner", {
      StateMachineArn: { Ref: Match.stringLikeRegexp("^Workflow") },
      Retain: DEFAULT_RETAINED_VERSIONS,
      VersionArn: { "Fn::GetAtt": ["WorkflowVersion", "Arn"] },
    });
  });

  it("takes a custom retention", () => {
    const { template } = versioned((b) => b.publishVersion({ retain: 12 }));

    template.hasResourceProperties("Custom::StepFunctionsVersionPruner", { Retain: 12 });
  });

  it.each([0, 1001, 2.5])("rejects a retention of %s", (retain) => {
    expect(() => versioned((b) => b.publishVersion({ retain }))).toThrow(
      /retain must be a whole number/,
    );
  });

  it("lets the pruner act only on state machines tagged with its own stack's ID", () => {
    const { template } = versioned();

    template.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith(["states:DeleteStateMachineVersion"]),
            Resource: {
              "Fn::Join": ["", Match.arrayWith([Match.stringLikeRegexp(":stateMachine:\\*$")])],
            },
            Condition: {
              StringEquals: {
                [`aws:ResourceTag/${VERSION_PRUNER_TAG_KEY}`]: { Ref: "AWS::StackId" },
              },
            },
          }),
        ]),
      },
    });
    template.hasResourceProperties("AWS::StepFunctions::StateMachine", {
      Tags: Match.arrayWith([{ Key: VERSION_PRUNER_TAG_KEY, Value: { Ref: "AWS::StackId" } }]),
    });
  });

  it("shares one pruner provider across the stack's versioned state machines", () => {
    const stack = newStack();
    const build = (id: string) =>
      createStateMachineBuilder()
        .definition(passThrough)
        .timeout(Duration.minutes(5))
        .publishVersion()
        .build(stack, id);
    const first = build("First");
    const second = build("Second");
    const template = Template.fromStack(stack);

    // The pruner's handler and CDK's provider-framework Lambda, once.
    template.resourceCountIs("AWS::Lambda::Function", 2);
    template.resourceCountIs("Custom::StepFunctionsVersionPruner", 2);
    expect(second.versionPrunerLogGroup).toBe(first.versionPrunerLogGroup);
  });

  it("fails when another construct holds the pruner's id", () => {
    const stack = newStack();
    const impostor = new Construct(stack, "ComposureCDKStepFunctionsVersionPruner");
    new Construct(impostor, "Provider");
    new Construct(impostor, "Logs");

    expect(() =>
      createStateMachineBuilder()
        .definition(passThrough)
        .timeout(Duration.minutes(5))
        .publishVersion()
        .build(stack, "Workflow"),
    ).toThrow(/is not a version pruner/);
  });

  it("supports Express workflows", () => {
    const { template } = versioned((b) => b.stateMachineType(StateMachineType.EXPRESS));

    template.resourceCountIs("AWS::StepFunctions::StateMachineVersion", 1);
  });
});

/** The alarms scoped to the `live` alias, as opposed to the state machine's own. */
const aliasAlarmsIn = (template: Template) =>
  Object.keys(
    template.findResources("AWS::CloudWatch::Alarm", {
      Properties: { Dimensions: Match.arrayWith([{ Name: "Alias", Value: "live" }]) },
    }),
  );

describe("aliases", () => {
  it("requires a published version", () => {
    expect(() => buildAndSynth((b) => b.addAlias("live"))).toThrow(/call \.publishVersion\(\)/);
  });

  it("rejects a duplicate alias", () => {
    expect(() => createStateMachineBuilder().addAlias("live").addAlias("live")).toThrow(
      /already an alias/,
    );
  });

  it("deploys all at once by default, with no rollback alarms", () => {
    const { template } = versioned((b) => b.addAlias("live"));

    expect(aliasAlarmsIn(template)).toHaveLength(0);
    template.hasResourceProperties("AWS::StepFunctions::StateMachineAlias", {
      Name: "live",
      DeploymentPreference: {
        Type: "ALL_AT_ONCE",
        StateMachineVersionArn: { "Fn::GetAtt": ["WorkflowVersion", "Arn"] },
      },
    });
  });

  it("rolls a canary back on its alarms, by name, scoped to the alias", () => {
    const { template, result } = versioned((b) =>
      b.addAlias("live", { deployment: canaryDeployment() }),
    );

    expect(Object.keys(result.aliases.live.alarms).sort()).toEqual([
      "executionsFailed",
      "executionsTimedOut",
    ]);
    expect(aliasAlarmsIn(template)).toHaveLength(2);
    template.hasResourceProperties("AWS::StepFunctions::StateMachineAlias", {
      DeploymentPreference: {
        Type: "CANARY",
        Percentage: DEFAULT_CANARY_DEPLOYMENT.percentage,
        Interval: DEFAULT_CANARY_DEPLOYMENT.interval.toMinutes(),
        StateMachineVersionArn: { "Fn::GetAtt": ["WorkflowVersion", "Arn"] },
        Alarms: [
          { Ref: Match.stringLikeRegexp("ExecutionsFailedAlarm") },
          { Ref: Match.stringLikeRegexp("ExecutionsTimedOutAlarm") },
        ],
      },
    });
  });

  it.each([
    ["a linear shift by default", linearDeployment(), { Type: "LINEAR", Percentage: 20 }],
    [
      "a custom canary",
      canaryDeployment({ percentage: 25, interval: Duration.minutes(15) }),
      { Type: "CANARY", Percentage: 25, Interval: 15 },
    ],
  ])("takes %s", (_label, deployment, expected) => {
    const { template } = versioned((b) => b.addAlias("live", { deployment }));

    template.hasResourceProperties("AWS::StepFunctions::StateMachineAlias", {
      DeploymentPreference: Match.objectLike(expected),
    });
  });

  it("rolls a canary back on nothing when its alarms are disabled", () => {
    const { template } = versioned((b) =>
      b.addAlias("live", { deployment: canaryDeployment(), rollbackAlarms: false }),
    );

    expect(aliasAlarmsIn(template)).toHaveLength(0);
    template.hasResourceProperties("AWS::StepFunctions::StateMachineAlias", {
      DeploymentPreference: Match.objectLike({ Type: "CANARY", Alarms: Match.absent() }),
    });
  });

  it("creates rollback alarms an all-at-once alias asks for", () => {
    const { template } = versioned((b) => b.addAlias("live", { rollbackAlarms: {} }));

    expect(aliasAlarmsIn(template)).toHaveLength(2);
  });

  const short = canaryDeployment({ interval: Duration.minutes(1) });
  it.each([
    [
      "alarms on an all-at-once alias",
      { rollbackAlarms: {} },
      /ALL_AT_ONCE deployment will not roll it back/,
    ],
    [
      "alarms on a short shift",
      { deployment: short },
      /a 1 minute deployment interval is likely to complete/,
    ],
    ["no alarms on a short shift", { deployment: short, rollbackAlarms: false }, undefined],
    [
      "an all-at-once alias's alarms switched off",
      { rollbackAlarms: { enabled: false } },
      undefined,
    ],
    [
      "an all-at-once alias's alarms each switched off",
      { rollbackAlarms: { executionsFailed: false, executionsTimedOut: false } },
      undefined,
    ],
    ["the default", {}, undefined],
    ["a default canary", { deployment: canaryDeployment() }, undefined],
  ] as const)("warns accordingly for %s", (_label, options, warning) => {
    const { stack } = versioned((b) => b.addAlias("live", options));

    const annotations = Annotations.fromStack(stack);
    if (warning) {
      annotations.hasWarning(
        "*",
        Match.stringLikeRegexp(`${warning.source}.*${INEFFECTIVE_ROLLBACK_ALARMS_WARNING_ID}`),
      );
    } else {
      annotations.hasNoWarning("*", Match.anyValue());
    }
  });

  it.each([
    ["an invalid name", "live!", {}, /must be 1–80/],
    ["an all-digit name", "123", {}, /must be 1–80/],
    [
      "a percentage outside 1–99",
      "live",
      { deployment: { type: "LINEAR", percentage: 100, interval: Duration.minutes(1) } },
      /percentage/,
    ],
    [
      "an interval outside 1–2100 minutes",
      "live",
      { deployment: { type: "CANARY", percentage: 10, interval: Duration.seconds(30) } },
      /interval/,
    ],
  ] as const)("rejects %s", (_label, name, options, error) => {
    expect(() => versioned((b) => b.addAlias(name, options))).toThrow(error);
  });

  it("prunes only after every alias has moved", () => {
    const { template } = versioned((b) => b.addAlias("live").addAlias("beta"));

    const [pruner] = Object.values(
      template.findResources("Custom::StepFunctionsVersionPruner"),
    ) as { DependsOn: string[] }[];
    expect(pruner.DependsOn).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^WorkflowAliaslive/),
        expect.stringMatching(/^WorkflowAliasbeta/),
      ]),
    );
  });

  it("preserves the version and aliases across copy()", () => {
    assertCopyPreservesState({
      factory: () =>
        createStateMachineBuilder().definition(passThrough).timeout(Duration.minutes(1)),
      configure: (b) => {
        b.publishVersion().addAlias("live");
      },
      mutate: (b) => {
        b.addAlias("beta");
      },
      build: (b) => b.build(newStack(), "Workflow"),
      inspect: (r) => Object.keys(r.aliases).sort(),
    });
  });
});

// The `@ts-expect-error` lines are the assertions: tsc (the `typecheck`
// target, run before `test`) fails if any of them stops being an error.
describe("alias alarm keys (type-level)", () => {
  it("types rollback alarms as optional and rejects a misspelled or custom key", () => {
    const { result } = versioned((b) => b.addAlias("live", { deployment: canaryDeployment() }));
    const alarms: StateMachineAliasResult["alarms"] = result.aliases.live.alarms;
    const failed = alarms.executionsFailed;

    assertAssignable<Alarm | undefined, typeof failed>();
    // @ts-expect-error -- a rollback alarm may be disabled, so it is not always an Alarm
    assertAssignable<Alarm, typeof failed>();
    expect(failed).toBeDefined();
    // @ts-expect-error -- "executionFailed" is not a rollback alarm key
    expect(alarms.executionFailed).toBeUndefined();
    // @ts-expect-error -- an alias takes no custom alarms
    expect(alarms.aborted).toBeUndefined();
  });
});
