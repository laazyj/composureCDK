import { describe, it, expect } from "vitest";
import { TagManager } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Topic } from "aws-cdk-lib/aws-sns";
import { buildFixture, newStack } from "@composurecdk/cdk-testing";
import { compose, ref } from "@composurecdk/core";
import {
  type AnomalyMonitorBuilderResult,
  createAnomalyMonitorBuilder,
} from "../src/anomaly-monitor-builder.js";
import { createAnomalySubscriptionBuilder } from "../src/anomaly-subscription-builder.js";
import { email } from "../src/email.js";

const SUBSCRIPTION = "AWS::CE::AnomalySubscription";
const EXISTING_ARN = "arn:aws:ce::111122223333:anomalymonitor/0123abcd-0000-0000-0000-000000000000";
const DAILY = { frequency: "DAILY", emails: [email("a@example.com")] } as const;

const synth = buildFixture(
  () => createAnomalySubscriptionBuilder().monitors([EXISTING_ARN]),
  "Sub",
);

describe("AnomalySubscriptionBuilder", () => {
  it("subscribes to monitors built in the app and to an existing monitor by ARN", () => {
    const stack = newStack();
    compose(
      {
        linkedAccounts: createAnomalyMonitorBuilder().byLinkedAccount(),
        digest: createAnomalySubscriptionBuilder()
          .monitors([
            ref<AnomalyMonitorBuilderResult>("linkedAccounts").get("monitor"),
            EXISTING_ARN,
          ])
          .alert({ frequency: "DAILY", emails: [email("finops@example.com")] }),
      },
      { linkedAccounts: [], digest: ["linkedAccounts"] },
    ).build(stack, "Costs");

    Template.fromStack(stack).hasResourceProperties(SUBSCRIPTION, {
      SubscriptionName: Match.stringLikeRegexp("digest$"),
      Frequency: "DAILY",
      MonitorArnList: [
        { "Fn::GetAtt": [Match.stringLikeRegexp("linkedAccounts"), "MonitorArn"] },
        EXISTING_ARN,
      ],
      Subscribers: [{ Type: "EMAIL", Address: "finops@example.com" }],
    });
  });

  it("uses subscriptionName and minImpact when given", () => {
    const { template } = synth((b) =>
      b.subscriptionName("Spikes").alert({
        ...DAILY,
        frequency: "WEEKLY",
        minImpact: { absolute: 50, percentage: 10, match: "any" },
      }),
    );
    template.hasResourceProperties(SUBSCRIPTION, {
      SubscriptionName: "Spikes",
      ThresholdExpression: Match.stringLikeRegexp('^\\{"Or":\\['),
    });
  });

  it("defaults the name to the build id", () => {
    const { template } = synth((b) => b.alert(DAILY));
    template.hasResourceProperties(SUBSCRIPTION, { SubscriptionName: "Sub" });
  });

  it("grants costalerts publish on an immediate alert's topic", () => {
    const { template, result } = synth((b, stack) =>
      b.alert({ frequency: "IMMEDIATE", sns: new Topic(stack, "Alerts") }),
    );
    expect(result.topicPolicies).toEqual({});
    template.hasResourceProperties("AWS::SNS::TopicPolicy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({ Principal: { Service: "costalerts.amazonaws.com" } }),
        ]),
      },
    });
  });

  it("grants nothing when topicPolicy is false", () => {
    const { template } = synth((b, stack) =>
      b.alert({ frequency: "IMMEDIATE", sns: new Topic(stack, "Alerts") }).topicPolicy(false),
    );
    template.resourceCountIs("AWS::SNS::TopicPolicy", 0);
  });

  it("throws without monitors", () => {
    expect(() => createAnomalySubscriptionBuilder().alert(DAILY).build(newStack(), "Sub")).toThrow(
      /at least one monitor/,
    );
  });

  it("throws without an alert", () => {
    expect(() => synth()).toThrow(/alert\(\{ frequency/);
  });

  it("rejects a name over 1,024 characters", () => {
    expect(() => synth((b) => b.subscriptionName("x".repeat(1025)).alert(DAILY))).toThrow(
      /SubscriptionName/,
    );
  });

  it("tags the subscription where CDK can tag it", () => {
    const { template, result } = synth((b) => b.alert(DAILY).tag("team", "finops"));

    // Below aws-cdk-lib 2.194.0 the L1 is not taggable, and CDK's tag aspect
    // skips it rather than failing synth (ADR-0008).
    if (TagManager.isTaggableV2(result.subscription)) {
      template.hasResourceProperties(SUBSCRIPTION, {
        ResourceTags: Match.arrayWith([{ Key: "team", Value: "finops" }]),
      });
    } else {
      template.allResourcesProperties(SUBSCRIPTION, { ResourceTags: Match.absent() });
    }
  });
});
