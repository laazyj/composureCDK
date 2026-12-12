# @composurecdk/stepfunctions

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

AWS Step Functions builders for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

This package provides a fluent builder for state machines with secure, AWS-recommended defaults. It wraps the CDK [StateMachine](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_stepfunctions.StateMachine.html) construct — refer to the CDK documentation for the full set of configurable properties. The states themselves (`Pass`, `Choice`, `Map`, and the service integrations in `aws-cdk-lib/aws-stepfunctions-tasks`) are CDK's own; the builder does not wrap them.

## State Machine Builder

```ts
import { Duration } from "aws-cdk-lib";
import { Pass, Succeed } from "aws-cdk-lib/aws-stepfunctions";
import { createStateMachineBuilder } from "@composurecdk/stepfunctions";

const workflow = createStateMachineBuilder()
  .timeout(Duration.minutes(5))
  .definition((scope) => new Pass(scope, "Prepare").next(new Succeed(scope, "Done")))
  .build(stack, "Workflow");
```

Every [StateMachineProps](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_stepfunctions.StateMachineProps.html) property except the deprecated `definition` is available as a fluent setter on the builder.

### Writing the workflow

States are CDK constructs, so they need a scope — and the resources a task calls are built by sibling components that do not exist until build time. `.definition(...)` therefore takes a callback the builder invokes during `build`, with a scope reserved for this state machine's states. State ids need only be unique within the workflow; they become the state names in the Amazon States Language.

To reach a sibling, wrap the callback in a `ref`:

```ts
import { LambdaInvoke } from "aws-cdk-lib/aws-stepfunctions-tasks";
import type { Construct } from "constructs";
import { compose, ref } from "@composurecdk/core";
import { createFunctionBuilder, type FunctionBuilderResult } from "@composurecdk/lambda";

compose(
  {
    validate: createFunctionBuilder()./* ... */,
    workflow: createStateMachineBuilder()
      .timeout(Duration.minutes(5))
      .definition(
        ref(
          "validate",
          (r: FunctionBuilderResult) => (scope: Construct) =>
            new LambdaInvoke(scope, "Validate", { lambdaFunction: r.function }),
        ),
      ),
  },
  { validate: [], workflow: ["validate"] },
);
```

