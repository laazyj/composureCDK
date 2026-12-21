# @composurecdk/budgets

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

AWS Budgets builder for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

This package provides a fluent builder for `AWS::Budgets::Budget` with well-architected defaults, percentage-threshold notification helpers, [budget actions](#budget-actions) with least-privilege execution roles, and automatic `budgets.amazonaws.com` publish permission on SNS subscriber topics. It wraps the CDK L1 [CfnBudget](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_budgets.CfnBudget.html) construct — there is no L2 for Budgets.

## Budget Builder

```ts
import { createBudgetBuilder, email } from "@composurecdk/budgets";

const budget = createBudgetBuilder()
  .budgetName("AgentBudget")
  .limit({ amount: 50 })
  .notifyOnActual(100, { emails: [email("ops@example.com")] })
  .build(stack, "AgentBudget");
```

### Properties

Every field on [CfnBudget.BudgetDataProperty](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_budgets.CfnBudget.BudgetDataProperty.html) that tends to be set by hand is surfaced as a fluent setter:

| Setter              | Purpose                                                               |
| ------------------- | --------------------------------------------------------------------- |
| `budgetName(name)`  | `BudgetName` — stable identifier in the console and across regions.   |
| `budgetType(type)`  | `BudgetType` — `COST`, `USAGE`, `RI_UTILIZATION`, `RI_COVERAGE`, etc. |
| `timeUnit(unit)`    | `TimeUnit` — `DAILY`, `MONTHLY`, `QUARTERLY`, `ANNUALLY`.             |
| `limit({ amount })` | `BudgetLimit` — required for `COST` and `USAGE` budgets.              |
| `costFilters(map)`  | `CostFilters` — e.g. `{ Service: ["AmazonEC2"] }`.                    |
| `costTypes(types)`  | `CostTypes` passthrough.                                              |

### Notifications

Each notification takes a `NotifySubscribers` object with **at most one** `sns` topic and a list of validated `emails` — AWS Budgets caps every notification at 1 SNS subscriber plus up to 10 EMAIL subscribers. The shape encodes that constraint in the type system: passing two SNS topics is unrepresentable.

```ts
import { email } from "@composurecdk/budgets";

createBudgetBuilder()
  .limit({ amount: 100 })
  .notifyOnActual(80, { emails: [email("ops@example.com")] }) // 80% ACTUAL → email
  .notifyOnForecasted(100, { sns: ref("alerts", (r) => r.topic) }) // 100% FORECASTED → SNS topic
  .notifyOnActual(100, {
    sns: killSwitchTopic,
    emails: [email("oncall@example.com")],
  }) // hard breach → automation + human
  .addNotification({
    notificationType: "ACTUAL",
    threshold: 120,
    thresholdType: "ABSOLUTE_VALUE",
    subscribers: { emails: [email("oncall@example.com")] },
  });
```

Email addresses must be constructed via `email(string)`, which validates and brands the value — bare strings are rejected at compile time. The `sns` slot accepts an `ITopic` instance or a `Resolvable<ITopic>` reference to a topic owned by a sibling component.

### Recommended Thresholds

```ts
createBudgetBuilder()
  .limit({ amount: 50 })
  .withRecommendedThresholds({ emails: [email("ops@example.com")] });
```

Applies the AWS Cost Optimization pillar defaults: `ACTUAL` at 80% and `FORECASTED` at 100%.

### Currency

`limit({ amount, unit })` validates `unit` against the AWS-Budgets-supported ISO 4217 set (`DEFAULT_BUDGET_CURRENCIES`). Typos like `"ZZZ"` throw at synth instead of mid-deploy. Because the synth context cannot see an account's billing currency, anything other than `"USD"` also emits a non-fatal warning (`@composurecdk/budgets:limit-currency`) — verify the configured unit matches your billing currency before deploying.

### Tags

`.tag(key, value)` and `.tags({...})` tag everything the builder creates: the budget, its [actions](#budget-actions) and their execution roles, and its [alarms](#recommended-alarms). Each resource is tagged only from the aws-cdk-lib release that made it taggable, and below that CDK leaves its tags off: the budget from 2.275.0, an action from 2.143.0, an alarm from 2.138.0.

## Budget Actions

A [budget action](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-controls.html) does something when a threshold is crossed, not just notifies someone. `addAction(key, entry)` adds one. The trigger has the same shape as `addNotification`'s, and `definition.type` picks what the action does:

| `definition.type`   | What it does                                                                      |
| ------------------- | --------------------------------------------------------------------------------- |
| `APPLY_SCP_POLICY`  | Attaches a service control policy to accounts or OUs. Management account only.    |
| `APPLY_IAM_POLICY`  | Attaches an IAM managed policy to roles, groups or users.                         |
| `RUN_SSM_DOCUMENTS` | Stops EC2 (`STOP_EC2_INSTANCES`) or RDS (`STOP_RDS_INSTANCES`) instances via SSM. |

Here, a cost kill switch for a sandbox account emails a warning at 80% of the limit and, at 100%, attaches a "freeze" SCP:

```ts
import { compose, ref } from "@composurecdk/core";
import { createBudgetBuilder, email } from "@composurecdk/budgets";
import {
  createServiceControlPolicyBuilder,
  target,
  type ServiceControlPolicyBuilderResult,
} from "@composurecdk/organizations";

compose(
  {
    sandboxFreeze: createServiceControlPolicyBuilder()
      .name("SandboxFreeze")
      .addStatements([denyCreateAndLaunch])
      .detached(), // the budget action owns the attachment

    sandboxCeiling: createBudgetBuilder()
      .budgetName("SandboxCeiling")
      .limit({ amount: 150 })
      .costFilters({ LinkedAccount: [SANDBOX_ACCOUNT] })
      .notifyOnActual(80, { emails: [email("alerts@example.com")] })
      .addAction("freeze", {
        notificationType: "ACTUAL",
        threshold: 100,
        approvalModel: "AUTOMATIC",
        subscribers: { emails: [email("alerts@example.com")] },
        definition: {
          type: "APPLY_SCP_POLICY",
          policy: ref("sandboxFreeze", (r: ServiceControlPolicyBuilderResult) => r.policy),
          targets: [target.account(SANDBOX_ACCOUNT)],
        },
      }),
  },
  { sandboxFreeze: [], sandboxCeiling: ["sandboxFreeze"] },
);
```

The action targets the account the budget filters on. Targeting the OU would freeze every account in it when this one overspends, so do that only when the budget covers the whole OU.

The other types:

```ts
// Attach a deny policy to the developers' role.
definition: {
  type: "APPLY_IAM_POLICY",
  policy: denyLaunchPolicy, // an IManagedPolicy, or its ARN
  roles: [ref("devRole", (r: RoleBuilderResult) => r.role)], // and/or groups, users
}

// Stop instances.
definition: {
  type: "RUN_SSM_DOCUMENTS",
  subtype: "STOP_EC2_INSTANCES",
  region: "eu-west-2",
  instanceIds: [ref("bastion", (r) => r.instance.instanceId)],
}
```

`approvalModel` has no default. `AUTOMATIC` runs the action as soon as the threshold is crossed. `MANUAL` notifies the subscribers and waits for someone to run it from the budget's alert in the console. Choose `MANUAL` when a person should judge whether to act, such as stopping production instances. Choose `AUTOMATIC` when nobody may be awake to approve and the action is safe to take unattended, such as freezing a sandbox. Either way, the subscribers are told when the action is pending or has run.

The key names the action in `result.actions` and in its construct id (`<id><Key>Action`), so reordering actions doesn't replace them. Changing `definition.type`, or the budget's name, replaces the action.

### Execution role

AWS Budgets assumes an execution role to run and reverse the action. Unless the entry passes its own `executionRole`, the builder creates one per action, as `result.actions[key].role`. It trusts `budgets.amazonaws.com` only for budgets in this account, with the [confused-deputy conditions](https://docs.aws.amazon.com/cost-management/latest/userguide/cross-service-confused-deputy-prevention.html) AWS recommends (`aws:SourceAccount`, and `aws:SourceArn` = `arn:<partition>:budgets::<account>:budget/*`). Its permissions cover only what the definition needs:

| Type                | Permissions                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APPLY_SCP_POLICY`  | `organizations:AttachPolicy`/`DetachPolicy` on that policy and those targets. The organization's ID isn't known at synth, so the ARNs read `o-*`; policy, OU and account IDs are unique across AWS, so the grant still names only them.                                                                                                                                                                                                       |
| `APPLY_IAM_POLICY`  | `iam:Attach…Policy`/`Detach…Policy` on those roles, groups and users, conditioned on `iam:PolicyARN` being that policy.                                                                                                                                                                                                                                                                                                                       |
| `RUN_SSM_DOCUMENTS` | `ssm:StartAutomationExecution` on the Stop and Start documents for that subtype, in that Region. Stop and Start on those instances, and the describe call, conditioned on `aws:CalledVia` being SSM. Based on AWS's managed [`AWSBudgetsActions_RolePolicyForResourceAdministrationWithSSM`](https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AWSBudgetsActions_RolePolicyForResourceAdministrationWithSSM.html), scoped down. |

The Start and Detach permissions are there so the action can be reversed. AWS recommends its managed policies so that a role never needs updating when Budgets gains a feature. The builder scopes the role tightly instead, so a mistyped target can't widen what the role may touch. Pass your own `executionRole` if you would rather use the managed policy.

### Checks at synth

- **SCP actions:**
  - The policy is an `AWS::Organizations::Policy` of type `SERVICE_CONTROL_POLICY` with no targets of its own. Otherwise CloudFormation and the action would both own its attachments: a reversal detaches it, and the next deploy re-attaches it. Create it with `detached()`.
  - The policy ID (`p-…`) is well-formed.
  - There are 1 to 100 targets, and each is a root, OU or account ID.
- **IAM actions:**
  - The policy ARN is well-formed.
  - There is at least one principal, and at most 100 of each kind.
- **SSM actions:**
  - The Region is well-formed.
  - There are 1 to 100 instances.
- **Every action:** there is at least one subscriber: up to one SNS topic and ten email addresses. An SNS subscriber gets the same [topic policy](#automatic-sns-topic-policies) as a notification's.

An SCP action that targets the organization root emits a warning (`@composurecdk/budgets:scp-action-root-target`): it reaches every member account at once. AWS [recommends](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps.html) not attaching an SCP to the root without testing it on an OU first. Acknowledge the warning if an organization-wide action is intended. To fail synth instead, install [`organizationsPolicy`](https://github.com/laazyj/composureCDK/blob/main/packages/organizations/README.md#organizationspolicy) from `@composurecdk/organizations` on the app; it allows a deliberate root action by the name of its SCP, when that SCP is in the same stack.

The builder can't check that the stack deploys to the management account. Only a management account can apply SCPs.

### Operating budget actions

- **It's a backstop, not a real-time cap.** AWS billing data is [updated at least once a day](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-best-practices.html), and Budgets refreshes up to three times a day, [typically 8 to 12 hours apart](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/budgets-managing-costs.html). Spend keeps accruing until the next refresh. Set the action's threshold low enough to allow for that.
- **Warn before you act.** Put a notification at a lower threshold, as in the example above, so people hear about rising spend before anything changes.
- **`ACTUAL` and `FORECASTED` triggers behave differently.** An `ACTUAL` threshold [triggers once per budget period](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-best-practices.html). A forecast needs about five weeks of usage history before it triggers anything, and can trigger again if the forecast dips below the threshold and rises over it again.
- **Reversing an action.** You reverse an action from the budget's alert in the console, or with the Budgets API. A reversed action is [not evaluated again for the rest of the budget period](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-action-review.html), unless you **Reset** it. AWS doesn't document whether an action that has run is reversed when a new period starts. Plan to reverse it yourself, for example after raising the limit.
- **A freeze SCP should deny creating, not deleting.** AWS suggests SCPs ["so that you don't need to provision any new resources"](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-controls.html). Deny launching and creating, such as `ec2:RunInstances`, but leave delete and stop actions allowed, so people can still clean up and bring spend down. Creation denies don't stop usage-billed calls on what already exists, such as Bedrock model invocation; deny those too if the freeze should stop that spend. Exempt a break-glass role with `exceptPrincipals`. SCPs never affect the management account.
- **Each triggered SCP action uses one of its target's SCP slots.** A root, OU or account can have [at most 10 SCPs attached](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_reference_limits.html), and `FullAWSAccess` takes one. Leave a slot free for the action. If you count slots in your own checks, count the action's targets too (they aren't on any `AWS::Organizations::Policy` in the template); [`organizationsPolicy`](https://github.com/laazyj/composureCDK/blob/main/packages/organizations/README.md#organizationspolicy) already does.
- **`cdk diff` doesn't show what an action attached.** CloudFormation doesn't own the attachment. After an action runs, or when a period rolls over, check it with `aws organizations list-targets-for-policy --policy-id <freeze policy ID>`.
- **Stopping instances in an Auto Scaling group doesn't stick.** Auto Scaling [restarts or replaces them](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-best-practices.html). Pair the stop action with an action that removes the permissions the group launches with.
- **SSM actions work only in the budget's own account.** From the management account, an SCP action can reach other accounts, but an action [can't stop instances in another account](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-controls.html).
- **History:** the console shows actions configured and run in the last 60 days. CloudTrail and the `DescribeBudgetActionHistories` API keep the full record.

## Constraints

`constraints.validate` exposes this package's validators: `email`, and for budget actions `scpPolicyId`, `scpTargetId`, `iamPolicyArn` and `ssmRegion`. See [ADR-0010](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0010-aws-property-constraints.md).

## Defaults

| Property                                  | Default     | Rationale                                                                     |
| ----------------------------------------- | ----------- | ----------------------------------------------------------------------------- |
| `budgetType`                              | `"COST"`    | Cost budgets are the most common; usage/RI/SP budgets are explicit overrides. |
| `timeUnit`                                | `"MONTHLY"` | Aligns with AWS billing cycles.                                               |
| `limitUnit`                               | `"USD"`     | Matches the AWS Billing console default.                                      |
| `recommendedThresholds.actualPercent`     | `80`        | Early-warning threshold before breach.                                        |
| `recommendedThresholds.forecastedPercent` | `100`       | Trending-over-budget alert for the period.                                    |
| `topicPolicy`                             | `true`      | Budgets cannot deliver to an SNS topic whose policy does not allow it.        |

Exported as `BUDGET_DEFAULTS`.

## Automatic SNS Topic Policies

When at least one notification subscriber is an SNS topic, the builder grants `SNS:Publish` to the `budgets.amazonaws.com` service principal. Without that grant, budget notifications to SNS silently fail to deliver — one of the most common footguns when wiring Budgets by hand.

The statement is added to the topic's own access policy with `topic.addToResourcePolicy(...)`, next to any statement already there, such as the `enforceSSL` statement [`@composurecdk/sns`](https://github.com/laazyj/composureCDK/blob/main/packages/sns/README.md) adds by default. An SNS topic has exactly one access policy and every `AWS::SNS::TopicPolicy` replaces it, so a second policy resource would race the first. [`topicPolicyConflictPolicy`](https://github.com/laazyj/composureCDK/blob/main/packages/sns/README.md#topic-policy-conflict-policy) catches that at synth.

An imported topic (`Topic.fromTopicArn`) is the exception: CDK cannot add to its policy, so the builder creates a standalone `TopicPolicy` granting only the Budgets statement. It replaces whatever policy the topic already has, and the builder emits a synth warning (`@composurecdk/budgets:imported-topic-policy`) saying so. `result.topicPolicies` holds these policies, keyed by the topic's fully-qualified node path (unique within the CDK app); it is empty when every SNS subscriber is a topic created in CDK.

To manage the topics' access policies yourself, turn this off with `.topicPolicy(false)`. The builder then adds no statement and creates no policy; Budgets cannot deliver to a topic whose policy does not allow `budgets.amazonaws.com` to publish.

## Recommended Alarms

AWS Budgets does not publish per-budget CloudWatch metrics, but the well-architected cost-monitoring pattern combines a budget with a CloudWatch alarm on `AWS/Billing EstimatedCharges`. The builder can create that alarm for you, but it is **off by default** — pass an `estimatedCharges` config to opt in.

| Alarm              | Metric                              | Default behaviour |
| ------------------ | ----------------------------------- | ----------------- |
| `estimatedCharges` | EstimatedCharges (Maximum, 6 hours) | off               |

`treatMissingData` defaults to `notBreaching`: missing datapoints from a quiet account are not treated as a breach.

```ts
const stack = new Stack(app, "BillingStack", { env: { region: "us-east-1" } });

createBudgetBuilder()
  .limit({ amount: 50 })
  .recommendedAlarms({
    estimatedCharges: { threshold: 50, currency: "USD" },
  })
  .build(stack, "AccountBudget");
```

The Budget itself is a global service and can be created from any region; only the alarm requires `us-east-1` (see below).

### Customising thresholds

```ts
createBudgetBuilder()
  .limit({ amount: 1000 })
  .recommendedAlarms({
    estimatedCharges: {
      threshold: 1000,
      currency: "USD",
      evaluationPeriods: 2,
      datapointsToAlarm: 2,
    },
  });
```

### Disabling alarms

Disable the recommended alarm with `recommendedAlarms({ estimatedCharges: false })`, or disable all recommended alarms with `recommendedAlarms(false)`. Custom alarms attached via `addAlarm` are unaffected by either form.

### Custom alarms

```ts
import { Metric } from "aws-cdk-lib/aws-cloudwatch";

createBudgetBuilder()
  .limit({ amount: 1000 })
  .addAlarm("ec2EstimatedCharges", (a) =>
    a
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
      .description("EC2 estimated charges exceeded $500."),
  );
```

### Reading alarms by key

`BudgetBuilderResult` and `BudgetAlarmBuilderResult` type `alarms` by key, so a misspelled key is a compile error rather than `undefined` at synth. The recommended alarm is `Alarm | undefined`, because it is off unless configured. To read a custom alarm, name its key with `WithCustomAlarms`, from `@composurecdk/cloudwatch`, and it is typed `Alarm`:

```ts
ref("accountAlarms", (r: BudgetAlarmBuilderResult) => r.alarms.estimatedCharges); // Alarm | undefined
ref(
  "account",
  (r: WithCustomAlarms<BudgetBuilderResult, "ec2EstimatedCharges">) => r.alarms.ec2EstimatedCharges,
); // Alarm
ref("accountAlarms", (r: BudgetAlarmBuilderResult) => r.alarms.estimatedCharge); // compile error
```

The custom keys you name are not checked against the builder's `addAlarm` calls. The result of each builder's own `build()` accepts any key, as `WithCustomAlarms<…, string>`. Both builders create the same recommended alarms, exported as `BudgetAlarmKey`.

### Applying alarm actions

No alarm actions are configured by default. Wire SNS or other actions via [`alarmActionsPolicy`](https://github.com/laazyj/composureCDK/blob/main/packages/cloudwatch/README.md#alarm-actions-policy) (or an `afterBuild` hook) — for cross-region deployments, the policy applied to the `us-east-1` monitoring stack covers both recommended and custom alarms.

### Cross-region: `AWS/Billing EstimatedCharges` lives in `us-east-1` only

The `AWS/Billing EstimatedCharges` metric is emitted in `us-east-1` only, regardless of where your budgets and resources live. CloudWatch alarms are regional, so an alarm in any other region will never receive data. The combined builder emits a synth-time warning (`@composurecdk/budgets:alarm-region`) when used outside `us-east-1`, but the better approach is to route the alarm into a `us-east-1` stack via `createBudgetAlarmBuilder` and `compose().withStacks()`:

```ts
import { compose, ref } from "@composurecdk/core";
import {
  createBudgetBuilder,
  createBudgetAlarmBuilder,
  type BudgetBuilderResult,
} from "@composurecdk/budgets";

compose(
  {
    account: createBudgetBuilder()
      .budgetName("Account")
      .limit({ amount: 1000 })
      .recommendedAlarms(false), // suppress alarms in the budget's own stack

    accountAlarms: createBudgetAlarmBuilder()
      .budget(ref<BudgetBuilderResult>("account"))
      .recommendedAlarms({ estimatedCharges: { threshold: 1000, currency: "USD" } }),
  },
  { account: [], accountAlarms: ["account"] },
)
  .withStacks({
    account: appStack, //         any region — AWS::Budgets::Budget is global
    accountAlarms: monitoringStack, // us-east-1 — where AWS/Billing metrics live
  })
  .build(app, "App");
```

If your custom `addAlarm` definitions reference the budget construct, set `crossRegionReferences: true` on both stacks so CDK can export the budget's properties from the app stack and import them in the alarm stack. The same pattern is documented for CloudFront and Route 53 alarms, and codified in [ADR-0004](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0004-split-alarm-builder-for-fixed-region-metrics.md).

## Build Result

```ts
interface BudgetBuilderResult {
  budget: CfnBudget;
  topicPolicies: Record<string, TopicPolicy>;
  alarms: AlarmsOf<BudgetAlarmKey>; // "estimatedCharges"; custom keys via WithCustomAlarms
  actions: Record<string, BudgetActionResult>; // { action: CfnBudgetsAction; role?: Role }, by key
}
```
