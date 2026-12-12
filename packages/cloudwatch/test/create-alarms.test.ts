import { describe, it, expect } from "vitest";
import { App, Duration, NestedStack, Stack } from "aws-cdk-lib";
import {
  ComparisonOperator,
  MathExpression,
  Metric,
  TreatMissingData,
} from "aws-cdk-lib/aws-cloudwatch";
import { Match, Template } from "aws-cdk-lib/assertions";
import { alarmLabelsOf } from "../src/alarm-labels.js";
import { alarmName } from "../src/alarm-name.js";
import { createAlarms } from "../src/create-alarms.js";
import type { AlarmDefinition } from "../src/alarm-definition.js";

function makeDefinition(overrides: Partial<AlarmDefinition> & { key: string }): AlarmDefinition {
  return {
    metric: new Metric({ namespace: "Test", metricName: "Count", period: Duration.minutes(1) }),
    threshold: 0,
    comparisonOperator: ComparisonOperator.GREATER_THAN_THRESHOLD,
    evaluationPeriods: 1,
    datapointsToAlarm: 1,
    treatMissingData: TreatMissingData.NOT_BREACHING,
    description: "Test alarm",
    labels: {},
    ...overrides,
  };
}

describe("createAlarms", () => {
  it("creates CDK alarms from definitions", () => {
    const stack = new Stack(new App(), "TestStack");
    const definitions = [makeDefinition({ key: "errors" }), makeDefinition({ key: "throttles" })];

    const result = createAlarms(stack, "MyFunc", definitions);
    const template = Template.fromStack(stack);

    template.resourceCountIs("AWS::CloudWatch::Alarm", 2);
    expect(Object.keys(result)).toEqual(["errors", "throttles"]);
  });

  it("labels each alarm from its definition, without rendering the labels", () => {
    const stack = new Stack(new App(), "TestStack");
    const result = createAlarms(stack, "MyFunc", [
      makeDefinition({ key: "rejected", labels: { class: "caller" } }),
      makeDefinition({ key: "errors" }),
    ]);

    expect(alarmLabelsOf(result.rejected)).toEqual({ class: "caller" });
    expect(alarmLabelsOf(result.errors)).toEqual({});
    expect(JSON.stringify(Template.fromStack(stack).toJSON())).not.toContain("caller");
  });

  it("gives alarms in a nested stack a literal default name", () => {
    const nested = new NestedStack(new Stack(new App(), "TestStack"), "Nested");

    createAlarms(nested, "Fn", [makeDefinition({ key: "errors" })]);

    Template.fromStack(nested).hasResourceProperties("AWS::CloudWatch::Alarm", {
      AlarmName: "test-stack/nested/fn/errors",
    });
  });

  it("returns record with correct keys", () => {
    const stack = new Stack(new App(), "TestStack");
    const definitions = [
      makeDefinition({ key: "errors" }),
      makeDefinition({ key: "concurrentExecutions" }),
    ];

    const result = createAlarms(stack, "Fn", definitions);

    expect(result.errors).toBeDefined();
    expect(result.concurrentExecutions).toBeDefined();
  });

  it("returns empty record for empty definitions", () => {
    const stack = new Stack(new App(), "TestStack");

    const result = createAlarms(stack, "Fn", []);
    const template = Template.fromStack(stack);

    expect(result).toEqual({});
    template.resourceCountIs("AWS::CloudWatch::Alarm", 0);
  });

  it("uses capitalize(key) + Alarm suffix for construct IDs", () => {
    const stack = new Stack(new App(), "TestStack");
    const definitions = [makeDefinition({ key: "errors" })];

    createAlarms(stack, "MyFunc", definitions);
    const template = Template.fromStack(stack);

    // The construct ID "MyFuncErrorsAlarm" should appear in the logical ID
    const alarms = template.findResources("AWS::CloudWatch::Alarm");
    const logicalIds = Object.keys(alarms);
    expect(logicalIds.some((id) => id.startsWith("MyFuncErrorsAlarm"))).toBe(true);
  });

  it("sanitises the key in a derived construct ID", () => {
    const stack = new Stack(new App(), "TestStack");
    const result = createAlarms(stack, "MyFunc", [makeDefinition({ key: "errors/5xx" })]);

    expect(result["errors/5xx"].node.id).toBe("MyFuncErrors-5xxAlarm");
  });

  it("throws when a key carries a leaked token", () => {
    const stack = new Stack(new App(), "TestStack");
    expect(() =>
      createAlarms(stack, "MyFunc", [makeDefinition({ key: "${Token[TOKEN.1]}" })]),
    ).toThrow(/unresolved CDK token/);
  });

  it("uses an explicit constructId verbatim, leaving alarmName to derive its default", () => {
    const stack = new Stack(new App(), "MyServiceStack");
    const definitions = [makeDefinition({ key: "errors", constructId: "LegacyErrorsAlarm" })];

    createAlarms(stack, "siteAlerts", definitions);
    const template = Template.fromStack(stack);

    const logicalIds = Object.keys(template.findResources("AWS::CloudWatch::Alarm"));
    expect(logicalIds.some((id) => id.startsWith("LegacyErrorsAlarm"))).toBe(true);
    // The default formula must NOT be used when constructId is supplied...
    expect(logicalIds.some((id) => id.startsWith("siteAlertsErrorsAlarm"))).toBe(false);
    // ...and the override is independent of alarmName, which still derives its default.
    template.hasResourceProperties("AWS::CloudWatch::Alarm", {
      AlarmName: "my-service-stack/site-alerts/errors",
    });
  });

  it("throws when a supplied constructId is empty", () => {
    const stack = new Stack(new App(), "TestStack");
    const definitions = [makeDefinition({ key: "errors", constructId: "" })];

    expect(() => createAlarms(stack, "MyFunc", definitions)).toThrow(
      'Alarm "errors": constructId, when set, must be non-empty.',
    );
  });

  it("derives a default AlarmName from stack/id/key when none is supplied", () => {
    const stack = new Stack(new App(), "MyServiceStack");
    createAlarms(stack, "siteAlerts", [makeDefinition({ key: "errors" })]);
    const template = Template.fromStack(stack);
    template.hasResourceProperties("AWS::CloudWatch::Alarm", {
      AlarmName: "my-service-stack/site-alerts/errors",
    });
  });

  it("uses an explicit alarmName verbatim when supplied on the definition", () => {
    const stack = new Stack(new App(), "MyServiceStack");
    createAlarms(stack, "siteAlerts", [
      makeDefinition({ key: "errors", alarmName: alarmName("custom-name") }),
    ]);
    Template.fromStack(stack).hasResourceProperties("AWS::CloudWatch::Alarm", {
      AlarmName: "custom-name",
    });
  });

  it("creates an alarm from a MathExpression metric", () => {
    const stack = new Stack(new App(), "TestStack");
    const errors = new Metric({
      namespace: "Test",
      metricName: "Errors",
      period: Duration.minutes(1),
    });
    const invocations = new Metric({
      namespace: "Test",
      metricName: "Invocations",
      period: Duration.minutes(1),
    });

    const result = createAlarms(stack, "Fn", [
      makeDefinition({
        key: "errorRate",
        metric: new MathExpression({
          expression: "IF(invocations > 0, errors / invocations, 0)",
          usingMetrics: { errors, invocations },
          period: Duration.minutes(1),
        }),
        threshold: 0.05,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      }),
    ]);

    expect(result.errorRate).toBeDefined();
    Template.fromStack(stack).hasResourceProperties("AWS::CloudWatch::Alarm", {
      // Math-expression alarms are emitted as a Metrics array, not the
      // top-level MetricName/Namespace/Statistic of a single-metric alarm.
      MetricName: Match.absent(),
      Statistic: Match.absent(),
      Metrics: Match.arrayWith([
        Match.objectLike({ Expression: "IF(invocations > 0, errors / invocations, 0)" }),
      ]),
    });
  });

  it("applies all definition properties to the alarm", () => {
    const stack = new Stack(new App(), "TestStack");
    const definitions = [
      makeDefinition({
        key: "custom",
        threshold: 42,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 5,
        datapointsToAlarm: 3,
        treatMissingData: TreatMissingData.BREACHING,
        description: "Custom alarm description",
      }),
    ];

    createAlarms(stack, "Fn", definitions);
    const template = Template.fromStack(stack);

    template.hasResourceProperties("AWS::CloudWatch::Alarm", {
      Threshold: 42,
      ComparisonOperator: "GreaterThanOrEqualToThreshold",
      EvaluationPeriods: 5,
      DatapointsToAlarm: 3,
      TreatMissingData: "breaching",
      AlarmDescription: "Custom alarm description",
    });
  });
});
