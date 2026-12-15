# @composurecdk/lambda

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

Lambda builders for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

This package provides fluent builders for AWS Lambda functions with secure, AWS-recommended defaults. `createFunctionBuilder` wraps the CDK [Function](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_lambda.Function.html) construct, and [`createNodejsFunctionBuilder`](#nodejs-function-builder-typescript-handlers) wraps [NodejsFunction](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_lambda_nodejs.NodejsFunction.html), which bundles a TypeScript or JavaScript handler at synth time. Refer to the CDK documentation for the full set of configurable properties.

## Function Builder

```ts
import { createFunctionBuilder } from "@composurecdk/lambda";

const handler = createFunctionBuilder()
  .runtime(Runtime.NODEJS_22_X)
  .handler("index.handler")
  .code(Code.fromAsset("lambda"))
  .build(stack, "MyFunction");
```

Every [FunctionProps](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_lambda.FunctionProps.html) property is available as a fluent setter on the builder.

## Secure Defaults

`createFunctionBuilder` applies the following defaults. Each can be overridden via the builder's fluent API.

| Property        | Default  | Rationale                                                                            |
| --------------- | -------- | ------------------------------------------------------------------------------------ |
| `tracing`       | `ACTIVE` | Enables X-Ray distributed tracing for observability.                                 |
| `loggingFormat` | `JSON`   | Structured logs for CloudWatch Logs Insights auto-discovery and consistent querying. |

These defaults are guided by the [AWS Well-Architected Serverless Applications Lens](https://docs.aws.amazon.com/wellarchitected/latest/serverless-applications-lens/opex-distributed-tracing.html).

The defaults are exported as `FUNCTION_DEFAULTS` for visibility and testing:

```ts
import { FUNCTION_DEFAULTS } from "@composurecdk/lambda";
```

### Overriding defaults

```ts
import { LoggingFormat, Tracing } from "aws-cdk-lib/aws-lambda";

const handler = createFunctionBuilder()
  .runtime(Runtime.NODEJS_22_X)
  .handler("index.handler")
  .code(Code.fromAsset("lambda"))
  .tracing(Tracing.PASS_THROUGH)
  .loggingFormat(LoggingFormat.TEXT)
  .build(stack, "MyFunction");
```

## Node.js Function Builder: TypeScript handlers

`createNodejsFunctionBuilder` builds CDK's [NodejsFunction](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_lambda_nodejs-readme.html). You point it at a TypeScript or JavaScript entry file, and esbuild bundles it when the app is synthesised. The handler is a real module: typed, linted, unit-tested, and able to import npm packages. There is no separate build step to run before `cdk synth`, and no stale `dist/` that can ship by mistake.

```ts
import { fileURLToPath } from "node:url";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import { createNodejsFunctionBuilder } from "@composurecdk/lambda";

const handler = createNodejsFunctionBuilder()
  .entry(fileURLToPath(new URL("./handlers/orders.ts", import.meta.url)))
  .runtime(Runtime.NODEJS_22_X)
  .timeout(Duration.seconds(30))
  .build(stack, "Orders");
```

Every [NodejsFunctionProps](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_lambda_nodejs.NodejsFunctionProps.html) property except `code` is available as a fluent setter, including `bundling` for esbuild's options. Everything else in this README applies unchanged: environment variables, the execution role, alarms, event sources, grants and `.invokeOnDeploy()`. `result.function` is a `NodejsFunction`, which is a `Function`, so it goes anywhere an `IFunction` does.

### `entry` and `runtime` are required

`build()` throws if either is missing, even though CDK's types make both optional:

- **`entry`.** Left out, `NodejsFunction` derives the entry from the file that constructs it, which here is this library, not your code. A relative `entry` is resolved against the process's **working directory**, not the file that names it. Build an absolute path from the calling module's location, as above, or `path.join(__dirname, …)` in CommonJS.
- **`runtime`.** `NodejsFunction`'s default depends on the `@aws-cdk/aws-lambda-nodejs:useLatestRuntimeVersion` feature flag, and without it is the deprecated Node.js 16 runtime. A default pinned in this library would age into deprecation as well. The Node.js version also changes how a handler behaves (Node.js 24 drops callback-style handlers), so the choice is yours.

`code` is not offered: setting it makes `NodejsFunction` skip bundling, which leaves a plain `Function`. Use `createFunctionBuilder` for code built elsewhere.

### Defaults

`createNodejsFunctionBuilder` applies `FUNCTION_DEFAULTS`, plus one bundling default:

| Property                | Default | Rationale                                                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bundling.bundleAwsSDK` | `true`  | The runtime's copy of the AWS SDK is updated on AWS's schedule, so relying on it can change a function's behaviour without a deployment. [Lambda's best practices](https://docs.aws.amazon.com/lambda/latest/dg/best-practices.html) recommend packaging your own dependencies. esbuild tree-shakes the SDK down to the clients you import. |

`bundling` is merged per key, so `.bundling({ minify: true })` keeps the SDK bundled. The defaults are exported as `NODEJS_FUNCTION_DEFAULTS`.

### What it needs

- **esbuild, installed where the app is synthesised.** Add it as a dev dependency (`npm install --save-dev esbuild`). Without it, CDK falls back to bundling in Docker, which is slow and fails where Docker is unavailable.
- **Bundling runs on every synthesis**, unit tests included.
- **A separate type check.** esbuild strips TypeScript types without checking them, so run `tsc --noEmit` over your handlers.
- **A patched `aws-cdk-lib`.** Versions before 2.245.0 (2.246.0 on Windows) have a command-injection flaw in `NodejsFunction`'s local bundling ([CVE-2026-11417](https://aws.amazon.com/security/security-bulletins/2026-041-aws/)). This package's floor does not exclude them, because the floor records what the builders need to work (ADR-0008), so upgrade.

### Recipes

ES module output. esbuild's ESM output has no `require`, which CommonJS dependencies still call, so a banner provides one:

```ts
import { OutputFormat } from "aws-cdk-lib/aws-lambda-nodejs";

createNodejsFunctionBuilder().entry(entry).runtime(Runtime.NODEJS_22_X).bundling({
  format: OutputFormat.ESM,
  banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
});
```

Readable stack traces from minified code. The source map does nothing unless Node.js is told to use it. It also makes the bundle larger, and Lambda bills the init phase, so turn it on deliberately:

```ts
createNodejsFunctionBuilder()
  .entry(entry)
  .runtime(Runtime.NODEJS_22_X)
  .bundling({ minify: true, sourceMap: true })
  .environment({ NODE_OPTIONS: "--enable-source-maps" });
```

## Environment variables

Each **value** in `.environment(...)` is independently `Resolvable`, so a variable can carry a sibling's output while the rest stay literal:

```ts
import { compose, ref } from "@composurecdk/core";
import { createRestApiBuilder, type RestApiBuilderResult } from "@composurecdk/apigateway";

compose(
  {
    api: createRestApiBuilder().restApiName("Orders"),
    worker: createFunctionBuilder()
      .runtime(Runtime.NODEJS_22_X)
      .handler("index.handler")
      .code(Code.fromAsset("lambda"))
      .environment({
        API_URL: ref("api", (r: RestApiBuilderResult) => r.api.url),
        LOG_LEVEL: "info",
      }),
  },
  { api: [], worker: ["api"] },
);
```

Per value rather than over the whole record, because mixing the two is the common case: wrapping the record would push every literal through the same `ref`, and through [`combine`](https://github.com/laazyj/composureCDK/blob/main/packages/core/README.md) as soon as two siblings are involved.

## Environment variable encryption

Lambda encrypts environment variables at rest with an AWS-managed key. `.environmentEncryption(...)` opts into a customer-managed one, and accepts a concrete key or a `Resolvable`, so a key built by [`@composurecdk/kms`](https://github.com/laazyj/composureCDK/blob/main/packages/kms/README.md) can be a component of the same system rather than a construct created before `compose`:

```ts
import { compose, ref } from "@composurecdk/core";
import { createKeyBuilder, type KeyBuilderResult } from "@composurecdk/kms";

compose(
  {
    envKey: createKeyBuilder().description("Encrypts the checkout handler's environment."),
    checkout: createFunctionBuilder()
      .runtime(Runtime.NODEJS_22_X)
      .handler("index.handler")
      .code(Code.fromAsset("lambda"))
      .environmentEncryption(ref<KeyBuilderResult>("envKey").get("key")),
  },
  { envKey: [], checkout: ["envKey"] },
);
```

## Execution role

By default, `createFunctionBuilder` creates an explicit IAM execution role with an inline `LogsWriter` policy scoped to the function's auto-created log group:

- `logs:CreateLogStream` and `logs:PutLogEvents` on the function's specific log group ARN.
- No `logs:CreateLogGroup` (the builder pre-creates the group).
- No `AWSLambdaBasicExecutionRole` managed policy — that policy grants the same actions on `*`, allowing a compromised function to write to any log group in the account.

Supplying your own `logGroup` keeps that scoping: the ARN is read from wherever the `aws-cdk-lib` you have installed keeps it, so a log group in either the L2 or the reference form works. One that exposes no ARN at all fails the build by name rather than emitting an unscoped or malformed policy — reach for `.role()` or `.useCdkAutoRole()` if you need the builder to stay out of the role entirely.

The role is exposed on the build result:

```ts
const result = createFunctionBuilder()
  .runtime(Runtime.NODEJS_22_X)
  .handler("index.handler")
  .code(Code.fromAsset("lambda"))
  .build(stack, "MyFunction");

result.role; // IRole — the execution role attached to the function
```

CDK continues to layer X-Ray, VPC, KMS-env, DLQ, and EFS permissions onto the role automatically based on the function's other props.

### Extending the default role: `.configureRole(fn)`

For least-privilege grants alongside the defaults:

```ts
import { createStatementBuilder } from "@composurecdk/iam";

const handler = createFunctionBuilder()
  .runtime(Runtime.NODEJS_22_X)
  .handler("index.handler")
  .code(Code.fromAsset("lambda"))
  .configureRole((role) =>
    role.addInlinePolicyStatements("OrdersRead", [
      createStatementBuilder()
        .allow()
        .actions(["dynamodb:GetItem", "dynamodb:Query"])
        .resources([table.tableArn]),
    ]),
  );
```

The callback receives the internal [`IRoleBuilder`](https://github.com/laazyj/composureCDK/blob/main/packages/iam/README.md). Calling `configureRole` more than once replaces the previous callback. The reserved `LogsWriter` name throws at build time if added a second time.

### Supplying a role: `.role(role)`

For a fully external role. The builder skips creating its own role and **does not** auto-attach the `LogsWriter` policy — the caller takes responsibility for permissions. Accepts a concrete `IRole` or a `ref(...)` for cross-component wiring under `compose`:

```ts
import { compose, ref } from "@composurecdk/core";
import { createServiceRoleBuilder, type RoleBuilderResult } from "@composurecdk/iam";

compose(
  {
    sharedRole: createServiceRoleBuilder("lambda.amazonaws.com"),
    handler: createFunctionBuilder()
      .runtime(Runtime.NODEJS_22_X)
      .handler("index.handler")
      .code(Code.fromAsset("lambda"))
      .role(ref("sharedRole", (r: RoleBuilderResult) => r.role)),
  },
  { sharedRole: [], handler: ["sharedRole"] },
).build(stack, "MySystem");
```

### Escape hatch: `.useCdkAutoRole()`

Opt back into CDK's auto-created role attached to `AWSLambdaBasicExecutionRole`. Not the recommended path — it re-introduces the wildcard log surface — but available for matching an existing stack's logical IDs during a phased migration.

`.role()`, `.configureRole()`, and `.useCdkAutoRole()` are mutually exclusive; combining any two throws at build time.

## Recommended Alarms

The builder creates [AWS-recommended CloudWatch alarms](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html#Lambda) by default. No alarm actions are configured — access alarms from the build result to add SNS topics or other actions.

| Alarm                    | Metric                            | Default threshold           | Created when                                      |
| ------------------------ | --------------------------------- | --------------------------- | ------------------------------------------------- |
| `errors`                 | Errors (Sum, 1 min)               | > 0                         | Always                                            |
| `throttles`              | Throttles (Sum, 1 min)            | > 0                         | Always                                            |
| `duration`               | Duration (p99, 1 min)             | > 90% of configured timeout | `timeout` is set                                  |
| `concurrentExecutions`   | ConcurrentExecutions (Max, 1 min) | >= 80% of reserved limit    | `reservedConcurrentExecutions` is set             |
| `<key>FailedInvocations` | FailedInvokeEventCount (Sum)      | > 0                         | An SQS, DynamoDB or Kinesis source is attached    |
| `<key>DroppedEvents`     | DroppedEventCount (Sum)           | > 0                         | An SQS, DynamoDB or Kinesis source is attached    |
| `iteratorAge`            | IteratorAge (Max, 1 min)          | > 60000 ms for 3 min¹       | A stream source (DynamoDB or Kinesis) is attached |

¹ AWS recommends alarming on `IteratorAge` for stream consumers but prescribes no fixed threshold — it is workload dependent. The 60s/3-minute default is deliberately conservative; tune it per workload via `eventSourceIteratorAge`.

The per-mapping event-source alarms are contextual: one pair is created per event source attached via `addEventSource` (see [Event sources](#event-sources)) whose kind emits per-mapping ESM metrics. Each alarm's key is the event source's key suffixed with `FailedInvocations` / `DroppedEvents` — e.g. an event source added as `"orders"` produces `ordersFailedInvocations` and `ordersDroppedEvents`. The `eventSourceFailedInvocations` / `eventSourceDroppedEvents` fields on `recommendedAlarms` tune every such alarm.

`iteratorAge` is different: `IteratorAge` is a function-level metric, so a single alarm (keyed `iteratorAge`) is created whenever at least one stream source (DynamoDB streams or Kinesis, shared-throughput or enhanced fan-out) is attached, regardless of how many. It warns when the consumer falls behind its stream. Tune or disable it via the `eventSourceIteratorAge` field on `recommendedAlarms`.

The defaults are exported as `FUNCTION_ALARM_DEFAULTS` for visibility and testing:

```ts
import { FUNCTION_ALARM_DEFAULTS } from "@composurecdk/lambda";
```

The `duration` and `concurrentExecutions` alarms use percentage-based thresholds that automatically adjust when the base value changes. For example, if you change the function timeout from 30s to 60s, the duration alarm threshold adjusts from 27s to 54s without any configuration change.

### Customizing thresholds

Override individual alarm properties via `recommendedAlarms`. Unspecified fields keep their defaults.

Absolute-threshold alarms (`errors`, `throttles`) accept a `threshold` value:

```ts
const handler = createFunctionBuilder()
  .runtime(Runtime.NODEJS_22_X)
  .handler("index.handler")
  .code(Code.fromAsset("lambda"))
  .recommendedAlarms({
    errors: { threshold: 5, evaluationPeriods: 3, datapointsToAlarm: 2 },
  });
```

Percentage-based alarms (`duration`, `concurrentExecutions`) accept a `thresholdPercent` between 0 and 1:

```ts
builder.timeout(Duration.seconds(30)).recommendedAlarms({
  duration: { thresholdPercent: 0.75 }, // 75% of timeout = 22.5s
});
```

For a fixed absolute threshold, disable the recommended alarm and add a custom one via `addAlarm`.

### Disabling alarms

Disable all recommended alarms:

```ts
builder.recommendedAlarms(false);
// or
builder.recommendedAlarms({ enabled: false });
```

Disable individual alarms:

```ts
builder.recommendedAlarms({ errors: false, throttles: false });
```

### Custom alarms

Add custom alarms alongside the recommended ones via `addAlarm`. The callback receives an `AlarmDefinitionBuilder` typed to the Lambda function, so the metric factory has access to the function's built-in metric helpers.

```ts
const handler = createFunctionBuilder()
  .runtime(Runtime.NODEJS_22_X)
  .handler("index.handler")
  .code(Code.fromAsset("lambda"))
  .timeout(Duration.seconds(30))
  .addAlarm("highInvocations", (alarm) =>
    alarm
      .metric((fn) => fn.metricInvocations({ period: Duration.minutes(1) }))
      .threshold(1000)
      .greaterThanOrEqual()
      .description("Invocation count is unusually high"),
  );
```

Custom alarm keys must not conflict with recommended alarm keys. To replace a recommended alarm, disable it first and add a custom one with the same key.

### Reading alarms by key

`FunctionBuilderResult` types `alarms` by key, so a misspelled key is a compile error rather than `undefined` at synth. A recommended alarm is `Alarm | undefined`, because it can be disabled or depend on configuration the function lacks (`duration` needs a `timeout`). The event-source keys are typed by suffix, so any `<key>DroppedEvents` is accepted and `<key>DroppedEvent` is not. To read a custom alarm, name its key with `WithCustomAlarms`, from `@composurecdk/cloudwatch`, and it is typed `Alarm`:

```ts
ref("handler", (r: FunctionBuilderResult) => r.alarms.errors); // Alarm | undefined
ref(
  "handler",
  (r: WithCustomAlarms<FunctionBuilderResult, "highInvocations">) => r.alarms.highInvocations,
); // Alarm
ref("handler", (r: FunctionBuilderResult) => r.alarms.error); // compile error
```

The custom keys you name are not checked against the builder's `addAlarm` calls. The result of the builder's own `build()` accepts any key, as `WithCustomAlarms<FunctionBuilderResult, string>`. The recommended keys are exported as `FunctionAlarmKey`.

### Applying alarm actions

Alarms are returned in the build result's `alarms`, keyed by alarm:

```ts
const result = handler.build(stack, "MyFunction");

const alertTopic = new Topic(stack, "AlertTopic");
for (const alarm of Object.values(result.alarms)) {
  alarm.addAlarmAction(new SnsAction(alertTopic));
}
```

## Event sources

`addEventSource(key, source)` wires a queue or stream to the function. A Lambda
function can have many event sources of mixed types, so the hook is repeatable
and keyed — the resolved sources are exposed on `result.eventSources`.

Pass a `ComposureEventSource` from a factory (`sqsEventSource`,
`dynamoEventSource`), which carries its own `Resolvable` so the source queue or
table can be a `ref()` to a sibling component, or a bare CDK `IEventSource` as
an escape hatch.

```ts
import { compose, ref } from "@composurecdk/core";
import { createFunctionBuilder, sqsEventSource } from "@composurecdk/lambda";
import { createQueueBuilder } from "@composurecdk/sqs";

const system = compose(
  {
    orders: createQueueBuilder().queueName("orders"),
    processor: createFunctionBuilder()
      .runtime(Runtime.NODEJS_22_X)
      .handler("index.handler")
      .code(Code.fromAsset("lambda"))
      .addEventSource("orders", sqsEventSource(ref("orders", (r) => r.queue))),
  },
  { orders: [], processor: ["orders"] },
);
```

The source is attached _after_ the function and its least-privilege execution
role exist, so the `source.bind(fn)` that `addEventSource` performs grants the
consume permission (SQS `ReceiveMessage`, DynamoDB `grantStreamRead`, or Kinesis `grantRead`) onto
the builder's role rather than CDK's auto-role.

`dynamoEventSource(table, props?)` mirrors the SQS factory for DynamoDB streams.
The table must have a stream enabled (via the [DynamoDB builder](https://github.com/laazyj/composureCDK/tree/main/packages/dynamodb)'s
`.dynamoStream(...)` / `.stream(...)`, or `TableProps.stream`); otherwise CDK
throws `DynamoDB Streams must be enabled` at build time. `startingPosition`
defaults to `LATEST` and is overridable via `props`:

```ts
import { StartingPosition } from "aws-cdk-lib/aws-lambda";
import { StreamViewType } from "aws-cdk-lib/aws-dynamodb";
import { compose, ref } from "@composurecdk/core";
import { createFunctionBuilder, dynamoEventSource } from "@composurecdk/lambda";
import { createTableV2Builder } from "@composurecdk/dynamodb";

compose(
  {
    orders: createTableV2Builder()
      .partitionKey({ name: "pk", type: AttributeType.STRING })
      .dynamoStream(StreamViewType.NEW_AND_OLD_IMAGES),
    processor: createFunctionBuilder()
      .runtime(Runtime.NODEJS_22_X)
      .handler("index.handler")
      .code(Code.fromAsset("lambda"))
      .addEventSource(
        "orders",
        dynamoEventSource(
          ref("orders", (r) => r.table),
          {
            startingPosition: StartingPosition.TRIM_HORIZON,
          },
        ),
      ),
  },
  { orders: [], processor: ["orders"] },
);
```

### Secure defaults

`sqsEventSource` applies AWS-recommended defaults, each overridable via the
second `props` argument and exported as `DEFAULT_SQS_EVENT_SOURCE_PROPS`:

| Property                  | Default                     | Rationale                                                                                          |
| ------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------- |
| `reportBatchItemFailures` | `true`                      | A single poison message fails only its own record, not the whole batch. CDK defaults this `false`. |
| `metricsConfig`           | `{ metrics: [EventCount] }` | Enables the per-mapping ESM metrics that back the event-source contextual alarms.                  |

`dynamoEventSource` applies the same defaults plus `startingPosition` and
`bisectBatchOnError`, exported as `DEFAULT_DYNAMO_EVENT_SOURCE_PROPS` (the shared
`DEFAULT_STREAM_EVENT_SOURCE_PROPS`, which the [Kinesis helpers](#kinesis-data-streams) share):

| Property                  | Default                     | Rationale                                                                                                            |
| ------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `startingPosition`        | `LATEST`                    | A newly-attached consumer reads from the stream tip, not the source's existing change history.                       |
| `reportBatchItemFailures` | `true`                      | A single poison record fails only its own record, not the whole batch. CDK defaults this `false`.                    |
| `bisectBatchOnError`      | `true`                      | Split and retry a failing batch, isolating a poison record instead of blocking the shard. CDK defaults this `false`. |
| `metricsConfig`           | `{ metrics: [EventCount] }` | Enables the per-mapping ESM metrics that back the event-source contextual alarms.                                    |

`startingPosition` is optional on `dynamoEventSource` (the default supplies it) —
unlike CDK's `DynamoEventSourceProps`, which requires it.

### Failure handling (dead-letter queue)

Bisecting isolates a poison record, but a record that never succeeds is still
retried until the stream's 24 h retention window expires unless you bound
`retryAttempts` / `maxRecordAge`. Bounding retries **without** a dead-letter
destination drops those records silently — so for durable failure handling, set
`onFailure` too. `dynamoEventSource` widens `onFailure` to accept a queue (or a
`ref()` to a sibling [`createQueueBuilder("dlq")`](https://github.com/laazyj/composureCDK/tree/main/packages/sqs) result) and wraps it
in an `SqsDlq` for you, resolving it alongside the table `ref` via `combine`:

```ts
.addEventSource(
  "orders",
  dynamoEventSource(ref("orders", (r) => r.table), {
    retryAttempts: 3,
    onFailure: ref("dlq", (r) => r.queue),
  }),
)
```

A queue is the common case, not the only one. An S3 bucket captures the whole
failed batch rather than just the record metadata a DLQ message carries, and
`onFailure` takes a bucket (or a `ref()` to a sibling's) the same way:

```ts
.addEventSource(
  "orders",
  dynamoEventSource(ref("orders", (r) => r.table), {
    retryAttempts: 3,
    onFailure: ref("failures", (r) => r.bucket),
  }),
)
```

The bucket is wrapped in a least-privilege destination: the function is
granted only `s3:PutObject` on the bucket's objects, `s3:ListBucket` on the
bucket, and `kms:GenerateDataKey` on its customer-managed key if it has one —
what AWS documents as needed to write a failed batch. CDK's own
`S3OnFailureDestination` grants `grantReadWrite`, which also lets a
compromised or buggy processor read every captured batch and delete the only
durable copy of a failure.

`onFailure` also accepts any `IEventSourceDlq` — concrete or behind a `ref()` —
and passes it through unwrapped, so `new S3OnFailureDestination(bucket)` still
opts into CDK's wider grant. That class needs **aws-cdk-lib ≥ 2.184.0** on a
DynamoDB stream (or [Kinesis](#kinesis-data-streams)) mapping, above this
package's [floor](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0008-aws-cdk-lib-version-floors.md) of
2.180.0: below it CDK rejects it at synth with `S3 onFailure Destination is
not supported for this event source`. CDK's check is an `instanceof` on its own
class, so a bare bucket is not subject to it and works at the floor.

If retries or record-age are bounded but no `onFailure` destination is set, a
suppressible synth-time warning (`STREAM_DLQ_WARNING_ID`) fires. Silence it —
when dropping is intended — with
`Annotations.of(scope).acknowledgeWarning(STREAM_DLQ_WARNING_ID)`.

### Cross-component invariants

AWS Well-Architected guidance spans the queue and the function. Both rules are
suppressible synth-time warnings:

- **Visibility timeout ≥ 6× the function timeout** — a relationship guard in
  this package, checked even when the queue arrives as a `ref()` (see
  [ADR-0011](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0011-cross-component-relationship-guards.md)). It
  stays quiet for imported queues and token values. Silence it with
  `Annotations.of(scope).acknowledgeWarning(SQS_VISIBILITY_TIMEOUT_WARNING_ID)`.
- **Redrive `maxReceiveCount` ≥ 5 before the DLQ** — checked by
  `@composurecdk/sqs`'s `QueueBuilder`, so only for queues it builds. See
  [its dead-letter docs](https://github.com/laazyj/composureCDK/blob/main/packages/sqs/README.md#dead-letter-queues-dlq-fifo-dlq) for
  the warning id.

### Kinesis Data Streams

`kinesisEventSource(stream, props?)` attaches a Kinesis data stream through
**shared-throughput** iterators; `kinesisConsumerEventSource(consumer, props?)`
attaches it through a registered **enhanced fan-out** (EFO) consumer
(`StreamConsumer`). Both take aws-cdk-lib types — concrete or a `ref()` to a
sibling's output — and bind with the stream's (or consumer's) `grantRead`,
which includes `kms:Decrypt` for a customer-managed key.

To build the stream and its consumer as composed components, with
well-architected defaults and recommended alarms, use `createStreamBuilder()`
and `createStreamConsumerBuilder()` from [`@composurecdk/kinesis`](https://github.com/laazyj/composureCDK/blob/main/packages/kinesis/README.md)
and pass `ref("stream", (r) => r.stream)` or `ref("consumer", (r) => r.consumer)`.

```ts
import { Duration } from "aws-cdk-lib";
import { Stream } from "aws-cdk-lib/aws-kinesis";
import { compose, ref } from "@composurecdk/core";
import { createFunctionBuilder, kinesisEventSource } from "@composurecdk/lambda";
import { createQueueBuilder } from "@composurecdk/sqs";

const telemetry = new Stream(stack, "Telemetry");

compose(
  {
    dlq: createQueueBuilder("dlq"),
    processor: createFunctionBuilder()
      .runtime(Runtime.NODEJS_22_X)
      .handler("index.handler")
      .code(Code.fromAsset("lambda"))
      .addEventSource(
        "telemetry",
        kinesisEventSource(telemetry, {
          retryAttempts: 3,
          maxRecordAge: Duration.hours(1),
          onFailure: ref("dlq", (r) => r.queue),
        }),
      ),
  },
  { dlq: [], processor: ["dlq"] },
);
```

Both apply `DEFAULT_KINESIS_EVENT_SOURCE_PROPS` — the same
`DEFAULT_STREAM_EVENT_SOURCE_PROPS` as `dynamoEventSource`, each overridable via
`props`:

| Property                  | Default                     | Rationale                                                                                                            |
| ------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `startingPosition`        | `LATEST`                    | A newly-attached consumer reads from the stream tip instead of replaying the whole retention window.                 |
| `reportBatchItemFailures` | `true`                      | A single poison record fails only its own record, not the whole batch. CDK defaults this `false`.                    |
| `bisectBatchOnError`      | `true`                      | Split and retry a failing batch, isolating a poison record instead of blocking the shard. CDK defaults this `false`. |
| `metricsConfig`           | `{ metrics: [EventCount] }` | Enables the per-mapping ESM metrics that back the event-source contextual alarms.                                    |

`startingPosition` is optional (CDK's `KinesisEventSourceProps` requires it);
`AT_TIMESTAMP` also needs `startingPositionTimestamp`. Sources:
[Lambda Kinesis parameters](https://docs.aws.amazon.com/lambda/latest/dg/services-kinesis-parameters.html),
[batch item failures](https://docs.aws.amazon.com/lambda/latest/dg/services-kinesis-batchfailurereporting.html).

**Failure handling and retention.** Lambda processes each shard in order, so by
default a failing batch is retried until its records expire — blocking that
shard for up to the stream's **retention period**: 24 h with CDK's `Stream`
default, **7 days** with the `@composurecdk/kinesis` default. Bisecting isolates
the poison record but does not stop it being retried. Bound `retryAttempts`
and/or `maxRecordAge` **together with** `onFailure`, so a record that never
succeeds is moved aside and the shard keeps flowing. `onFailure` is widened
exactly as for `dynamoEventSource` — a queue (wrapped in `SqsDlq`), a bucket
(wrapped in a least-privilege S3 destination), any `IEventSourceDlq` such as
`SnsDlq`, or a `ref()` to any of them — and the [`STREAM_DLQ_WARNING_ID`](#failure-handling-dead-letter-queue)
warning fires when retries are bounded without one. The bound is not defaulted:
bounding without a destination would drop records silently. A queue or topic
destination receives the batch's metadata (shard and sequence-number range),
not the records — read them back from the stream before they age out. An S3
destination captures the whole batch. See
[on-failure destinations](https://docs.aws.amazon.com/lambda/latest/dg/kinesis-on-failure-destination.html).

**Shared throughput or enhanced fan-out.** A shard's 2 MB/s of read throughput
is shared by every shared-throughput consumer. An EFO consumer gets a dedicated
2 MB/s per shard, pushed over HTTP/2 with lower propagation delay, and is
billed per consumer-shard-hour and per GB retrieved. Use `kinesisEventSource`
for one or a few consumers; reach for `kinesisConsumerEventSource` when several
applications read the same stream or latency matters. See
[enhanced fan-out consumers](https://docs.aws.amazon.com/streams/latest/dev/enhanced-consumers.html).

```ts
import { StreamConsumer } from "aws-cdk-lib/aws-kinesis";
import { kinesisConsumerEventSource } from "@composurecdk/lambda";

const consumer = new StreamConsumer(stack, "AlertsConsumer", {
  streamConsumerName: "alerts",
  stream: telemetry,
});

createFunctionBuilder()
  // ...
  .addEventSource("alerts", kinesisConsumerEventSource(consumer));
```

`KinesisConsumerEventSource` arrived in aws-cdk-lib 2.180.0, which sets this
package's floor. Either helper adds the function-level `iteratorAge` alarm and
the per-mapping `<key>FailedInvocations` / `<key>DroppedEvents` alarms (see
[Recommended Alarms](#recommended-alarms)).

## Deploy-time invocation: `.invokeOnDeploy()`

Some work has to happen _as part of shipping the stack_, and its outcome has to
gate the deployment: registering the release with an external service, calling
the system you just deployed to prove it answers, seeding reference data through
a service API. `.invokeOnDeploy()` invokes the function once during deployment
and **fails the deployment if the function fails** — the stack rolls back and
the handler's error message lands in the CloudFormation events.

```ts
import { compose, ref } from "@composurecdk/core";
import { createFunctionBuilder } from "@composurecdk/lambda";

compose(
  {
    register: createFunctionBuilder()
      .runtime(Runtime.NODEJS_22_X)
      .handler("index.handler")
      .code(Code.fromAsset("register"))
      .timeout(Duration.seconds(30))
      .environment({ API_URL: "https://releases.example.com/v1/register" })
      .invokeOnDeploy({ after: [ref("api", (r: RestApiBuilderResult) => r.api)] }),

    api: createRestApiBuilder().restApiName("Orders"),
  },
  { api: [], register: ["api"] },
).build(stack, "Release");
```

### What it is

If you already write CDK custom resources, the whole mental model is one
sentence: **it is CDK's
[`triggers.Trigger`](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.triggers-readme.html),
with the synchronous invocation fixed and the wait and ordering derived from the
function.** Everything below is detail on those defaults.

Worth stating plainly, because the other two tools look right and are not.
`custom_resources.Provider` wants a handler of yours that speaks the
CloudFormation custom-resource protocol. `AwsCustomResource` runs one fixed SDK
call with no handler of yours — and reaching for `Lambda.invoke` there
[reports success when your handler fails](https://github.com/laazyj/composureCDK/blob/main/packages/custom-resources/README.md).
`Trigger` is the one that invokes a plain handler and fails the stack on an
error, and it is the least known of the three.

It is a domain action on the function builder
([ADR-0016](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0016-domain-action-custom-resource.md)): you declare
the intent, the builder owns the invocation semantics, the wait derivation, the
execution-role ordering and the IAM. The custom resource is exposed on the build
result as `deploymentTrigger`, so a sibling can be ordered against the call
itself (`deploymentTrigger.executeBefore(...)`).

Three things reach the template:

- **A `Custom::Trigger`**, carrying the handler ARN, the invocation type, the
  wait, and `ExecuteOnHandlerChange`.
- **A trigger provider Lambda and its role** — one per stack, shared by every
  `Trigger` in it, created by CDK rather than by this builder.
- **An `AWS::Lambda::Version` of your function.** `Trigger` addresses the handler
  by its `currentVersion`, so calling `.invokeOnDeploy()` publishes a version —
  unconditionally, including under `executeOnHandlerChange: false`. That is the
  re-invocation mechanism rather than an accident: the version ARN changes when
  the function's code or configuration does, and that property change is what
  CloudFormation acts on.

### The handler must throw

**A handler that returns an error rather than throwing does not fail the
deployment.** Lambda considers an invocation that returns successful no matter
what the payload says, so an HTTP-shaped `{ statusCode: 500 }` — or a caught
error folded into the response — deploys green:

```ts
export const handler = async () => {
  const response = await fetch(process.env.API_URL, { method: "POST" });
  if (!response.ok) {
    // Throw. Returning `{ statusCode: response.status }` here would deploy green.
    throw new Error(`Registration failed: ${response.status} ${await response.text()}`);
  }
};
```

### Ordering

The function's own execution role is always waited for, so the policies attached
_to it_ by `.grant()` and `.configureRole()` exist before the handler runs —
CloudFormation does not otherwise sequence those ahead of a custom resource, and
the handler would race them.

That covers the **identity** half of a grant, which is not always the whole
grant. `grantDecrypt` on a KMS key, or a cross-account bucket grant, also writes
a **resource** policy, and that half lives in the granting resource's own tree
where this ordering does not reach. If the handler needs it at deploy time, name
that resource in `after`.

Everything else the call depends on goes in `after` as well. It takes any
[`DependencySource`](https://github.com/laazyj/composureCDK/blob/main/packages/core/README.md#what-sources-accepts) — the same
shapes as `dependsOn` in
[`@composurecdk/custom-resources`](https://github.com/laazyj/composureCDK/blob/main/packages/custom-resources/README.md).

One caveat on "always": a role supplied with `.role(Role.fromRoleArn(...))`
contributes no resources to the template, so there is nothing to sequence and
the wait is a no-op. Nothing is lost — an imported role's policies were never
this stack's to create — but do not read it as a guarantee that they are in
place.

### Defaults

| Option                   | Default                          | Rationale                                                                                                                                                                                |
| ------------------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| invocation type          | `RequestResponse` (not settable) | The deployment waits for the result. An asynchronous invocation returns before the work happens, reporting success whatever the handler did — the opposite of the point.                 |
| `timeout`                | function `timeout` + 30s         | The deployment outlives the handler, so a handler that runs to its limit reports _its_ error ("Task timed out after …") instead of the deployment abandoning the call. Capped at 14m30s. |
| `executeOnHandlerChange` | `true`                           | Re-invokes when the handler's code or configuration changes; a no-op on unrelated stack updates.                                                                                         |

The derivation values are exported as `INVOKE_ON_DEPLOY_DEFAULTS`. With no
function `timeout` set (or a token one), the wait falls back to 2 minutes,
matching CDK's own `Trigger` default.

Whenever the wait ends up at or below the function's own timeout, a suppressible
warning fires under `INVOKE_ON_DEPLOY_TIMEOUT_WARNING_ID` — the deployment would
stop waiting while the handler is still running, so a slow call fails the stack
as an abandoned invocation rather than reporting the handler's error. That
covers an explicit `timeout` set too low, and also a function timeout at or
above the 14m30s cap, where the cap leaves no margin to add.

The cap is not Lambda's 15-minute ceiling but CDK's trigger provider: that
provider runs with a 15-minute Lambda timeout of its own and `Trigger` sets no
`ServiceTimeout` on the custom resource, so a provider that dies mid-wait posts
nothing back and CloudFormation is never told. The result is a **hung**
deployment, not a failed one. `.invokeOnDeploy()` therefore **throws** on an
explicit `timeout` above the cap rather than clamping it, and keeps 30s in hand
on the derived path so the provider outlives the call it is waiting on.

### What it does not do

- **It does not invoke on every deployment.** With `executeOnHandlerChange: true`
  the invocation re-runs when the handler changes; with `false` it runs only on
  the stack's first deployment. CDK's `Trigger` offers no "always" mode.
- **It does not invoke on stack deletion.** For teardown-time work, use
  [`@composurecdk/custom-resources`](https://github.com/laazyj/composureCDK/blob/main/packages/custom-resources/README.md), which has
  create/update/**delete** semantics.
- **It creates no alarms.** The custom resource runs once per deployment, not
  continuously; there is no steady-state signal to alarm on. Failures surface as
  a failed deployment.
- **It is not a general SDK-call escape hatch.** A call that has no
  CloudFormation resource but needs no handler of yours belongs in
  `createAwsCustomResourceBuilder()` — that builder invokes an AWS API directly,
  no Lambda of yours involved.

## Examples

- [CrudApiStack](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/crud-api-app.ts) — a TypeScript handler built with `createNodejsFunctionBuilder` and invoked on deploy to seed the API's catalogue
- [DualFunctionStack](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/dual-function-app.ts) — Two Lambda functions with recommended alarms, custom alarms, and SNS alarm actions
- [MultiStackApp](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/multi-stack-app.ts) — Lambda split across stacks via `.withStacks()`, wired with `ref`
- [OrderProcessorStack](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/order-processor-app.ts) — SQS queue wired to a Lambda consumer via `sqsEventSource`
- [DynamoStreamProcessorStack](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/dynamo-stream-processor-app.ts) — DynamoDB stream wired to a Lambda consumer via `dynamoEventSource`, with bisect-on-error, bounded retries, and an `onFailure` SQS DLQ
