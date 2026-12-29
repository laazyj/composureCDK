# @composurecdk/costexplorer

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

Cost Explorer: AWS Cost Anomaly Detection and cost allocation tag builders for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

[Cost Anomaly Detection](https://docs.aws.amazon.com/cost-management/latest/userguide/manage-ad.html) learns your spending patterns and alerts on spend that breaks them. It catches the spike a fixed budget misses, such as a runaway sandbox, without a threshold set in advance. Detection is free; alerts sent through SNS are billed as SNS.

This package wraps the CDK L1s [`CfnAnomalyMonitor`](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_ce.CfnAnomalyMonitor.html) and [`CfnAnomalySubscription`](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_ce.CfnAnomalySubscription.html); CDK has no L2 for Cost Explorer. The builders write the monitor's `MonitorSpecification` and each subscription's `ThresholdExpression`, so you never hand-write Cost Explorer JSON. They also grant Cost Anomaly Detection access to the SNS topics, and KMS keys, that alerts go through.

## Anomaly Monitor Builder

```ts
import { createAnomalyMonitorBuilder, email } from "@composurecdk/costexplorer";

createAnomalyMonitorBuilder()
  .monitorName("LinkedAccounts")
  .byLinkedAccount()
  .addSubscription("daily", {
    frequency: "DAILY",
    emails: [email("finops@example.com")],
    minImpact: { absolute: 10, percentage: 40 }, // the default is $100; see Thresholds
  })
  .addSubscription("immediate", {
    frequency: "IMMEDIATE",
    sns: ref<TopicBuilderResult>("costAlerts").get("topic"),
    minImpact: { absolute: 500 },
  })
  .build(stack, "LinkedAccountsMonitor");
```

### What a monitor watches

Set it with one of these. Each replaces any earlier choice, and `build()` throws if none is set.

| Setter                              | Monitor                                                     | Where                        |
| ----------------------------------- | ----------------------------------------------------------- | ---------------------------- |
| `byService()`                       | AWS managed: each AWS service separately                    | any account; one per account |
| `byLinkedAccount()`                 | AWS managed: each linked account separately                 | management account only      |
| `byTag(key)`                        | AWS managed: each value of a cost allocation tag            | management account only      |
| `byCostCategory(name)`              | AWS managed: each value of a cost category                  | management account only      |
| `forLinkedAccounts(ids)`            | customer managed: 1 to 10 accounts, added together          | management account           |
| `forTagValues(key, values)`         | customer managed: 1 to 10 values of one tag, added together | management account           |
| `forCostCategoryValue(name, value)` | customer managed: one cost category value                   | management account           |

An **AWS managed** monitor tracks the top 5,000 values of its dimension, evaluates each one separately, and picks up new values, such as a new sandbox account, by itself. A **customer managed** monitor watches the total of the values you list. A customer managed monitor can't be converted into an AWS managed one later.

AWS's [best practices](https://docs.aws.amazon.com/cost-management/latest/userguide/getting-started-ad.html):

- Keep the AWS services monitor.
- Add **one** AWS managed monitor on your primary cost dimension, usually linked account.
- Use customer managed monitors only for groups that need their own threshold.
- Don't build monitors that overlap, or the same anomaly is alerted twice.

### Properties

| Setter                  | Purpose                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `monitorName(name)`     | The name the console and alerts show. Defaults to the build id. Renaming doesn't replace the monitor. |
| `coverage(coverage)`    | What the monitor watches, as an `AnomalyMonitorCoverage`; the setters above set it.                   |
| `removalPolicy(policy)` | What happens when the monitor leaves the stack; see [Defaults](#defaults).                            |
| `topicPolicy(boolean)`  | Whether to grant access to alert topics; see [SNS topics and KMS keys](#sns-topics-and-kms-keys).     |
| `tag(key, value)`       | Tags the monitor and its subscriptions.                                                               |

Tags reach the monitor and its subscriptions from aws-cdk-lib 2.194.0, the release that made `AWS::CE` resources taggable. On earlier releases CDK drops them without a warning.

## Alerts

`addSubscription(key, alert)` adds an `AWS::CE::AnomalySubscription` on the monitor. The alert's frequency and channel are one type, so you can't write a pairing that Cost Anomaly Detection rejects:

| `frequency`   | Sends                                                                       | To                |
| ------------- | --------------------------------------------------------------------------- | ----------------- |
| `"DAILY"`     | the previous day's top 10 anomalies by impact, generated at about 00:00 UTC | `emails`: 1 to 10 |
| `"WEEKLY"`    | a summary of the week's anomalies                                           | `emails`: 1 to 10 |
| `"IMMEDIATE"` | each anomaly as it is detected                                              | `sns`: one topic  |

Construct each address with `email(string)`, which validates and brands it; bare strings are rejected at compile time. `sns` takes an `ITopic` or a `ref` to a topic built by another component. From the topic, route alerts on: to Slack or Chime through Amazon Q Developer in chat applications, or to a Lambda function.

A subscription is named `<build id>-<key>` unless the alert sets `subscriptionName`.

### Thresholds

`minImpact` sets the smallest anomaly a subscription alerts on, by its total impact:

```ts
minImpact: { absolute: 100 }                              // $100 of impact or more
minImpact: { percentage: 40 }                             // 40% over expected spend or more
minImpact: { absolute: 100, percentage: 40 }              // both (the default)
minImpact: { absolute: 1000, percentage: 40, match: "any" } // either
```

It defaults to `{ absolute: 100, percentage: 40 }`: the thresholds AWS gives the subscription it creates for new Cost Explorer accounts. For a small or sandbox account, set something lower. Anomalies below the threshold still appear in the console and the `GetAnomalies` API.

The builder renders `minImpact` as a `ThresholdExpression`, never the deprecated `Threshold`. Values run from 0 to 10,000,000,000; anything else throws at synth.

### One subscription across several monitors

To alert on several monitors from one subscription, or on a monitor the app doesn't manage, use `createAnomalySubscriptionBuilder()`. `monitors` takes monitors built in the app, `ref`s to them, and ARNs:

```ts
import { compose, ref } from "@composurecdk/core";
import {
  type AnomalyMonitorBuilderResult,
  createAnomalyMonitorBuilder,
  createAnomalySubscriptionBuilder,
  email,
} from "@composurecdk/costexplorer";

compose(
  {
    linkedAccounts: createAnomalyMonitorBuilder().byLinkedAccount(),
    digest: createAnomalySubscriptionBuilder()
      .monitors([
        ref<AnomalyMonitorBuilderResult>("linkedAccounts").get("monitor"),
        "arn:aws:ce::111122223333:anomalymonitor/0123abcd-…", // the services monitor AWS created
      ])
      .alert({ frequency: "DAILY", emails: [email("finops@example.com")] }),
  },
  { linkedAccounts: [], digest: ["linkedAccounts"] },
).build(stack, "CostMonitoring");
```

## The services monitor that may already exist

An account may have only **one** AWS services monitor. Since 27 March 2023, AWS has [created one](https://aws.amazon.com/about-aws/whats-new/2023/03/aws-cost-anomaly-detection-configured-cost-explorer-users) for each standalone or management account that enables Cost Explorer, with a daily email to the account's primary address. In those accounts, and in any account where someone made one in the console, `byService()` fails on the one deploy that creates it, with `Limit exceeded on dimensional spend monitor creation`. CloudFormation rolls that deploy back, and it fails the same way on each retry. Once a create succeeds, later deploys don't touch the monitor.

Member accounts, and accounts that enabled Cost Explorer before that date, have no services monitor unless someone made one, and `byService()` deploys there.

To find out, run `aws ce get-anomaly-monitors --region us-east-1` and look for `"MonitorDimension": "SERVICE"`. If there is one, you can:

- leave it, and subscribe to it by its ARN with `createAnomalySubscriptionBuilder()`;
- [adopt it](#adopting-an-existing-monitor) with `cdk import`; or
- delete it, then deploy `byService()`.

The other AWS managed monitors fail the same way in a management account that already has its one AWS managed monitor besides the services monitor. In a member account, only `byService()` can be created. Any other setter, even `forLinkedAccounts()` listing just that account, fails with `Linked accounts can only create AWS Services monitor`.

Synth can't see the account, so the builder doesn't warn about any of this.

### Adopting an existing monitor

`cdk import` puts a monitor that already exists under the stack: one AWS created, one made in the console, or one a destroyed stack retained. Import takes the monitor as it is, and a later deploy doesn't correct what differs from the code. So before importing, make the code match the monitor:

- set `monitorName` to its current name;
- keep stack and app tags off it, as in [Changes that replace a monitor](#changes-that-replace-a-monitor), since import doesn't apply them and adding them later replaces the monitor.

Then run `cdk import` and give the monitor's ARN when it asks for `MonitorArn`. Without a terminal, pass `--resource-mapping` a file such as `{ "<logical id>": { "MonitorArn": "arn:aws:ce::…" } }`. Run drift detection afterwards to confirm nothing differs.

## Defaults

| Property        | Default                                           | Rationale                                                                                         |
| --------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `removalPolicy` | `RETAIN` for an AWS managed monitor               | It is an account singleton, and console subscriptions or other apps may be attached to it.        |
| `removalPolicy` | `DESTROY` for a customer managed monitor          | An account may have 500, and nothing outside the stack is likely to depend on one.                |
| `minImpact`     | `{ absolute: 100, percentage: 40, match: "all" }` | AWS's own thresholds for the subscription it creates.                                             |
| `topicPolicy`   | `true`                                            | Cost Anomaly Detection can't deliver to a topic, or through a key, whose policy doesn't allow it. |

Exported as `ANOMALY_MONITOR_DEFAULTS` and `ANOMALY_SUBSCRIPTION_DEFAULTS`.

A retained monitor outlives its stack. Destroy the stack and deploy it again, and the create fails on the quota until you delete the old monitor by hand or [adopt it](#adopting-an-existing-monitor). Set `.removalPolicy(RemovalPolicy.DESTROY)` on a short-lived stack. `@composurecdk/iam`'s OIDC provider is retained for the same reason, at the same cost.

## Changes that replace a monitor

Changing a monitor's coverage or its tags replaces it, and a subscription's tags replace the subscription. Renaming either doesn't. CloudFormation creates the replacement before deleting the old resource ([PATH-3](https://github.com/laazyj/composureCDK/blob/main/docs/guide/principles.md#path-3-when-a-resource-has-to-move-keep-its-id-or-plan-its-replacement)). For an AWS managed monitor, an account singleton, the create fails on the quota and CloudFormation rolls back to the old monitor. Tags applied to a whole stack or app with `Tags.of(...)` reach the monitor too, and so does upgrading aws-cdk-lib to 2.194.0 or later, the release that made these resources taggable: tags that CDK dropped until then appear, and replace the monitor. Before changing either on a deployed AWS managed monitor, check the change set. If only tags replace it, keep them off the monitor instead, for example with `Tags.of(scope).add(key, value, { excludeResourceTypes: ["AWS::CE::AnomalyMonitor"] })`. Otherwise, use three deploys, so the old monitor is deleted before its replacement is created:

1. Set `.removalPolicy(RemovalPolicy.DESTROY)` and change nothing else. The monitor isn't replaced.
2. Remove the monitor from the stack. CloudFormation deletes it and its subscriptions.
3. Add it back with the change, and drop the override, so it is retained again.

The new monitor has a new ARN. Subscriptions the stack builds follow it. Point anything else that subscribes by ARN, such as a console subscription or another app, at the new one.

## SNS topics and KMS keys

When an alert goes to an SNS topic, the builder adds a statement to the topic's own access policy allowing `costalerts.amazonaws.com` to `SNS:Publish`. The statement is conditioned on `aws:SourceAccount`, as [AWS documents](https://docs.aws.amazon.com/cost-management/latest/userguide/ad-SNS.html), against the [confused deputy problem](https://docs.aws.amazon.com/IAM/latest/UserGuide/confused-deputy.html).

If the topic is encrypted with a KMS key created in the app, the builder also allows `costalerts.amazonaws.com` `kms:GenerateDataKey*` and `kms:Decrypt` in the key policy. Without that, alerts to an encrypted topic are never delivered. If the key was imported, its policy can't be changed here, and the builder warns (`TOPIC_KEY_NOT_GRANTED_WARNING_ID`). Make the grant where the key is owned, then acknowledge the warning.

An imported topic's access policy can't be added to either. The builder creates a standalone `TopicPolicy` granting only the Cost Anomaly Detection statement, which replaces the topic's existing policy, and warns (`IMPORTED_TOPIC_POLICY_WARNING_ID`). `result.topicPolicies` holds these policies, keyed by the topic's construct path.

Set `.topicPolicy(false)` to manage the topic and key policies yourself. Nothing checks them: the subscription is created and its subscriber shows `CONFIRMED` without them, so a missing grant shows only as alerts that never arrive.

Use a standard topic. Whether Cost Anomaly Detection delivers to a FIFO topic, which needs a message group ID, isn't documented.

## EventBridge

An `IMMEDIATE` subscription also emits an EventBridge event for each anomaly, with its impact, root causes and monitor ARN. Match it with [`@composurecdk/events`](https://github.com/laazyj/composureCDK/blob/main/packages/events/README.md):

```ts
createRuleBuilder().eventPattern({ source: ["aws.ce"], detailType: ["Anomaly Detected"] });
```

See [Using EventBridge with Cost Anomaly Detection](https://docs.aws.amazon.com/cost-management/latest/userguide/cad-eventbridge.html) for the event's fields.

## Cost Allocation Tags Builder

A tag counts in billing data only once it is activated as a cost allocation tag. Until then, a `byTag(key)` monitor, a budget filtered on the tag and a cost category built from it see nothing, and nothing says so. The builder activates the keys as part of the deploy:

```ts
import { createCostAllocationTagsBuilder } from "@composurecdk/costexplorer";

createCostAllocationTagsBuilder()
  .activate(["team", "cost-centre"])
  .build(stack, "CostAllocationTags");
```

Give each key exactly as `aws ce list-cost-allocation-tags --region us-east-1` lists it. Keys are case sensitive, and the API needs the prefix the console hides: `aws:createdBy`, or `accountTag/department` for an account tag ([formats](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/activating-tags.html#activating-tags-api)). `activate()` calls add up, and a key given twice is activated once.

There is no CloudFormation resource for activation, so the builder deploys a custom resource and a small Lambda, and needs a [bootstrapped](https://docs.aws.amazon.com/cdk/v2/guide/bootstrapping.html) environment. The Lambda calls `ce:UpdateCostAllocationTagsStatus`, the only permission it has unless it [backfills](#backfilling-history). That call succeeds even when it skips keys it can't find, so the Lambda reads the keys it skipped and fails the deploy, naming them.

- **Deploy in the management account.** Activation works only in an organization's management account, or in a standalone account, and applies to the whole account. In a member account the deploy fails with `AccessDeniedException`. Synth can't see the account, so the builder doesn't warn.
- **Expect the first deploy to fail.** A key can be activated only once a resource carries it, and it can take 24 hours to appear after it is first applied. A deploy that adds the tag to resources and activates it at once fails, and CloudFormation rolls it back. Deploy again the next day. Cost Explorer then shows the tag from its next refresh, up to 24 hours later, with no history from before activation unless you [backfill](#backfilling-history).
- **Keys stay active by default.** Removing a key from the builder, or removing the builder, leaves it active, because other stacks, reports, budgets and cost categories may depend on it. With `.removalPolicy(RemovalPolicy.DESTROY)`, each key is deactivated when it is removed, even if something else activated it first. Only this setter decides: a stack-wide removal policy, such as `RemovalPolicies.of(stack)`, doesn't reach it. Deactivation never fails the deploy: a key that can't be deactivated is logged and left.
- **Check the quota.** An account may have 500 active keys, adjustable in Service Quotas. A deploy that would exceed it fails and changes nothing.

| Setter                  | Purpose                                                       |
| ----------------------- | ------------------------------------------------------------- |
| `activate(keys)`        | Adds tag keys to activate. `build()` throws if none is added. |
| `removalPolicy(policy)` | `RETAIN` (the default) or `DESTROY`; see above.               |
| `backfill({ months })`  | Backfills history; see below. Off by default.                 |
| `tag(key, value)`       | Tags the Lambda's log group.                                  |

The default is exported as `COST_ALLOCATION_TAGS_DEFAULTS`.

### Backfilling history

A newly activated key counts only from its activation. A [backfill](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/activating-tags.html) rewrites cost data from the first of an earlier month, so the key's costs count from then:

```ts
createCostAllocationTagsBuilder()
  .activate(["team", "cost-centre"])
  .backfill({ months: 12 }) // from the first of the month a year ago
  .build(stack, "CostAllocationTags");
```

`months` counts back from the current month: `0` is the current month, and `12` is as far as AWS goes. The Lambda works out the date when it runs, so the setting stays valid as time passes.

- **A backfill applies to every key in the account,** not only the builder's. It gives each backfilled month every key's _current_ status, so a key deactivated elsewhere loses its history for those months too.
- **It runs only when a deploy activates a key it hadn't before:** on the first deploy, and when a key is added. A deploy that only removes keys doesn't backfill, but a later one that adds a key does, and it erases the history of any key deactivated meanwhile.
- **AWS allows one backfill a day.** If another ran in the last 24 hours, or is still running, the Lambda logs the refusal and the deploy succeeds, because the keys are already active. Later deploys don't retry it. Request it again from the Billing console's **Cost allocation tags** page, or with `aws ce start-cost-allocation-tag-backfill`. The activation's `Backfill` attribute records what the deploy did, `requested`, `refused` or `none`, so `new CfnOutput(stack, "Backfill", { value: result.activation.getAttString("Backfill") })` shows it in the deploy's output.
- **It finishes after the deploy.** Check its progress with `aws ce list-cost-allocation-tag-backfill-history --region us-east-1`.

## Before you deploy

- **Enable Cost Explorer** in the management account first.
- **Activate the tags a monitor reads.** A `byTag(key)` or `forTagValues(key, values)` monitor sees costs only once the key is an active cost allocation tag; see [Cost Allocation Tags Builder](#cost-allocation-tags-builder).
- **Put monitors in a long-lived account stack.** Monitors watch the account, not an app. Keep them with the account's budgets, in a stack that isn't torn down with an environment ([ALARM-4](https://github.com/laazyj/composureCDK/blob/main/docs/guide/principles.md#alarm-4-account-scoped-components-live-once-per-account-and-region-in-a-stack-that-lives-as-long-as-the-account)).
- **Expect a delay.** Detection runs about three times a day, on cost data that lags by up to 24 hours. A new monitor can take 24 hours to start, and a service needs 10 days of history before its anomalies are detected.
- **Know what isn't covered.** Detection analyses only usage charges, on net unblended cost. It doesn't cover AWS Marketplace (apart from Amazon Bedrock third-party models), AWS Support, WorkSpaces, Cost Explorer, Budgets, AWS Shield, Route 53 or ACM. See [Quotas](https://docs.aws.amazon.com/cost-management/latest/userguide/management-limits.html).
- **Keep app-wide tags off AWS managed monitors.** A tag added with `Tags.of(app)` or `Tags.of(stack)` replaces the monitor, and the replacement fails on the one-per-account quota; see [Changes that replace a monitor](#changes-that-replace-a-monitor).
- **Check the quotas:** 500 customer managed monitors and 100 subscriptions per account, and 10 email recipients and one SNS topic per subscription.

## Build Result

```ts
interface AnomalyMonitorBuilderResult {
  monitor: CfnAnomalyMonitor; // ARN: monitor.attrMonitorArn
  subscriptions: Record<string, CfnAnomalySubscription>; // by addSubscription key
  topicPolicies: Record<string, TopicPolicy>; // imported topics only
}

interface AnomalySubscriptionBuilderResult {
  subscription: CfnAnomalySubscription;
  topicPolicies: Record<string, TopicPolicy>;
}

interface CostAllocationTagsBuilderResult {
  activation: CustomResource; // Custom::CostAllocationTags
  logGroup: LogGroup; // written by the Lambda and CDK's provider framework
}
```
