import { describe, it, expect } from "vitest";
import { App, Aspects, Duration, Fn, Stack } from "aws-cdk-lib";
import {
  Alarm,
  AlarmRule,
  CfnAlarm,
  ComparisonOperator,
  CompositeAlarm,
  type IAlarmAction,
  Metric,
} from "aws-cdk-lib/aws-cloudwatch";
import { SnsAction } from "aws-cdk-lib/aws-cloudwatch-actions";
import { Topic } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";
import { TEST_ACCOUNT, testEnv } from "@composurecdk/cdk-testing";
import { alarmActionsPolicy } from "../src/policies/alarm-actions-policy.js";

function makeAlarm(scope: Construct, id = "Errors"): Alarm {
  return new Alarm(scope, id, {
    metric: new Metric({ namespace: "Test", metricName: "Count", period: Duration.minutes(1) }),
    threshold: 1,
    evaluationPeriods: 1,
    comparisonOperator: ComparisonOperator.GREATER_THAN_THRESHOLD,
  });
}

/** A site stack in eu-west-2 and a global one in us-east-1, as an app with CloudFront alarms has. */
function regions(props: { crossRegionReferences?: boolean } = {}) {
  const app = new App();
  const site = new Stack(app, "Site", { env: testEnv("eu-west-2"), ...props });
  const global = new Stack(app, "Global", { env: testEnv("us-east-1"), ...props });
  return { app, site, global };
}

const routeTo = (scope: Construct, action: IAlarmAction) => {
  alarmActionsPolicy(scope, { defaults: { alarmActions: [action] } });
};

