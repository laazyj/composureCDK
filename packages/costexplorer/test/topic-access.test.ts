import { describe, it, expect } from "vitest";
import { Annotations, Match, Template } from "aws-cdk-lib/assertions";
import { Key } from "aws-cdk-lib/aws-kms";
import { Topic } from "aws-cdk-lib/aws-sns";
import { newStack } from "@composurecdk/cdk-testing";
import {
  grantCostAlertsTopicAccess,
  IMPORTED_TOPIC_POLICY_WARNING_ID,
  TOPIC_KEY_NOT_GRANTED_WARNING_ID,
} from "../src/topic-access.js";

describe("grantCostAlertsTopicAccess", () => {
  it("adds the publish statement to a topic created in the app, creating no policy of its own", () => {
    const stack = newStack();
    const topic = new Topic(stack, "Alerts");

    const policies = grantCostAlertsTopicAccess(stack, "Monitor", [topic, topic]);

    expect(policies).toEqual({});
    const template = Template.fromStack(stack);
    template.resourceCountIs("AWS::SNS::TopicPolicy", 1);
    template.hasResourceProperties("AWS::SNS::TopicPolicy", {
      PolicyDocument: {
        Statement: [
          {
            Sid: "AllowCostAnomalyDetectionPublish",
            Effect: "Allow",
            Principal: { Service: "costalerts.amazonaws.com" },
            Action: "SNS:Publish",
            Resource: { Ref: Match.stringLikeRegexp("^Alerts") },
            Condition: { StringEquals: { "aws:SourceAccount": { Ref: "AWS::AccountId" } } },
          },
        ],
      },
    });
  });

  it("creates a standalone policy for an imported topic, and warns", () => {
    const stack = newStack();
    const topic = Topic.fromTopicArn(
      stack,
      "Imported",
      `arn:aws:sns:us-east-1:${stack.account}:cost-alerts`,
    );

    const policies = grantCostAlertsTopicAccess(stack, "Monitor", [topic]);

    expect(Object.keys(policies)).toEqual([topic.node.path]);
    Template.fromStack(stack).resourceCountIs("AWS::SNS::TopicPolicy", 1);
    Annotations.fromStack(stack).hasWarning(
      "*",
      Match.stringLikeRegexp(
        `replaces the topic's existing policy.*${IMPORTED_TOPIC_POLICY_WARNING_ID}`,
      ),
    );
  });

  it("grants the key of an encrypted topic", () => {
    const stack = newStack();
    const key = new Key(stack, "TopicKey");
    const topic = new Topic(stack, "Alerts", { masterKey: key });

    grantCostAlertsTopicAccess(stack, "Monitor", [topic]);

    Template.fromStack(stack).hasResourceProperties("AWS::KMS::Key", {
      KeyPolicy: {
        Statement: Match.arrayWith([
          {
            Sid: "AllowCostAnomalyDetectionUseOfKey",
            Effect: "Allow",
            Principal: { Service: "costalerts.amazonaws.com" },
            Action: ["kms:GenerateDataKey*", "kms:Decrypt"],
            Resource: "*",
          },
        ]),
      },
    });
  });

  it("warns when an encrypted topic's key is imported", () => {
    const stack = newStack();
    const key = Key.fromKeyArn(
      stack,
      "ImportedKey",
      `arn:aws:kms:us-east-1:${stack.account}:key/0123abcd-0000-0000-0000-000000000000`,
    );
    const topic = new Topic(stack, "Alerts", { masterKey: key });

    grantCostAlertsTopicAccess(stack, "Monitor", [topic]);

    Annotations.fromStack(stack).hasWarning(
      "*",
      Match.stringLikeRegexp(`not be delivered.*${TOPIC_KEY_NOT_GRANTED_WARNING_ID}`),
    );
  });

  it("does nothing for an unencrypted topic's key", () => {
    const stack = newStack();
    grantCostAlertsTopicAccess(stack, "Monitor", [new Topic(stack, "Alerts")]);
    Template.fromStack(stack).resourceCountIs("AWS::KMS::Key", 0);
    Annotations.fromStack(stack).hasNoWarning("*", Match.anyValue());
  });
});
