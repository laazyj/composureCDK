import { describe, it, expect } from "vitest";

import { Annotations, Match } from "aws-cdk-lib/assertions";
import { type Alarm, Metric } from "aws-cdk-lib/aws-cloudwatch";
import { type CfnBudget } from "aws-cdk-lib/aws-budgets";
import { assertAssignable, buildFixture, newStack, testEnv } from "@composurecdk/cdk-testing";
import { compose, ref } from "@composurecdk/core";
import {
  type AlarmDefinitionBuilder,
  type AlarmLabels,
  alarmName,
  alarmNamePolicy,
  type WithCustomAlarms,
} from "@composurecdk/cloudwatch";
import { type BudgetBuilderResult, createBudgetBuilder } from "../src/budget-builder.js";

const buildAndSynth = buildFixture(
  () => createBudgetBuilder().budgetName("Account").limit({ amount: 1000 }),
  "AccountBudget",
  { stackProps: { env: testEnv("us-east-1") } },
);

function customCpuAlarm(a: AlarmDefinitionBuilder<CfnBudget>) {
  return a
    .metric(
      () =>
        new Metric({
          namespace: "AWS/Billing",
          metricName: "EstimatedCharges",
          dimensionsMap: { Currency: "USD", ServiceName: "AmazonEC2" },
          statistic: "Maximum",
        }),
    )
    .threshold(500)
    .greaterThan()
    .description("EC2 estimated charges exceeded $500.");
}