/** The message synthesis fails with. */
function synthError(app: App): string {
  try {
    app.synth();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected synthesis to fail");
}

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

const WRONG_REGION =
  /Alarm Site\/Errors \(eu-west-2\) notifies (Global\/Alerts|alerts) in us-east-1\. .*"Invalid region us-east-1 specified\. Only eu-west-2 is supported\."/;

describe("alarmActionsPolicy: actions in another region", () => {
  it.each([
    {
      name: "built in another region's stack, before CDK's error about physical names",
      topic: (global: Stack) => new Topic(global, "Alerts"),
    },
    {
      name: "built in another region's stack, with crossRegionReferences",
      crossRegionReferences: true,
      topic: (global: Stack) => new Topic(global, "Alerts"),
    },
    {
      name: "built in another region's stack with an explicit topicName",
      topic: (global: Stack) => new Topic(global, "Alerts", { topicName: "alerts" }),
    },
    {
      name: "looked up by an ARN in another region",
      topic: (global: Stack) =>
        Topic.fromTopicArn(global, "Alerts", `arn:aws:sns:us-east-1:${TEST_ACCOUNT}:alerts`),
    },
  ])("fails synthesis for a topic $name", ({ crossRegionReferences, topic }) => {
    const { app, site, global } = regions({ crossRegionReferences });
    makeAlarm(site);
    routeTo(app, new SnsAction(topic(global)));

    expect(() => app.synth()).toThrow(WRONG_REGION);
  });

  it("fails synthesis for a topic another policy adds after the first one checked the alarm", () => {
    const { app, site, global } = regions();
    makeAlarm(site);
    alarmActionsPolicy(app, {});
    routeTo(site, new SnsAction(new Topic(global, "Alerts")));

    expect(() => app.synth()).toThrow(WRONG_REGION);
  });

  it("names every wrong action of the alarm, for each state", () => {
    const { app, site, global } = regions();
    makeAlarm(site);
    const action = new SnsAction(new Topic(global, "Alerts"));
    alarmActionsPolicy(app, {
      defaults: { okActions: [action], insufficientDataActions: [action] },
    });

    const message = synthError(app);
    expect(message).toMatch(WRONG_REGION);
    expect(count(message, /notifies/g)).toBe(2);
  });

  it("checks a composite alarm", () => {
    const { app, site, global } = regions();
    const errors = makeAlarm(site);
    new CompositeAlarm(site, "Health", { alarmRule: AlarmRule.anyOf(errors) });
    alarmActionsPolicy(app, {
      rules: [{ match: "Health", alarmActions: [new SnsAction(new Topic(global, "Alerts"))] }],
    });

    expect(() => app.synth()).toThrow(/Alarm Site\/Health \(eu-west-2\) notifies/);
  });

  it("checks an L1 alarm the policy cannot add actions to", () => {
    const bare = regions();
    new CfnAlarm(bare.site, "Errors", {
      comparisonOperator: "GreaterThanThreshold",
      evaluationPeriods: 1,
      threshold: 1,
      alarmActions: [`arn:aws:sns:us-east-1:${TEST_ACCOUNT}:alerts`],
    });
    alarmActionsPolicy(bare.app, {});
    expect(() => bare.app.synth()).toThrow(/Alarm Site\/Errors \(eu-west-2\) notifies alerts/);
  });

  it("catches an action added after the policy's visit, once, however many policies cover the alarm", () => {
    const { app, site, global } = regions();
    const alarm = makeAlarm(site);
    alarmActionsPolicy(app, {});
    alarmActionsPolicy(app, {});
    const action = new SnsAction(
      Topic.fromTopicArn(global, "Alerts", `arn:aws:sns:us-east-1:${TEST_ACCOUNT}:alerts`),
    );
    // Visits the L1 after both policies do, as the check runs on the L1.
    Aspects.of(app).add({
      visit: (node) => {
        if (node === alarm.node.defaultChild) alarm.addAlarmAction(action);
      },
    });

    const message = synthError(app);
    expect(message).toMatch(/Validation failed/);
    expect(count(message, /notifies/g)).toBe(1);
  });

  describe("passes", () => {
    it("a topic in the alarm's own region, in its stack or another", () => {
      const { app, site } = regions();
      const other = new Stack(app, "SiteTopics", { env: testEnv("eu-west-2") });
      makeAlarm(site, "Errors");
      makeAlarm(site, "Throttles");
      alarmActionsPolicy(app, {
        rules: [
          { match: "Errors", alarmActions: [new SnsAction(new Topic(site, "Alerts"))] },
          { match: "Throttles", alarmActions: [new SnsAction(new Topic(other, "Alerts"))] },
        ],
      });

      expect(() => app.synth()).not.toThrow();
    });

    it("a lookup in the alarm's own region, literal or built from the stack", () => {
      const { app, site } = regions();
      makeAlarm(site, "Errors");
      makeAlarm(site, "Throttles");
      const literal = Topic.fromTopicArn(
        site,
        "Literal",
        `arn:aws:sns:eu-west-2:${TEST_ACCOUNT}:alerts`,
      );
      const formatted = Topic.fromTopicArn(
        site,
        "Formatted",
        site.formatArn({ service: "sns", resource: "alerts" }),
      );
      alarmActionsPolicy(app, {
        rules: [
          { match: "Errors", alarmActions: [new SnsAction(literal)] },
          { match: "Throttles", alarmActions: [new SnsAction(formatted)] },
        ],
      });

      expect(() => app.synth()).not.toThrow();
    });

    it("an ARN imported from another stack's export, which names no region", () => {
      const { app, site } = regions();
      makeAlarm(site);
      routeTo(app, new SnsAction(Topic.fromTopicArn(site, "Alerts", Fn.importValue("AlertsArn"))));

      expect(() => app.synth()).not.toThrow();
    });

    it("an alarm in a stack with no env, whose region is unknown", () => {
      const app = new App();
      const stack = new Stack(app, "Agnostic");
      makeAlarm(stack);
      const alerts = Topic.fromTopicArn(
        stack,
        "Alerts",
        `arn:aws:sns:us-east-1:${TEST_ACCOUNT}:alerts`,
      );
      routeTo(app, new SnsAction(alerts));

      expect(() => app.synth()).not.toThrow();
    });

    it("an action that is not an SNS notification, which it does not check", () => {
      const { app, site } = regions();
      makeAlarm(site);
      // Hand-written, as LambdaAction is newer than this package's aws-cdk-lib floor.
      routeTo(site, {
        bind: () => ({
          alarmActionArn: `arn:aws:lambda:us-east-1:${TEST_ACCOUNT}:function:responder`,
        }),
      });

      expect(() => app.synth()).not.toThrow();
    });
  });
});
