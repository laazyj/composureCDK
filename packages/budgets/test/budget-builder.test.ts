import { describe, it, expect } from "vitest";
import { Stack, TagManager } from "aws-cdk-lib";
import { Annotations, Match, Template } from "aws-cdk-lib/assertions";
import { Metric } from "aws-cdk-lib/aws-cloudwatch";
import { AnyPrincipal, Effect, PolicyStatement } from "aws-cdk-lib/aws-iam";
import { Topic } from "aws-cdk-lib/aws-sns";
import { newStack, testEnv } from "@composurecdk/cdk-testing";
import { ref } from "@composurecdk/core";
import { assertCopyPreservesState } from "@composurecdk/core/testing";
import { createBudgetBuilder } from "../src/budget-builder.js";
import { email } from "../src/email.js";
import type { NotifySubscribers } from "../src/notifications.js";

describe("BudgetBuilder", () => {
  describe("build", () => {
    it("returns a result exposing budget, topicPolicies, and alarms", () => {
      const stack = newStack();
      const result = createBudgetBuilder()
        .budgetName("Test")
        .limit({ amount: 10 })
        .build(stack, "TestBudget");

      expect(result.budget).toBeDefined();
      expect(result.topicPolicies).toEqual({});
      expect(result.alarms).toEqual({});
    });

    it("creates exactly one AWS::Budgets::Budget", () => {
      const stack = newStack();
      createBudgetBuilder().limit({ amount: 10 }).build(stack, "TestBudget");

      Template.fromStack(stack).resourceCountIs("AWS::Budgets::Budget", 1);
    });

    it("applies MONTHLY / COST / USD defaults", () => {
      const stack = newStack();
      createBudgetBuilder()
        .budgetName("Default")
        .limit({ amount: 50 })
        .build(stack, "DefaultBudget");

      Template.fromStack(stack).hasResourceProperties("AWS::Budgets::Budget", {
        Budget: Match.objectLike({
          BudgetName: "Default",
          BudgetType: "COST",
          TimeUnit: "MONTHLY",
          BudgetLimit: { Amount: 50, Unit: "USD" },
        }),
      });
    });

    it("honours a caller-supplied limit unit", () => {
      const stack = newStack();
      createBudgetBuilder().limit({ amount: 25, unit: "GBP" }).build(stack, "GbpBudget");

      Template.fromStack(stack).hasResourceProperties("AWS::Budgets::Budget", {
        Budget: Match.objectLike({
          BudgetLimit: { Amount: 25, Unit: "GBP" },
        }),
      });
    });

    it("passes costFilters through to CloudFormation", () => {
      const stack = newStack();
      createBudgetBuilder()
        .limit({ amount: 10 })
        .costFilters({ Service: ["AmazonEC2"] })
        .build(stack, "FilteredBudget");

      Template.fromStack(stack).hasResourceProperties("AWS::Budgets::Budget", {
        Budget: Match.objectLike({
          CostFilters: { Service: ["AmazonEC2"] },
        }),
      });
    });
  });

  describe("validation", () => {
    it("throws when a COST budget has no limit", () => {
      const stack = newStack();

      expect(() => createBudgetBuilder().build(stack, "BadBudget")).toThrow(/limit\(/);
    });

    it("does not require a limit for RI_UTILIZATION budgets", () => {
      const stack = newStack();

      expect(() =>
        createBudgetBuilder().budgetType("RI_UTILIZATION").build(stack, "RiBudget"),
      ).not.toThrow();
    });

    it("throws when a percentage notification has no subscribers", () => {
      expect(() => createBudgetBuilder().notifyOnActual(80, {})).toThrow(/at least one subscriber/);
    });

    it("throws when withRecommendedThresholds() is called with no subscribers", () => {
      expect(() => createBudgetBuilder().withRecommendedThresholds({})).toThrow(
        /at least one subscriber/,
      );
    });

    it("throws when a notification has more than 10 email subscribers", () => {
      const stack = newStack();
      const eleven = Array.from({ length: 11 }, (_, i) => email(`a${String(i)}@x.co`));

      const builder = createBudgetBuilder()
        .limit({ amount: 50 })
        .notifyOnActual(80, { emails: eleven });

      expect(() => builder.build(stack, "TooMany")).toThrow(/at most 10 email subscribers/);
    });

    it("permits 1 SNS + 10 EMAIL on a single notification (AWS-documented max)", () => {
      const stack = newStack();
      const topic = new Topic(stack, "AlertsTopic");
      const ten = Array.from({ length: 10 }, (_, i) => email(`a${String(i)}@x.co`));

      expect(() =>
        createBudgetBuilder()
          .limit({ amount: 50 })
          .notifyOnActual(80, { sns: topic, emails: ten })
          .build(stack, "MaxSubscribers"),
      ).not.toThrow();
    });
  });

  describe("currency validation", () => {
    it("throws on an unknown ISO 4217 string", () => {
      const stack = newStack();
      expect(() =>
        createBudgetBuilder().limit({ amount: 25, unit: "ZZZ" }).build(stack, "BadCcy"),
      ).toThrow(/not a recognised AWS Budgets currency/);
    });

    it("emits a soft warning when the unit is not USD", () => {
      const stack = newStack();
      createBudgetBuilder().limit({ amount: 25, unit: "GBP" }).build(stack, "GbpBudget");

      const warnings = Annotations.fromStack(stack).findWarning(
        "*",
        Match.stringLikeRegexp("billing currency"),
      );
      expect(warnings.length).toBeGreaterThan(0);
    });

    it("emits no warning for USD", () => {
      const stack = newStack();
      createBudgetBuilder().limit({ amount: 25, unit: "USD" }).build(stack, "UsdBudget");

      const warnings = Annotations.fromStack(stack).findWarning(
        "*",
        Match.stringLikeRegexp("billing currency"),
      );
      expect(warnings).toHaveLength(0);
    });

    it("does not validate the unit for USAGE budgets (usage units, not currencies)", () => {
      const stack = newStack();
      expect(() =>
        createBudgetBuilder()
          .budgetType("USAGE")
          .limit({ amount: 100, unit: "GB-Mo" })
          .build(stack, "UsageBudget"),
      ).not.toThrow();
    });
  });

  describe("email notifications", () => {
    it("emits an EMAIL subscriber for notifyOnActual", () => {
      const stack = newStack();
      createBudgetBuilder()
        .limit({ amount: 50 })
        .notifyOnActual(80, { emails: [email("ops@example.com")] })
        .build(stack, "EmailBudget");

      Template.fromStack(stack).hasResourceProperties("AWS::Budgets::Budget", {
        NotificationsWithSubscribers: [
          {
            Notification: {
              NotificationType: "ACTUAL",
              Threshold: 80,
              ComparisonOperator: "GREATER_THAN",
              ThresholdType: "PERCENTAGE",
            },
            Subscribers: [{ Address: "ops@example.com", SubscriptionType: "EMAIL" }],
          },
        ],
      });
    });

    it("emits FORECASTED notifications via notifyOnForecasted", () => {
      const stack = newStack();
      createBudgetBuilder()
        .limit({ amount: 50 })
        .notifyOnForecasted(100, { emails: [email("ops@example.com")] })
        .build(stack, "ForecastedBudget");

      Template.fromStack(stack).hasResourceProperties("AWS::Budgets::Budget", {
        NotificationsWithSubscribers: Match.arrayWith([
          Match.objectLike({
            Notification: Match.objectLike({
              NotificationType: "FORECASTED",
              Threshold: 100,
            }),
          }),
        ]),
      });
    });

    it("rejects bare strings at compile time (type-level guard)", () => {
      // If this line ever stops being a type error, the branded-Email
      // constraint has regressed and runtime is the only remaining net.
      // @ts-expect-error — bare string is not assignable to Email.
      const _subscribers: NotifySubscribers = { emails: ["bare@example.com"] };
    });
  });

  describe("SNS subscribers", () => {
    it("grants budgets.amazonaws.com SNS:Publish in the topic's own policy", () => {
      const stack = newStack();
      const topic = new Topic(stack, "AlertsTopic");

      createBudgetBuilder()
        .limit({ amount: 50 })
        .notifyOnActual(100, { sns: topic })
        .build(stack, "SnsBudget");

      const template = Template.fromStack(stack);
      template.resourceCountIs("AWS::SNS::TopicPolicy", 1);
      template.hasResourceProperties("AWS::SNS::TopicPolicy", {
        PolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Effect: "Allow",
              Principal: { Service: "budgets.amazonaws.com" },
              Action: "SNS:Publish",
            }),
          ]),
        }),
      });
    });

    it("adds the statement once when the same topic is reused", () => {
      const stack = newStack();
      const topic = new Topic(stack, "AlertsTopic");

      const result = createBudgetBuilder()
        .limit({ amount: 50 })
        .notifyOnActual(80, { sns: topic })
        .notifyOnForecasted(100, { sns: topic })
        .build(stack, "DupSnsBudget");

      expect(result.topicPolicies).toEqual({});
      const template = Template.fromStack(stack);
      template.resourceCountIs("AWS::SNS::TopicPolicy", 1);
      template.hasResourceProperties("AWS::SNS::TopicPolicy", {
        PolicyDocument: Match.objectLike({
          Statement: [Match.objectLike({ Sid: "AllowBudgetsPublish" })],
        }),
      });
    });

    it("leaves the topic's policy alone with topicPolicy(false)", () => {
      const stack = newStack();
      const topic = new Topic(stack, "AlertsTopic");

      const result = createBudgetBuilder()
        .limit({ amount: 50 })
        .topicPolicy(false)
        .notifyOnActual(100, { sns: topic })
        .build(stack, "NoPolicyBudget");

      expect(result.topicPolicies).toEqual({});
      Template.fromStack(stack).resourceCountIs("AWS::SNS::TopicPolicy", 0);
    });

    it("keeps the statements already in the topic's policy (#551)", () => {
      const stack = newStack();
      // Stands in for createTopicBuilder()'s enforceSSL statement, which CDK
      // only wires from 2.178.0, above this package's floor.
      const topic = new Topic(stack, "AlertsTopic");
      topic.addToResourcePolicy(
        new PolicyStatement({
          sid: "Existing",
          effect: Effect.DENY,
          principals: [new AnyPrincipal()],
          actions: ["sns:Publish"],
          resources: [topic.topicArn],
        }),
      );

      createBudgetBuilder()
        .budgetName("monthly")
        .limit({ amount: 4, unit: "USD" })
        .withRecommendedThresholds({ sns: topic })
        .build(stack, "Budget");

      Template.fromStack(stack).allResourcesProperties("AWS::SNS::TopicPolicy", {
        PolicyDocument: Match.objectLike({
          Statement: [
            Match.objectLike({ Sid: "Existing" }),
            Match.objectLike({ Sid: "AllowBudgetsPublish" }),
          ],
        }),
      });
    });

    it("resolves Resolvable<ITopic> subscribers via the build context", () => {
      const stack = newStack();
      const topic = new Topic(stack, "AlertsTopic");

      createBudgetBuilder()
        .limit({ amount: 50 })
        .notifyOnActual(100, { sns: ref<{ topic: Topic }>("alerts").get("topic") })
        .build(stack, "RefSnsBudget", { alerts: { topic } });

      Template.fromStack(stack).hasResourceProperties("AWS::Budgets::Budget", {
        NotificationsWithSubscribers: Match.arrayWith([
          Match.objectLike({
            Subscribers: [Match.objectLike({ SubscriptionType: "SNS" })],
          }),
        ]),
      });
    });

    it("emits 1 SNS + N EMAIL subscribers on the same notification (the original bug's fix)", () => {
      const stack = newStack();
      const killSwitch = new Topic(stack, "KillSwitchTopic");

      createBudgetBuilder()
        .limit({ amount: 50 })
        .notifyOnActual(100, {
          sns: killSwitch,
          emails: [email("alerts@example.com")],
        })
        .build(stack, "MixedBudget");

      Template.fromStack(stack).hasResourceProperties("AWS::Budgets::Budget", {
        NotificationsWithSubscribers: [
          Match.objectLike({
            Notification: Match.objectLike({
              NotificationType: "ACTUAL",
              Threshold: 100,
            }),
            Subscribers: Match.arrayWith([
              Match.objectLike({ SubscriptionType: "SNS" }),
              Match.objectLike({
                Address: "alerts@example.com",
                SubscriptionType: "EMAIL",
              }),
            ]),
          }),
        ],
      });
    });
  });

  describe("withRecommendedThresholds", () => {
    it("adds ACTUAL@80% and FORECASTED@100% notifications", () => {
      const stack = newStack();
      createBudgetBuilder()
        .limit({ amount: 50 })
        .withRecommendedThresholds({ emails: [email("ops@example.com")] })
        .build(stack, "RecBudget");

      const template = Template.fromStack(stack);
      template.hasResourceProperties("AWS::Budgets::Budget", {
        NotificationsWithSubscribers: Match.arrayWith([
          Match.objectLike({
            Notification: Match.objectLike({
              NotificationType: "ACTUAL",
              Threshold: 80,
            }),
          }),
          Match.objectLike({
            Notification: Match.objectLike({
              NotificationType: "FORECASTED",
              Threshold: 100,
            }),
          }),
        ]),
      });
    });

    it("does not duplicate notifications when build() is called twice", () => {
      const builder = createBudgetBuilder()
        .limit({ amount: 50 })
        .withRecommendedThresholds({ emails: [email("ops@example.com")] });

      const stackA = newStack();
      builder.build(stackA, "FirstBudget");

      const stackB = newStack();
      builder.build(stackB, "SecondBudget");

      const notifs = Template.fromStack(stackB).findResources("AWS::Budgets::Budget");
      const [budget] = Object.values(notifs);
      expect(
        (budget.Properties as { NotificationsWithSubscribers: unknown[] })
          .NotificationsWithSubscribers,
      ).toHaveLength(2);
    });
  });

  describe("addNotification", () => {
    it("accepts raw notification entries (e.g. ABSOLUTE_VALUE thresholds)", () => {
      const stack = newStack();
      createBudgetBuilder()
        .limit({ amount: 100 })
        .addNotification({
          notificationType: "ACTUAL",
          threshold: 120,
          thresholdType: "ABSOLUTE_VALUE",
          comparisonOperator: "GREATER_THAN",
          subscribers: { emails: [email("oncall@example.com")] },
        })
        .build(stack, "RawBudget");

      Template.fromStack(stack).hasResourceProperties("AWS::Budgets::Budget", {
        NotificationsWithSubscribers: Match.arrayWith([
          Match.objectLike({
            Notification: Match.objectLike({
              ThresholdType: "ABSOLUTE_VALUE",
              Threshold: 120,
            }),
          }),
        ]),
      });
    });
  });

  describe("tags", () => {
    it("tags every resource it creates that the installed CDK can tag", () => {
      const stack = newStack();
      const result = createBudgetBuilder()
        .limit({ amount: 10 })
        .recommendedAlarms({ estimatedCharges: { threshold: 10, currency: "USD" } })
        .addAction("freeze", {
          notificationType: "ACTUAL",
          threshold: 100,
          approvalModel: "MANUAL",
          subscribers: { emails: [email("ops@example.com")] },
          definition: { type: "APPLY_SCP_POLICY", policy: "p-abcd1234", targets: ["123456789012"] },
        })
        .tag("CostCentre", "platform")
        .build(stack, "Tagged");

      const alarm = result.alarms.estimatedCharges;
      expect(alarm).toBeDefined();
      const template = Template.fromStack(stack);
      const tag = Match.arrayWith([{ Key: "CostCentre", Value: "platform" }]);
      template.hasResourceProperties("AWS::IAM::Role", { Tags: tag });

      // The budget (aws-cdk-lib 2.275.0), its action (2.143.0) and the alarm
      // (2.138.0) became taggable above this package's floor. Below those
      // releases, CDK's tag aspect skips them rather than failing synth.
      const l1s = [
        ["AWS::Budgets::Budget", "ResourceTags", result.budget],
        ["AWS::Budgets::BudgetsAction", "ResourceTags", result.actions.freeze.action],
        ["AWS::CloudWatch::Alarm", "Tags", alarm?.node.defaultChild],
      ] as const;
      for (const [type, prop, l1] of l1s) {
        template.hasResourceProperties(type, {
          [prop]: TagManager.isTaggableV2(l1) ? tag : Match.absent(),
        });
      }
    });
  });

  describe("[COPY_STATE]", () => {
    it("preserves #notifications across .copy()", () => {
      assertCopyPreservesState({
        factory: () => createBudgetBuilder().budgetName("Account").limit({ amount: 1000 }),
        configure: (b) => {
          b.notifyOnActual(80, { emails: [email("first@example.com")] });
        },
        mutate: (b) => {
          b.notifyOnForecasted(100, { emails: [email("second@example.com")] });
        },
        build: (b) => b.build(newStack(), "Budget"),
        inspect: (r) => {
          const template = Template.fromStack(Stack.of(r.budget));
          const budgets = template.findResources("AWS::Budgets::Budget");
          const entry = Object.values(budgets)[0] as
            | { Properties: { NotificationsWithSubscribers?: { Notification: object }[] } }
            | undefined;
          return (entry?.Properties.NotificationsWithSubscribers ?? []).map((n) => n.Notification);
        },
      });
    });

    it("preserves #customAlarms across .copy()", () => {
      const billingMetric = (): Metric =>
        new Metric({
          namespace: "AWS/Billing",
          metricName: "EstimatedCharges",
          dimensionsMap: { Currency: "USD" },
          statistic: "Maximum",
        });

      assertCopyPreservesState({
        factory: () =>
          createBudgetBuilder()
            .budgetName("Account")
            .limit({ amount: 1000 })
            .recommendedAlarms(false),
        configure: (b) => {
          b.addAlarm("firstCustom", (alarm) =>
            alarm.metric(billingMetric).threshold(500).greaterThan(),
          );
        },
        mutate: (b) => {
          b.addAlarm("secondCustom", (alarm) =>
            alarm.metric(billingMetric).threshold(800).greaterThan(),
          );
        },
        build: (b) => b.build(newStack({ env: testEnv("us-east-1") }, "S"), "Budget"),
        inspect: (r) => Object.keys(r.alarms).sort(),
      });
    });
  });
});
