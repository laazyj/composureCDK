import { describe, it, expect } from "vitest";
import { RemovalPolicy, TagManager } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Topic } from "aws-cdk-lib/aws-sns";
import { buildFixture, newStack } from "@composurecdk/cdk-testing";
import { compose, ref } from "@composurecdk/core";
import { assertCopyPreservesState } from "@composurecdk/core/testing";
import {
  createAnomalyMonitorBuilder,
  type IAnomalyMonitorBuilder,
} from "../src/anomaly-monitor-builder.js";
import type { AnomalyMonitorCoverage } from "../src/coverage.js";
import { email } from "../src/email.js";

const MONITOR = "AWS::CE::AnomalyMonitor";
const SUBSCRIPTION = "AWS::CE::AnomalySubscription";

const synth = buildFixture(createAnomalyMonitorBuilder, "Monitor");

describe("AnomalyMonitorBuilder", () => {
  describe("coverage", () => {
    it("throws when no coverage is set", () => {
      expect(() => synth()).toThrow(/set what the monitor watches/);
    });

    it.each([
      ["byService", (b: IAnomalyMonitorBuilder) => b.byService(), "SERVICE"],
      ["byLinkedAccount", (b: IAnomalyMonitorBuilder) => b.byLinkedAccount(), "LINKED_ACCOUNT"],
    ] as const)("%s creates an AWS managed monitor with no specification", (_, set, dimension) => {
      const { template } = synth(set);
      template.hasResourceProperties(MONITOR, {
        MonitorType: "DIMENSIONAL",
        MonitorDimension: dimension,
        MonitorSpecification: Match.absent(),
      });
    });

    it("byTag sets the TAG dimension and the tag key", () => {
      const { template } = synth((b) => b.byTag("team"));
      template.hasResourceProperties(MONITOR, {
        MonitorType: "DIMENSIONAL",
        MonitorDimension: "TAG",
        MonitorSpecification: JSON.stringify({ Tags: { Key: "team" } }),
      });
    });

    it("byCostCategory sets the COST_CATEGORY dimension and the category", () => {
      const { template } = synth((b) => b.byCostCategory("Environment"));
      template.hasResourceProperties(MONITOR, {
        MonitorType: "DIMENSIONAL",
        MonitorDimension: "COST_CATEGORY",
        MonitorSpecification: JSON.stringify({ CostCategories: { Key: "Environment" } }),
      });
    });

    it("forLinkedAccounts creates a customer managed monitor over the accounts", () => {
      const { template } = synth((b) => b.forLinkedAccounts(["111122223333", "444455556666"]));
      template.hasResourceProperties(MONITOR, {
        MonitorType: "CUSTOM",
        MonitorDimension: Match.absent(),
        MonitorSpecification: JSON.stringify({
          Dimensions: { Key: "LINKED_ACCOUNT", Values: ["111122223333", "444455556666"] },
        }),
      });
    });

    it("forTagValues creates a customer managed monitor over the tag values", () => {
      const { template } = synth((b) => b.forTagValues("team", ["web", "data"]));
      template.hasResourceProperties(MONITOR, {
        MonitorType: "CUSTOM",
        MonitorSpecification: JSON.stringify({ Tags: { Key: "team", Values: ["web", "data"] } }),
      });
    });

    it("forCostCategoryValue creates a customer managed monitor over one value", () => {
      const { template } = synth((b) => b.forCostCategoryValue("Environment", "sandbox"));
      template.hasResourceProperties(MONITOR, {
        MonitorType: "CUSTOM",
        MonitorSpecification: JSON.stringify({
          CostCategories: { Key: "Environment", Values: ["sandbox"] },
        }),
      });
    });

    it("the last coverage setter wins", () => {
      const { template } = synth((b) => b.byService().byLinkedAccount());
      template.hasResourceProperties(MONITOR, { MonitorDimension: "LINKED_ACCOUNT" });
    });

    it("accepts a coverage object through the coverage setter", () => {
      const coverage: AnomalyMonitorCoverage = { managedBy: "AWS", dimension: "SERVICE" };
      const { template } = synth((b) => b.coverage(coverage));
      template.hasResourceProperties(MONITOR, { MonitorDimension: "SERVICE" });
    });

    it.each([
      ["no accounts", []],
      ["11 accounts", Array.from({ length: 11 }, (_, i) => String(100000000000 + i))],
    ])("rejects a linked-account monitor with %s", (_, accounts) => {
      expect(() => synth((b) => b.forLinkedAccounts(accounts))).toThrow(/1 to 10 linked accounts/);
    });

    it("rejects a malformed account ID", () => {
      expect(() => synth((b) => b.forLinkedAccounts(["1234"]))).toThrow(/exactly 12 digits/);
    });

    it("rejects more than 10 tag values", () => {
      const values = Array.from({ length: 11 }, (_, i) => `v${String(i)}`);
      expect(() => synth((b) => b.forTagValues("team", values))).toThrow(
        /1 to 10 values of tag "team"/,
      );
    });

    it.each([
      ["byTag", (b: IAnomalyMonitorBuilder) => b.byTag(" "), /tag key must not be empty/],
      [
        "byCostCategory",
        (b: IAnomalyMonitorBuilder) => b.byCostCategory(""),
        /cost category name must not be empty/,
      ],
      [
        "forTagValues",
        (b: IAnomalyMonitorBuilder) => b.forTagValues("", ["a"]),
        /tag key must not be empty/,
      ],
      [
        "forCostCategoryValue",
        (b: IAnomalyMonitorBuilder) => b.forCostCategoryValue("Environment", ""),
        /cost category value must not be empty/,
      ],
    ] as const)("%s rejects an empty key or value", (_, set, message) => {
      expect(() => synth(set)).toThrow(message);
    });
  });

  describe("name", () => {
    it("defaults the monitor name to the build id", () => {
      const { template } = synth((b) => b.byService());
      template.hasResourceProperties(MONITOR, { MonitorName: "Monitor" });
    });

    it("uses monitorName when set", () => {
      const { template } = synth((b) => b.byService().monitorName("Services"));
      template.hasResourceProperties(MONITOR, { MonitorName: "Services" });
    });

    it("rejects a name over 1,024 characters", () => {
      expect(() => synth((b) => b.byService().monitorName("x".repeat(1025)))).toThrow(
        /MonitorName/,
      );
    });
  });

  describe("removal policy", () => {
    it.each([
      [
        "an AWS managed monitor is retained",
        (b: IAnomalyMonitorBuilder) => b.byLinkedAccount(),
        "Retain",
      ],
      [
        "a customer managed monitor is destroyed",
        (b: IAnomalyMonitorBuilder) => b.forTagValues("t", ["v"]),
        "Delete",
      ],
    ] as const)("%s", (_, set, policy) => {
      const { template } = synth(set);
      template.hasResource(MONITOR, { DeletionPolicy: policy, UpdateReplacePolicy: policy });
    });

    it("removalPolicy overrides the default", () => {
      const { template } = synth((b) => b.byService().removalPolicy(RemovalPolicy.DESTROY));
      template.hasResource(MONITOR, { DeletionPolicy: "Delete" });
    });
  });

  describe("subscriptions", () => {
    it("has none by default", () => {
      const { template, result } = synth((b) => b.byService());
      template.resourceCountIs(SUBSCRIPTION, 0);
      expect(result.subscriptions).toEqual({});
      expect(result.topicPolicies).toEqual({});
    });

    it("adds a daily email summary on the monitor, with AWS's default threshold", () => {
      const { template, result, stack } = synth((b) =>
        b.byLinkedAccount().addSubscription("daily", {
          frequency: "DAILY",
          emails: [email("finops@example.com")],
        }),
      );

      template.hasResourceProperties(SUBSCRIPTION, {
        SubscriptionName: "Monitor-daily",
        Frequency: "DAILY",
        MonitorArnList: [{ "Fn::GetAtt": [Match.stringLikeRegexp("^Monitor"), "MonitorArn"] }],
        Subscribers: [{ Type: "EMAIL", Address: "finops@example.com" }],
        ThresholdExpression: JSON.stringify({
          And: [
            {
              Dimensions: {
                Key: "ANOMALY_TOTAL_IMPACT_ABSOLUTE",
                MatchOptions: ["GREATER_THAN_OR_EQUAL"],
                Values: ["100"],
              },
            },
            {
              Dimensions: {
                Key: "ANOMALY_TOTAL_IMPACT_PERCENTAGE",
                MatchOptions: ["GREATER_THAN_OR_EQUAL"],
                Values: ["40"],
              },
            },
          ],
        }),
        Threshold: Match.absent(),
      });
      expect(Object.keys(result.subscriptions)).toEqual(["daily"]);
      expect(stack.node.tryFindChild("MonitorDailySubscription")).toBe(result.subscriptions.daily);
    });

    it("uses subscriptionName and minImpact when given", () => {
      const { template } = synth((b) =>
        b.byService().addSubscription("weekly", {
          subscriptionName: "Weekly digest",
          frequency: "WEEKLY",
          emails: [email("a@example.com")],
          minImpact: { absolute: 10 },
        }),
      );
      template.hasResourceProperties(SUBSCRIPTION, {
        SubscriptionName: "Weekly digest",
        Frequency: "WEEKLY",
        ThresholdExpression: JSON.stringify({
          Dimensions: {
            Key: "ANOMALY_TOTAL_IMPACT_ABSOLUTE",
            MatchOptions: ["GREATER_THAN_OR_EQUAL"],
            Values: ["10"],
          },
        }),
      });
    });

    it("sends an immediate alert to an SNS topic and grants costalerts publish", () => {
      const { template } = synth((b, stack) =>
        b.byService().addSubscription("immediate", {
          frequency: "IMMEDIATE",
          sns: new Topic(stack, "Alerts"),
        }),
      );
      template.hasResourceProperties(SUBSCRIPTION, {
        Frequency: "IMMEDIATE",
        Subscribers: [{ Type: "SNS", Address: { Ref: Match.stringLikeRegexp("^Alerts") } }],
      });
      template.hasResourceProperties("AWS::SNS::TopicPolicy", {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Sid: "AllowCostAnomalyDetectionPublish",
              Principal: { Service: "costalerts.amazonaws.com" },
              Action: "SNS:Publish",
              Condition: { StringEquals: { "aws:SourceAccount": Match.anyValue() } },
            }),
          ]),
        },
      });
    });

    it("resolves the topic from a ref in a composed system", () => {
      const stack = newStack();
      compose(
        {
          alerts: { build: (scope, id) => ({ topic: new Topic(scope, id) }) },
          monitor: createAnomalyMonitorBuilder()
            .byService()
            .addSubscription("immediate", {
              frequency: "IMMEDIATE",
              sns: ref("alerts", (r: { topic: Topic }) => r.topic),
            }),
        },
        { alerts: [], monitor: ["alerts"] },
      ).build(stack, "System");

      Template.fromStack(stack).hasResourceProperties(SUBSCRIPTION, {
        Subscribers: [{ Type: "SNS", Address: { Ref: Match.stringLikeRegexp("^Systemalerts") } }],
      });
    });

    it("grants a shared topic once across subscriptions", () => {
      const { template } = synth((b, stack) => {
        const topic = new Topic(stack, "Alerts");
        b.byService()
          .addSubscription("a", { frequency: "IMMEDIATE", sns: topic })
          .addSubscription("b", {
            frequency: "IMMEDIATE",
            sns: topic,
            minImpact: { percentage: 5 },
          });
      });

      template.resourceCountIs("AWS::SNS::TopicPolicy", 1);
      template.hasResourceProperties("AWS::SNS::TopicPolicy", {
        PolicyDocument: {
          Statement: [Match.objectLike({ Sid: "AllowCostAnomalyDetectionPublish" })],
        },
      });
    });

    it("grants nothing when topicPolicy is false", () => {
      const { template } = synth((b, stack) =>
        b
          .byService()
          .topicPolicy(false)
          .addSubscription("immediate", {
            frequency: "IMMEDIATE",
            sns: new Topic(stack, "Alerts"),
          }),
      );
      template.resourceCountIs("AWS::SNS::TopicPolicy", 0);
    });

    it.each([
      ["no recipients", []],
      ["11 recipients", Array.from({ length: 11 }, (_, i) => email(`u${String(i)}@example.com`))],
    ])("rejects a summary with %s", (_, emails) => {
      expect(() =>
        synth((b) => b.byService().addSubscription("daily", { frequency: "DAILY", emails })),
      ).toThrow(/subscription "daily": a DAILY summary needs 1 to 10 email recipients/);
    });

    it("rejects a duplicate key", () => {
      const builder = createAnomalyMonitorBuilder().addSubscription("daily", {
        frequency: "DAILY",
        emails: [email("a@example.com")],
      });
      expect(() =>
        builder.addSubscription("daily", { frequency: "WEEKLY", emails: [email("a@example.com")] }),
      ).toThrow(/"daily" is already added/);
    });

    it("rejects an empty key", () => {
      expect(() =>
        createAnomalyMonitorBuilder().addSubscription("", {
          frequency: "DAILY",
          emails: [email("a@example.com")],
        }),
      ).toThrow(/must not be empty/);
    });

    it("sanitises the key in the construct id", () => {
      const { stack, result } = synth((b) =>
        b.byService().addSubscription("ops/daily", {
          frequency: "DAILY",
          emails: [email("a@example.com")],
        }),
      );
      expect(stack.node.tryFindChild("MonitorOps-dailySubscription")).toBe(
        result.subscriptions["ops/daily"],
      );
    });
  });

  describe("tags", () => {
    it("tags the monitor where CDK can tag it", () => {
      const { template, result } = synth((b) => b.byService().tag("team", "finops"));

      // Below aws-cdk-lib 2.194.0 the L1 is not taggable, and CDK's tag
      // aspect skips it rather than failing synth (ADR-0008).
      if (TagManager.isTaggableV2(result.monitor)) {
        template.hasResourceProperties(MONITOR, {
          ResourceTags: Match.arrayWith([{ Key: "team", Value: "finops" }]),
        });
      } else {
        template.allResourcesProperties(MONITOR, { ResourceTags: Match.absent() });
      }
    });
  });

  it("[COPY_STATE] preserves subscriptions across .copy()", () => {
    assertCopyPreservesState({
      factory: () => createAnomalyMonitorBuilder().byService(),
      configure: (b) => {
        b.addSubscription("daily", { frequency: "DAILY", emails: [email("a@example.com")] });
      },
      mutate: (b) => {
        b.addSubscription("weekly", { frequency: "WEEKLY", emails: [email("b@example.com")] });
      },
      build: (b) => b.build(newStack(), "Monitor"),
      inspect: (r) => Object.keys(r.subscriptions),
    });
  });
});