Where tasks call more than one sibling, use [`combine`](https://github.com/laazyj/composureCDK/blob/main/packages/core/README.md):

```ts
.definition(
  combine(
    {
      validate: ref<FunctionBuilderResult>("validate").get("function"),
      orders: ref<TableV2BuilderResult>("orders").get("table"),
    },
    ({ validate, orders }) =>
      (scope: Construct) =>
        new LambdaInvoke(scope, "Validate", { lambdaFunction: validate }).next(
          new DynamoPutItem(scope, "Record", { table: orders, item: { /* ... */ } }),
        ),
  ),
)
```

Task states written in CDK add the IAM their service call needs to the execution role, scoped to the resource — `LambdaInvoke` grants `lambda:InvokeFunction` on that function, `DynamoPutItem` grants `dynamodb:PutItem` on that table.

A DynamoDB task's expression reaches DynamoDB only when the state runs, so a [reserved word](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ReservedWords.html) left unaliased (`SET status = :s`) passes synth and fails the execution. [`@composure-labs/dynamodb-guard`](https://github.com/composure-labs/dynamodb-guard), from [Composure Labs](https://github.com/laazyj/composureCDK/blob/main/README.md#composure-labs), checks every DynamoDB task at synth instead. It skips values known only at run time, and can't read a definition loaded with `DefinitionBody.fromFile`. The [fulfilment workflow example](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/fulfilment-workflow-app.ts) uses it.

### Amazon States Language documents

For a workflow kept as ASL, set `definitionBody` instead. `definitionSubstitutions` fills its `${...}` placeholders, and each value is independently `Resolvable`:

```ts
createStateMachineBuilder()
  .definitionBody(DefinitionBody.fromFile("workflows/orders.asl.json"))
  .definitionSubstitutions({
    ValidateArn: ref("validate", (r: FunctionBuilderResult) => r.function.functionArn),
    Stage: "prod",
  })
  .grant(functionGrants.invoke(ref("validate", (r: FunctionBuilderResult) => r.function)));
```

An ASL document carries no IAM — CDK cannot see which resources its tasks call — so grant each one with `.grant(...)`. `.definition()` and `definitionBody` are mutually exclusive.

## Secure Defaults

`createStateMachineBuilder` applies the following defaults. Each can be overridden via the builder's fluent API.

| Property                    | Default                                     | Rationale                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tracingEnabled`            | `true`                                      | X-Ray follows a request through every state and into the services its tasks call ([Serverless Lens](https://docs.aws.amazon.com/wellarchitected/latest/serverless-applications-lens/opex-distributed-tracing.html)).                                                                                                                                               |
| `stateMachineName`          | A generated unique name                     | Keeps a customer-managed key usable, and the resource stable if one is added later — see [Encryption at rest](#encryption-at-rest).                                                                                                                                                                                                                                |
| `logs.destination`          | A log group under `/aws/vendedlogs/states/` | CDK's default is no logging. Security Hub [StepFunctions.1](https://docs.aws.amazon.com/securityhub/latest/userguide/stepfunctions-controls.html#stepfunctions-1) requires it, and the [vended-logs prefix](https://docs.aws.amazon.com/step-functions/latest/dg/bp-cwl.html) keeps the account's CloudWatch Logs resource policy under its 5,120-character limit. |
| `logs.level`                | `ERROR` (Standard), `ALL` (Express)         | A Standard workflow keeps its full history in Step Functions, so its logs need only the failures. An [Express workflow has no history](https://docs.aws.amazon.com/step-functions/latest/dg/cw-logs.html) beyond what it logs.                                                                                                                                     |
| `logs.includeExecutionData` | `false`                                     | Each state's input and output is the workload's own data and may be sensitive ([Serverless Lens](https://docs.aws.amazon.com/wellarchitected/latest/serverless-applications-lens/data-protection.html)). Opt in where the logs are protected accordingly.                                                                                                          |

The log group is built with [`@composurecdk/logs`](https://github.com/laazyj/composureCDK/blob/main/packages/logs/README.md), so it inherits that package's defaults — two-year retention, retained when the stack is deleted — and is returned as `result.logGroup`. Supply your own with `.logs({ destination })`, or set `.logs({ level: LogLevel.OFF })`; neither creates one. A partial `.logs({...})` merges over the defaults for the state machine's type.

The defaults are exported as `STATE_MACHINE_DEFAULTS` and `STATE_MACHINE_LOG_DEFAULTS`.

### Timeouts

CDK sets no timeout, so a Standard execution waiting on a task that never answers stays open for up to a year. Well-Architected [REL05-BP05](https://docs.aws.amazon.com/wellarchitected/latest/framework/rel_mitigate_interaction_failure_client_timeouts.html) advises against relying on defaults here, so the builder **requires** one: building a Standard workflow written with `.definition()` (or any chain) and no `.timeout(...)` throws. The right bound is the workload's, so the builder does not pick one; to allow the maximum deliberately, set `Duration.days(365)`. An Express execution is capped at five minutes, so it needs none. An ASL document must carry its own top-level `TimeoutSeconds`: CDK applies `.timeout()` only to a chain ([aws-cdk#37150](https://github.com/aws/aws-cdk/issues/37150)), and the builder cannot inspect a document uploaded as an asset.

Set `TimeoutSeconds` (and `HeartbeatSeconds`, for callbacks) on individual task states too — the [Step Functions best practices](https://docs.aws.amazon.com/step-functions/latest/dg/sfn-best-practices.html) explain why.

### Encryption at rest

Step Functions encrypts the definition and execution history with an AWS-owned key. To use your own, pass a `CustomerManagedEncryptionConfiguration`, typically mapped from a [`@composurecdk/kms`](https://github.com/laazyj/composureCDK/blob/main/packages/kms/README.md) key:

```ts
compose(
  {
    workflowKey: createKeyBuilder().description("Encrypts the orders workflow at rest."),
    workflow: createStateMachineBuilder()
      .timeout(Duration.minutes(5))
      .definition(/* ... */)
      .encryptionConfiguration(
        ref<KeyBuilderResult>("workflowKey")
          .get("key")
          .map((key) => new CustomerManagedEncryptionConfiguration(key)),
      ),
  },
  { workflowKey: [], workflow: ["workflowKey"] },
);
```

CDK grants the execution role the key, conditioned on the state machine's ARN — which it builds from the state machine's _name_. An unnamed state machine leaves that condition matching nothing, and every execution is denied the key ([aws-cdk#38958](https://github.com/aws/aws-cdk/issues/38958)). The builder therefore always names the state machine when you don't (`<stack>-<path>-<hash>`, at most 80 characters) — always, not only once a key is set, because changing a state machine's name replaces it, losing its execution history and any running executions. Set your own with `.stateMachineName(...)`.

CDK does not grant **callers** the key. `DescribeExecution`, `GetExecutionHistory` and `StartSyncExecution` need `kms:Decrypt` on it, so a grantee using `stateMachineGrants.read` or `startSyncExecution` on an encrypted state machine also needs `keyGrants.decrypt` ([what each API needs](https://docs.aws.amazon.com/step-functions/latest/dg/encryption-at-rest.html)).

## Recommended Alarms

**AWS publishes no [recommended alarms](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html) for Step Functions.** The builder alarms on the metrics the [Serverless Lens](https://docs.aws.amazon.com/wellarchitected/latest/serverless-applications-lens/opex-metrics-and-alerts.html) names for aggregate-level alerting; the thresholds are this library's choice, shaped like Lambda's `errors` and `throttles` — the first occurrence in a minute. No alarm actions are configured; apply them from `result.alarms` or with `alarmActionsPolicy`.

| Alarm                | Metric (Sum, 1 min)  | Default threshold | Created when                                                                                                                                                                                  |
| -------------------- | -------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `executionsFailed`   | `ExecutionsFailed`   | > 0               | Always                                                                                                                                                                                        |
| `executionsTimedOut` | `ExecutionsTimedOut` | > 0               | Always                                                                                                                                                                                        |
| `executionThrottled` | `ExecutionThrottled` | > 0               | Standard only — [the quota-increase signal](https://docs.aws.amazon.com/wellarchitected/latest/serverless-applications-lens/aws-step-functions-2.html); Express transitions are not throttled |

Missing data is not breaching, so an idle state machine stays `OK`. Configuring a Standard-only alarm on an Express state machine warns (`INAPPLICABLE_ALARM_CONFIG_WARNING_ID`) instead of being silently ignored. The defaults are exported as `STATE_MACHINE_ALARM_DEFAULTS`.

`executionsFailed` fires on every failed execution. Model an expected outcome — a rejected order, a failed validation — as a `Catch` that ends in `Succeed`, and keep `Fail` for faults, so the alarm means something is broken.

`ExecutionsAborted` (an operator's `StopExecution`) and `ExecutionTime` (no universal baseline) are not alarmed by default; add them with `addAlarm`.

### Customizing and disabling

```ts
createStateMachineBuilder()
  .recommendedAlarms({
    executionsFailed: { threshold: 5, evaluationPeriods: 3, datapointsToAlarm: 2 },
    executionThrottled: false,
  })
  .addAlarm("aborted", (alarm) =>
    alarm.metric((sm) => sm.metricAborted({ period: Duration.minutes(1) })).threshold(0),
  );
```

`.recommendedAlarms(false)` (or `{ enabled: false }`) disables every recommended alarm; custom alarms added with `addAlarm` are still created.

### Reading alarms by key

`StateMachineBuilderResult`, `ActivityBuilderResult`, `AccountAlarmBuilderResult` and each alias's `StateMachineAliasResult` type `alarms` by key, so a misspelled key is a compile error rather than `undefined` at synth. A recommended alarm is `Alarm | undefined`, because it can be disabled, opt-in, or not apply (`executionThrottled` on an Express state machine). To read a custom alarm, name its key with `WithCustomAlarms`, from `@composurecdk/cloudwatch`, and it is typed `Alarm`:

```ts
ref("workflow", (r: StateMachineBuilderResult) => r.alarms.executionsFailed); // Alarm | undefined
ref("workflow", (r: WithCustomAlarms<StateMachineBuilderResult, "aborted">) => r.alarms.aborted); // Alarm
ref("workflow", (r: StateMachineBuilderResult) => r.alarms.executionFailed); // compile error
```

The custom keys you name are not checked against the builder's `addAlarm` calls. The result of a builder's own `build()` accepts any key, as `WithCustomAlarms<…, string>`. An alias's rollback alarms take no custom keys. The recommended keys are exported as `StateMachineAlarmKey`, `ActivityAlarmKey`, `AccountAlarmKey` and `StateMachineAliasAlarmKey`.

### Account-level alarms

Some [Step Functions quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html) apply to the account in each Region. When one is reached, every workflow in it is affected. Their metrics have no dimensions, so no state machine builder can own them. `createAccountAlarmBuilder` creates their alarms. **Build one per account and Region**: a second one creates duplicate alarms.

```ts
import { createAccountAlarmBuilder } from "@composurecdk/stepfunctions";

compose(
  {
    stepFunctionsAccount: createAccountAlarmBuilder().recommendedAlarms({
      openExecutions: { thresholdPercent: 0.2 },
      startExecutionThrottled: {}, // opt-in
    }),
  },
  { stepFunctionsAccount: [] },
);
// result: { alarms: AlarmsOf<AccountAlarmKey> }
```

| Alarm                      | Metric (1 min)                                           | Default threshold          | Created by default |
| -------------------------- | -------------------------------------------------------- | -------------------------- | ------------------ |
| `openExecutions`           | `OpenExecutionCount / OpenExecutionLimit` (Maximum)      | > 0.1 (`thresholdPercent`) | Yes                |
| `openMapRuns`              | `ApproximateOpenMapRunCount` (Maximum)                   | > 900                      | Yes                |
| `mapRunBacklog`            | `ApproximateMapRunBacklogSize` (Maximum)                 | none: supply one           | No                 |
| `startExecutionThrottled`  | `ThrottledEvents`, `APIName=StartExecution` (Sum)        | > 0                        | No                 |
| `stateTransitionThrottled` | `ThrottledEvents`, `ServiceMetric=StateTransition` (Sum) | > 0                        | No                 |

- **The thresholds of the two default alarms are [AWS's](https://docs.aws.amazon.com/step-functions/latest/dg/procedure-cw-metrics.html).** These are the only Step Functions metrics with AWS-recommended thresholds. The other three have none, so they are opt-in.
- **`openExecutions` follows a raised quota without changes.** AWS recommends alarming at 100K open executions against the 1M default quota. The alarm divides the count by `OpenExecutionLimit`, which Step Functions publishes beside it, so the same 10% still applies when the quota is raised. Only Standard executions count toward the quota. Below about 10,000 open executions the count can read zero.
- **`openMapRuns` uses a fixed threshold** because its quota of 1,000 is hard.
- **`stateTransitionThrottled` is the account-wide view** of each Standard state machine's `executionThrottled` alarm.
- **Missing data is not breaching.** Step Functions delivers these metrics on a best-effort basis, so a gap is not a fault.

No alarm actions are configured. The defaults are exported as `ACCOUNT_ALARM_DEFAULTS`. Alarms are tuned and disabled as above, and `addAlarm` receives the account's dimensionless `AWS/States` metrics: `(a) => a.metric((m) => m.metric("ExecutionsFailed", { statistic: "Sum" })).threshold(10)`.

## Execution role

CDK creates the execution role unless one is supplied with `.role(...)`, which accepts a `Resolvable`. Either way it is returned as `result.role`. The log-delivery and X-Ray actions CDK adds are on `*`, because those APIs [do not support resource-level permissions](https://docs.aws.amazon.com/step-functions/latest/dg/cw-logs.html), so a hand-built role would gain nothing over CDK's.

The state machine is a **grantee**: `.grant(...)` adds a sibling's capability to its role, for a resource its tasks call that CDK cannot see — one named in an ASL document, or reached through a generic `CallAwsService` task. See [ADR-0013](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0013-consumer-side-grants.md).

## Grants

The state machine is also a **resource**. `stateMachineGrants` lets another component drive it:

```ts
import { stateMachineGrants, type StateMachineBuilderResult } from "@composurecdk/stepfunctions";

createFunctionBuilder().grant(
  stateMachineGrants.startExecution(ref<StateMachineBuilderResult>("workflow").get("stateMachine")),
);
```

| Capability           | Actions                                                                          |
| -------------------- | -------------------------------------------------------------------------------- |
| `startExecution`     | `states:StartExecution`                                                          |
| `startSyncExecution` | `states:StartSyncExecution` (Express only)                                       |
| `listExecutions`     | `states:ListExecutions` — statuses and times, not input, output or history       |
| `read`               | `states:DescribeExecution`, `GetExecutionHistory`, `ListExecutions`, and related |
| `taskResponse`       | `states:SendTaskSuccess`, `SendTaskFailure`, `SendTaskHeartbeat`                 |
| `redriveExecution`   | `states:RedriveExecution` (Standard only)                                        |

## Activity Builder

An [activity](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-activities.html) is a task a state machine hands to workers that poll for it — work running on a server, a container or a person's desk rather than behind a service integration. For new work, a [`.waitForTaskToken`](https://docs.aws.amazon.com/step-functions/latest/dg/connect-to-resource.html#connect-wait-token) callback usually serves the same purpose without a resource to manage; activities suit long-lived workers that pull.

```ts
import { StepFunctionsInvokeActivity } from "aws-cdk-lib/aws-stepfunctions-tasks";
import {
  activityGrants,
  createActivityBuilder,
  type ActivityBuilderResult,
} from "@composurecdk/stepfunctions";

compose(
  {
    review: createActivityBuilder().activityName("manual-review"),
    reviewer: createFunctionBuilder()./* ... */.grant(
      activityGrants.worker(ref<ActivityBuilderResult>("review").get("activity")),
    ),
    workflow: createStateMachineBuilder()
      .timeout(Duration.hours(1))
      .definition(
      ref(
        "review",
        (r: ActivityBuilderResult) => (scope: Construct) =>
          new StepFunctionsInvokeActivity(scope, "Review", {
            activity: r.activity,
            heartbeatTimeout: Timeout.duration(Duration.minutes(5)),
          }),
      ),
    ),
  },
  { review: [], reviewer: ["review"], workflow: ["review"] },
);
```

The builder is tagged, which Security Hub [StepFunctions.2](https://docs.aws.amazon.com/securityhub/latest/userguide/stepfunctions-controls.html#stepfunctions-2) requires of activities. `encryptionConfiguration` accepts a `Resolvable` customer-managed key; an activity's encryption cannot change after creation, so changing it replaces the activity. With a customer-managed key, a worker also needs `keyGrants.decrypt` to read its tasks.

`activityGrants.worker` grants `states:GetActivityTask`, `SendTaskSuccess`, `SendTaskFailure` and `SendTaskHeartbeat`. Set a `heartbeatTimeout` on the task that invokes the activity, so a worker that dies mid-task is noticed.

### Activity alarms

| Alarm                         | Metric (Sum, 1 min)           | Default threshold |
| ----------------------------- | ----------------------------- | ----------------- |
| `activitiesFailed`            | `ActivitiesFailed`            | > 0               |
| `activitiesTimedOut`          | `ActivitiesTimedOut`          | > 0               |
| `activitiesHeartbeatTimedOut` | `ActivitiesHeartbeatTimedOut` | > 0               |

`ActivitiesTimedOut` is the metric the Serverless Lens names; the other two complete the ways a worker's task ends badly. As with the state machine alarms, the thresholds are this library's choice. They are tuned, disabled and extended exactly as above, and exported as `ACTIVITY_ALARM_DEFAULTS`.

## Versions and Aliases

A **version** is an immutable, numbered snapshot of the state machine; an **alias** routes executions to a version. With both, each deployment that changes the workflow publishes a new version and moves the alias to it. By default the alias moves all at once, as a plain CloudFormation alias does; opt in to a gradual shift that rolls back on its own alarms when the workflow warrants it.

```ts
createStateMachineBuilder()
  .timeout(Duration.minutes(5))
  .definition(/* ... */)
  .publishVersion()
  .addAlias("live"); // all at once

createStateMachineBuilder()
  .timeout(Duration.minutes(5))
  .definition(/* ... */)
  .publishVersion()
  .addAlias("live", { deployment: canaryDeployment() }); // 10% for 5 minutes, then the rest
```

- **`.publishVersion()`** publishes a version whenever a deployment changes the state machine's revision, and nothing otherwise. A replaced version is kept, so an alias can roll back to it, and a small custom resource then deletes all but the newest `retain` (default `DEFAULT_RETAINED_VERSIONS`, 5) — plus any version an alias still routes to. Step Functions allows 1,000 versions per state machine and deletes none itself, and CloudFormation can only keep the latest or keep them all, so retaining N takes the custom resource. One provider per stack (two Lambdas, their roles and a log group) serves every versioned state machine in it, so each adds only its custom resource and a `composurecdk:version-pruner` tag, which limits the provider to its own stack's state machines. The result returns them as `versionPruner` and the shared `versionPrunerLogGroup`, beside `version`. A rolled-back deployment keeps the version it published, unrouted, and it counts toward `retain` until newer versions push it out.
- **`.addAlias(name, options)`** requires `.publishVersion()`. `deployment` defaults to `{ type: "ALL_AT_ONCE" }`. `canaryDeployment({ percentage, interval })` (default `DEFAULT_CANARY_DEPLOYMENT`: 10%, 5 minutes) shifts `percentage`, waits `interval`, then shifts the rest; `linearDeployment({ percentage, interval })` (default `DEFAULT_LINEAR_DEPLOYMENT`: 20%, 5 minutes) shifts `percentage` every `interval`. Both build the plain `{ type, percentage, interval }` object, which `deployment` also takes.
- **Rollback alarms** come with a gradual deployment: `executionsFailed` and `executionsTimedOut`, scoped to executions started through the alias (`{StateMachineArn, Alias}`), first occurrence in a minute. CloudFormation [rolls the alias back](https://docs.aws.amazon.com/step-functions/latest/dg/version-rolling-deployment.html) if one enters `ALARM` during the shift. Tune them with `rollbackAlarms`, or set it to `false`; they are returned on `result.aliases[name].alarms`, alongside the `alias`. During a canary they see both versions' executions, so a fault in the old version can roll back the new one. Executions through an alias also count toward the state machine's own metrics, so its [recommended alarms](#recommended-alarms) cover them with or without an alias's rollback alarms.
- **Only a shift that waits can roll back.** The alarms fire one to two minutes after executions start failing: in sandbox tests a 5-minute canary rolled back, while a 1-minute canary and `ALL_AT_ONCE` completed first. So an `ALL_AT_ONCE` alias has no rollback alarms unless `rollbackAlarms` is set, and the builder warns (`INEFFECTIVE_ROLLBACK_ALARMS_WARNING_ID`) when it is, or when a gradual shift's `interval` is under 5 minutes.
- **A gradual deployment started while a rollback alarm is in `ALARM`** — for a minute or two after a failed rollout — aborts before shifting any traffic, so let them clear before redeploying. An `ALL_AT_ONCE` deployment does not check them, so a fix rolled out all at once goes through. CloudFormation reports both cases the same way — "Aborting deployment. The following CloudWatch alarms are in an 'ALARM' state" — so that message alone does not say whether the new version was at fault.

### Starting executions through an alias

Start executions against `result.aliases[name].alias.attrArn`, but **grant on the state machine itself**: Step Functions [authorizes a qualified ARN against the unqualified state machine's](https://docs.aws.amazon.com/step-functions/latest/dg/auth-version-alias.html).

```ts
const { stateMachine, aliases } = result;
createFunctionBuilder().grant(stateMachineGrants.startExecution(stateMachine)); // then call StartExecution on aliases.live.alias.attrArn
```

The builder does not hand back the alias as an `IStateMachine`: given one through `StateMachine.fromStateMachineArn(aliasArn)`, CDK's EventBridge `SfnStateMachine` target and API Gateway's `StepFunctionsIntegration` grant on the alias ARN instead, and the latter also loses its Express-only check. For EventBridge, target the alias ARN with a role granted on the state machine — an L1 `CfnRule` target with your own role does this.

## Starting executions from other services

The CDK integrations accept the built state machine through a `ref`, with no change to this package:

- **EventBridge** — `sfnStateMachineTarget(ref(...))` from [`@composurecdk/events`](https://github.com/laazyj/composureCDK/blob/main/packages/events/README.md).
- **API Gateway** — `StepFunctionsIntegration.startExecution(...)` inside `addMethod(...)` on [`@composurecdk/apigateway`](https://github.com/laazyj/composureCDK/blob/main/packages/apigateway/README.md). CDK requires an **Express** state machine here, because the integration calls `StartSyncExecution`.
