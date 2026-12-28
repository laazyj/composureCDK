/**
 * A throwaway CDK app that settles, against a real AWS account, the points the
 * Cost Anomaly Detection docs leave unclear. It is not an example and is never
 * deployed by CI: run it by hand, or by an agent, from CHECKLIST.md, which also
 * lists the context values it reads.
 *
 * It imports the package's source, not its build, so it always tests the
 * branch it sits on. It synthesises with LegacyStackSynthesizer and without
 * CDK metadata, so no stack needs a bootstrapped account and
 * CeSandbox-ServicesMonitor stays importable with `cdk import`.
 */
import {
  App,
  CfnWaitConditionHandle,
  Duration,
  LegacyStackSynthesizer,
  RemovalPolicy,
  Stack,
} from "aws-cdk-lib";
import { CfnAnomalySubscription } from "aws-cdk-lib/aws-ce";
import { Key } from "aws-cdk-lib/aws-kms";
import { Topic } from "aws-cdk-lib/aws-sns";
import {
  createAnomalyMonitorBuilder,
  createAnomalySubscriptionBuilder,
  email as toEmail,
  type IAnomalyMonitorBuilder,
} from "../src/index.js";
import { toThresholdExpression } from "../src/min-impact.js";
import { grantCostAlertsTopicAccess } from "../src/topic-access.js";

const app = new App({ analyticsReporting: false });
const context = (key: string): string | undefined => {
  const value: unknown = app.node.tryGetContext(key);
  return typeof value === "string" && value !== "" ? value : undefined;
};

const stack = (name: string): Stack =>
  new Stack(app, `CeSandbox-${name}`, { synthesizer: new LegacyStackSynthesizer() });

// --- The services monitor: the account singleton a member account can own ---

{
  const s = stack("ServicesMonitor");
  if (context("withMonitor") === "false") {
    // CloudFormation refuses a stack with no resources.
    new CfnWaitConditionHandle(s, "Placeholder");
  } else {
    const builder = createAnomalyMonitorBuilder()
      .monitorName(context("monitorName") ?? "CeSandbox-Services")
      .byService();
    const tagValue = context("tagValue");
    if (tagValue) builder.tag("ce-sandbox", tagValue);
    const removal = context("removal");
    if (removal) {
      builder.removalPolicy(removal === "destroy" ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN);
    }
    builder.build(s, "Monitor");
  }
}

// --- Monitors only a management account can create; each is expected to fail ---

const account = context("accountId");
const managementOnly: Record<string, (b: IAnomalyMonitorBuilder) => IAnomalyMonitorBuilder> = {
  LinkedAccountMonitor: (b) => b.byLinkedAccount(),
  TagMonitor: (b) => b.byTag("ce-sandbox"),
  CostCategoryMonitor: (b) => b.byCostCategory("ce-sandbox"),
  CustomTagMonitor: (b) => b.forTagValues("ce-sandbox", ["v1"]),
  CustomCostCategoryMonitor: (b) => b.forCostCategoryValue("ce-sandbox", "v1"),
  ...(account && { CustomLinkedAccountMonitor: (b) => b.forLinkedAccounts([account]) }),
};
for (const [name, configure] of Object.entries(managementOnly)) {
  configure(createAnomalyMonitorBuilder().removalPolicy(RemovalPolicy.DESTROY)).build(
    stack(`MemberAccount-${name}`),
    "Monitor",
  );
}

// --- Subscriptions on an existing monitor ---

const monitorArn = context("monitorArn");
const address = context("email");

if (monitorArn && address) {
  const s = stack("Thresholds");
  const emails = [toEmail(address)];
  const variants = {
    AbsoluteOnly: { frequency: "DAILY", emails, minImpact: { absolute: 1 } },
    PercentageOnly: { frequency: "DAILY", emails, minImpact: { percentage: 10 } },
    // Not "Default": CDK leaves a construct with that id out of unique ids.
    DefaultThreshold: { frequency: "DAILY", emails },
    AnyWeekly: {
      frequency: "WEEKLY",
      emails,
      minImpact: { absolute: 1000, percentage: 40, match: "any" },
    },
  } as const;
  for (const [name, alert] of Object.entries(variants)) {
    createAnomalySubscriptionBuilder()
      .subscriptionName(`CeSandbox-${name}`)
      .monitors([monitorArn])
      .alert(alert)
      .build(s, name);
  }
}

if (monitorArn) {
  const immediate = (name: string, configure: (s: Stack) => Topic, topicPolicy = true): void => {
    const s = stack(name);
    createAnomalySubscriptionBuilder()
      .subscriptionName(`CeSandbox-${name}`)
      .monitors([monitorArn])
      .alert({ frequency: "IMMEDIATE", sns: configure(s) })
      .topicPolicy(topicPolicy)
      .build(s, "Subscription");
  };
  immediate("EncryptedTopic", (s) => {
    const key = new Key(s, "Key", {
      removalPolicy: RemovalPolicy.DESTROY,
      pendingWindow: Duration.days(7),
    });
    return new Topic(s, "Topic", { masterKey: key });
  });
  immediate("PlainTopic", (s) => new Topic(s, "Topic"));
  immediate("FifoTopic", (s) => new Topic(s, "Topic", { fifo: true }));
  immediate("NoTopicPolicy", (s) => new Topic(s, "Topic"), false);

  // Pairs the builder's types forbid, written with the L1 to see whether AWS
  // rejects them too. Everything else matches what the builder renders.
  const forbidden = (
    name: string,
    frequency: string,
    subscriber: (s: Stack) => CfnAnomalySubscription.SubscriberProperty,
  ): void => {
    const s = stack(`Forbidden-${name}`);
    const subscription = new CfnAnomalySubscription(s, "Subscription", {
      subscriptionName: `CeSandbox-Forbidden-${name}`,
      frequency,
      monitorArnList: [monitorArn],
      subscribers: [subscriber(s)],
      thresholdExpression: toThresholdExpression(s, { absolute: 100 }, name),
    });
    // Created last, so a missing topic policy can't be the reason it fails.
    subscription.node.addDependency(...s.node.children.filter((c) => c !== subscription));
  };
  forbidden("DailySns", "DAILY", (s) => {
    const topic = new Topic(s, "Topic");
    grantCostAlertsTopicAccess(s, "Subscription", [topic]);
    return { type: "SNS", address: topic.topicArn };
  });
  if (address) {
    forbidden("ImmediateEmail", "IMMEDIATE", () => ({ type: "EMAIL", address }));
  }
}