describe("recommended alarms", () => {
  describe("defaults", () => {
    it("creates no alarms when recommendedAlarms is not configured", () => {
      const { result, template } = buildAndSynth();

      expect(result.alarms).toEqual({});
      template.resourceCountIs("AWS::CloudWatch::Alarm", 0);
    });

    it("creates the EstimatedCharges alarm when opted in", () => {
      const { result, template } = buildAndSynth((b) => {
        b.recommendedAlarms({ estimatedCharges: { threshold: 50 } });
      });

      expect(result.alarms.estimatedCharges).toBeDefined();
      template.resourceCountIs("AWS::CloudWatch::Alarm", 1);
    });

    it("carries the EstimatedCharges alarm's labels to the alarm policies", () => {
      const seen: AlarmLabels[] = [];
      buildAndSynth((b, stack) => {
        b.recommendedAlarms({ estimatedCharges: { threshold: 50, labels: { class: "cost" } } });
        alarmNamePolicy(stack, {
          rules: [
            {
              match: (ctx) => {
                seen.push(ctx.labels);
                return false;
              },
            },
          ],
        });
      });

      expect(seen).toEqual([{ class: "cost" }]);
    });

    it("creates EstimatedCharges with AWS-recommended metric shape", () => {
      const { template } = buildAndSynth((b) => {
        b.recommendedAlarms({ estimatedCharges: { threshold: 50 } });
      });

      template.hasResourceProperties("AWS::CloudWatch::Alarm", {
        MetricName: "EstimatedCharges",
        Namespace: "AWS/Billing",
        Threshold: 50,
        ComparisonOperator: "GreaterThanThreshold",
        EvaluationPeriods: 1,
        DatapointsToAlarm: 1,
        Statistic: "Maximum",
        Period: 21600,
        Dimensions: Match.arrayWith([Match.objectLike({ Name: "Currency", Value: "USD" })]),
      });
    });

    it("includes threshold and currency in the alarm description", () => {
      const { template } = buildAndSynth((b) => {
        b.recommendedAlarms({ estimatedCharges: { threshold: 50, currency: "GBP" } });
      });

      template.hasResourceProperties("AWS::CloudWatch::Alarm", {
        AlarmDescription: Match.stringLikeRegexp("estimated charges exceeded 50 GBP"),
      });
    });
  });

  describe("customisation", () => {
    it("honours a custom currency dimension", () => {
      const { template } = buildAndSynth((b) => {
        b.recommendedAlarms({ estimatedCharges: { threshold: 25, currency: "GBP" } });
      });

      template.hasResourceProperties("AWS::CloudWatch::Alarm", {
        Dimensions: Match.arrayWith([Match.objectLike({ Name: "Currency", Value: "GBP" })]),
      });
    });

    it("rejects an unknown ISO 4217 currency", () => {
      expect(() =>
        buildAndSynth((b) => {
          b.recommendedAlarms({ estimatedCharges: { threshold: 25, currency: "ZZZ" } });
        }),
      ).toThrow(/not a recognised AWS Budgets currency/);
    });

    it("honours a configured alarmName", () => {
      const { template } = buildAndSynth((b) => {
        b.recommendedAlarms({
          estimatedCharges: { threshold: 50, alarmName: alarmName("acct-charges") },
        });
      });

      template.hasResourceProperties("AWS::CloudWatch::Alarm", { AlarmName: "acct-charges" });
    });

    it("honours custom evaluation/datapoints overrides", () => {
      const { template } = buildAndSynth((b) => {
        b.recommendedAlarms({
          estimatedCharges: { threshold: 100, evaluationPeriods: 3, datapointsToAlarm: 2 },
        });
      });

      template.hasResourceProperties("AWS::CloudWatch::Alarm", {
        EvaluationPeriods: 3,
        DatapointsToAlarm: 2,
      });
    });
  });

  describe("disabling", () => {
    it("recommendedAlarms(false) suppresses the recommended alarm", () => {
      const { result, template } = buildAndSynth((b) => {
        b.recommendedAlarms(false);
      });

      expect(result.alarms).toEqual({});
      template.resourceCountIs("AWS::CloudWatch::Alarm", 0);
    });

    it("recommendedAlarms({ enabled: false }) suppresses the recommended alarm", () => {
      const { result, template } = buildAndSynth((b) => {
        b.recommendedAlarms({
          enabled: false,
          estimatedCharges: { threshold: 50 },
        });
      });

      expect(result.alarms).toEqual({});
      template.resourceCountIs("AWS::CloudWatch::Alarm", 0);
    });

    it("estimatedCharges: false suppresses just the recommended alarm", () => {
      const { result, template } = buildAndSynth((b) => {
        b.recommendedAlarms({ enabled: true, estimatedCharges: false });
      });

      expect(result.alarms).toEqual({});
      template.resourceCountIs("AWS::CloudWatch::Alarm", 0);
    });
  });

  describe("custom alarms via addAlarm", () => {
    it("creates a custom alarm even when recommended alarms are disabled", () => {
      const { result, template } = buildAndSynth((b) => {
        b.recommendedAlarms(false).addAlarm("ec2EstimatedCharges", customCpuAlarm);
      });

      expect(result.alarms.ec2EstimatedCharges).toBeDefined();
      template.resourceCountIs("AWS::CloudWatch::Alarm", 1);
      template.hasResourceProperties("AWS::CloudWatch::Alarm", {
        Dimensions: Match.arrayWith([
          Match.objectLike({ Name: "ServiceName", Value: "AmazonEC2" }),
        ]),
        Threshold: 500,
      });
    });

    it("creates custom alarms alongside recommended alarms", () => {
      const { result, template } = buildAndSynth((b) => {
        b.recommendedAlarms({ estimatedCharges: { threshold: 1000 } }).addAlarm(
          "ec2EstimatedCharges",
          customCpuAlarm,
        );
      });

      expect(result.alarms.estimatedCharges).toBeDefined();
      expect(result.alarms.ec2EstimatedCharges).toBeDefined();
      template.resourceCountIs("AWS::CloudWatch::Alarm", 2);
    });
  });

  describe("region warning", () => {
    it("emits a warning when alarms would be created outside us-east-1", () => {
      const { stack } = buildAndSynth(
        (b) => b.recommendedAlarms({ estimatedCharges: { threshold: 50 } }),
        { stackProps: { env: testEnv("eu-west-1") } },
      );

      const warnings = Annotations.fromStack(stack).findWarning(
        "*",
        Match.stringLikeRegexp('deployed in "eu-west-1"'),
      );
      expect(warnings.length).toBeGreaterThan(0);
    });

    it("emits no warning in us-east-1", () => {
      const { stack } = buildAndSynth((b) =>
        b.recommendedAlarms({ estimatedCharges: { threshold: 50 } }),
      );

      const warnings = Annotations.fromStack(stack).findWarning(
        "*",
        Match.stringLikeRegexp("AWS/Billing EstimatedCharges"),
      );
      expect(warnings).toHaveLength(0);
    });

    it("emits no warning when the stack region is an unresolved token", () => {
      const { stack } = buildAndSynth(
        (b) => b.recommendedAlarms({ estimatedCharges: { threshold: 50 } }),
        { stackProps: {} },
      );

      const warnings = Annotations.fromStack(stack).findWarning(
        "*",
        Match.stringLikeRegexp("AWS/Billing EstimatedCharges"),
      );
      expect(warnings).toHaveLength(0);
    });

    it("emits no warning when no alarms are created (alarms disabled, no custom alarms)", () => {
      const { stack } = buildAndSynth(undefined, { stackProps: { env: testEnv("eu-west-1") } });

      const warnings = Annotations.fromStack(stack).findWarning(
        "*",
        Match.stringLikeRegexp("AWS/Billing EstimatedCharges"),
      );
      expect(warnings).toHaveLength(0);
    });

    it("warns on the custom-alarm-only path outside us-east-1", () => {
      const { stack } = buildAndSynth(
        (b) => b.recommendedAlarms(false).addAlarm("ec2EstimatedCharges", customCpuAlarm),
        { stackProps: { env: testEnv("eu-west-1") } },
      );

      const warnings = Annotations.fromStack(stack).findWarning(
        "*",
        Match.stringLikeRegexp('deployed in "eu-west-1"'),
      );
      expect(warnings.length).toBeGreaterThan(0);
    });
  });
});

describe("addAlarms", () => {
  it("adds each entry as a custom alarm under its key", () => {
    const { result, template } = buildAndSynth((b) => {
      b.recommendedAlarms(false).addAlarms({
        ec2EstimatedCharges: customCpuAlarm,
        ec2EstimatedChargesHigh: (a) => customCpuAlarm(a).threshold(900),
      });
    });

    expect(Object.keys(result.alarms)).toEqual(["ec2EstimatedCharges", "ec2EstimatedChargesHigh"]);
    template.resourceCountIs("AWS::CloudWatch::Alarm", 2);
  });
});

describe("typed alarm keys", () => {
  it("types a recommended key as Alarm | undefined, and rejects a misspelled one", () => {
    const { result } = buildAndSynth((b) => {
      b.recommendedAlarms({ estimatedCharges: { threshold: 50 } });
    });
    const typed: BudgetBuilderResult = result;
    const charges = typed.alarms.estimatedCharges;

    assertAssignable<Alarm | undefined, typeof charges>();
    // @ts-expect-error -- a recommended alarm is off unless configured, so it is not always an Alarm
    assertAssignable<Alarm, typeof charges>();
    expect(charges).toBeDefined();
    // @ts-expect-error -- "estimatedCharge" is not a budget alarm key
    expect(typed.alarms.estimatedCharge).toBeUndefined();
  });

  it("resolves a declared custom key through a typed ref, and rejects an undeclared one", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    const system = compose(
      {
        budget: createBudgetBuilder()
          .budgetName("Account")
          .limit({ amount: 1000 })
          .addAlarm("ec2EstimatedCharges", customCpuAlarm),
        consumer: {
          build: (_scope: unknown, _id: string, context: Record<string, object>) => ({
            alarm: ref(
              "budget",
              (r: WithCustomAlarms<BudgetBuilderResult, "ec2EstimatedCharges">) => {
                // @ts-expect-error -- "ec2EstimatedCharge" was not declared as a custom key
                expect(r.alarms.ec2EstimatedCharge).toBeUndefined();
                return r.alarms.ec2EstimatedCharges;
              },
            ).resolve(context),
          }),
        },
      },
      { budget: [], consumer: ["budget"] },
    );

    const built = system.build(stack, "System");
    assertAssignable<Alarm, typeof built.consumer.alarm>();
    expect(built.consumer.alarm).toBe(built.budget.alarms.ec2EstimatedCharges);
  });
});
