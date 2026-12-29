# @composurecdk/logs

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

CloudWatch Logs builders for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

This package provides fluent builders with AWS-recommended defaults:

- [Log groups](#log-group-builder), wrapping the CDK [LogGroup](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_logs.LogGroup.html) construct.
- [Metric filters](#metric-filter-builder), which turn matching log events into a metric an alarm can watch, wrapping the CDK [MetricFilter](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_logs.MetricFilter.html) construct.

Refer to the CDK documentation for the full set of configurable properties.

## Log Group Builder

```ts
import { createLogGroupBuilder } from "@composurecdk/logs";

const logGroup = createLogGroupBuilder().logGroupName("/my-app/api").build(stack, "ApiLogs");
```

Every [LogGroupProps](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_logs.LogGroupProps.html) property is available as a fluent setter on the builder.

## Secure Defaults

`createLogGroupBuilder` applies the following defaults. Each can be overridden via the builder's fluent API.

| Property        | Default     | Rationale                                                                       |
| --------------- | ----------- | ------------------------------------------------------------------------------- |
| `retention`     | `TWO_YEARS` | Prevents unbounded log accumulation while preserving a meaningful audit window. |
| `removalPolicy` | `RETAIN`    | Logs are audit records that should survive infrastructure teardown.             |

These defaults are guided by the [AWS Well-Architected Security Pillar — SEC04-BP01](https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/sec_detect_investigate_events_app_service_logging.html).

The defaults are exported as `LOG_GROUP_DEFAULTS` for visibility and testing:

```ts
import { LOG_GROUP_DEFAULTS } from "@composurecdk/logs";
```

### Overriding defaults

```ts
import { RemovalPolicy } from "aws-cdk-lib";
import { RetentionDays } from "aws-cdk-lib/aws-logs";

const logGroup = createLogGroupBuilder()
  .retention(RetentionDays.SIX_MONTHS)
  .removalPolicy(RemovalPolicy.DESTROY)
  .build(stack, "EphemeralLogs");
```

### Encryption

CloudWatch Logs encrypts all log data at rest using AWS-managed keys. For additional control (key rotation, CloudTrail audit, access revocation), provide a customer-managed KMS key:

```ts
const logGroup = createLogGroupBuilder().encryptionKey(myKmsKey).build(stack, "EncryptedLogs");
```

`.encryptionKey(...)` accepts a concrete key or a `Resolvable`, so a key built by [`@composurecdk/kms`](https://github.com/laazyj/composureCDK/blob/main/packages/kms/README.md) can be a component of the same system:

```ts
compose(
  {
    logKey: createKeyBuilder().description("Encrypts the audit log group."),
    audit: createLogGroupBuilder().encryptionKey(ref<KeyBuilderResult>("logKey").get("key")),
  },
  { logKey: [], audit: ["logKey"] },
);
```

### Resource policies

The builder has no resource-policy method, on purpose. A CloudWatch Logs resource policy (`AWS::Logs::ResourcePolicy`) belongs to the account and Region, not to a log group: the log groups it covers are the ARNs its statements name. AWS allows [10 per account per Region](https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/cloudwatch_limits_cwl.html), shared with every stack and service in it. CDK's `logGroup.addToResourcePolicy(...)` creates a new one for each log group it is called on, so a method here would spend that quota one log group at a time, and the failure would surface in whichever deployment found it used up.

You rarely need one yourself. Access from another account goes through a subscription filter and a Logs destination, which has its own policy, and a principal in the app needs an IAM grant. What a log-group policy is for is letting an AWS service write to the group, and the integrations that do so add their own:

- **EventBridge targets** — `cloudWatchLogGroupTarget` from [`@composurecdk/events`](https://github.com/laazyj/composureCDK/blob/main/packages/events/README.md#target-helpers), through CDK's `CloudWatchLogGroup`.
- **Route 53 query logging** — [`@composurecdk/route53`](https://github.com/laazyj/composureCDK/blob/main/packages/route53/README.md#query-logging) creates one shared policy per stack for every zone's log group.

Where a service still needs one, create a single shared `ResourcePolicy` whose statements name the log groups it covers, rather than one per group. Once there are more than a few, give them a common name prefix and name `log-group:<prefix>*` instead, so a new group needs no policy change and the document stays within its size limit:

```ts
import { PolicyStatement, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { ResourcePolicy } from "aws-cdk-lib/aws-logs";

new ResourcePolicy(stack, "ServiceLogsPolicy", {
  policyStatements: [
    new PolicyStatement({
      principals: [new ServicePrincipal("delivery.logs.amazonaws.com")],
      actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
      resources: [auditLogs.logGroupArn, accessLogs.logGroupArn],
    }),
  ],
});
```

## Metric Filter Builder

A metric filter adds to a CloudWatch metric each time a log event matches its pattern:

```ts
import { compose, ref } from "@composurecdk/core";
import {
  createLogGroupBuilder,
  createMetricFilterBuilder,
  type LogGroupBuilderResult,
} from "@composurecdk/logs";
import { FilterPattern } from "aws-cdk-lib/aws-logs";

compose(
  {
    logs: createLogGroupBuilder(),
    errors: createMetricFilterBuilder()
      .logGroup(ref<LogGroupBuilderResult>("logs").get("logGroup"))
      .filterPattern(FilterPattern.stringValue("$.level", "=", "ERROR"))
      .metricNamespace("MyApp")
      .metricName("Errors")
      .addAlarm("errors", (alarm) =>
        alarm
          .metric((filter) => filter.metric({ statistic: "Sum" }))
          .threshold(1)
          .greaterThanOrEqual()
          .description("The application logged an error."),
      ),
  },
  { logs: [], errors: ["logs"] },
);
```

`logGroup`, `filterPattern`, `metricNamespace` and `metricName` are required. Every other [MetricFilterProps](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_logs.MetricFilterProps.html) property is a setter too. The build result has the `metricFilter` and its `alarms`.

The builder checks the pattern's length and the filter, metric and namespace names at synth. The same checks are exported as `constraints.validate` (`filterPattern`, `metricFilterName`, `metricName` and `metricNamespace`). The builder doesn't check the pattern's [syntax](https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/FilterAndPatternSyntax.html). A filter only sees events that arrive after it is created, so try the pattern on existing logs with `aws logs filter-log-events --filter-pattern`.

### Metric filter defaults

| Property       | Default | Rationale                                                                                                                                                                                        |
| -------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `defaultValue` | `0`     | Leaves [no gaps](https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/FilterAndPatternSyntaxForMetricFilters.html) while logs arrive without a match. Yields to [`dimensions`](#dimensions). |

It is exported as `METRIC_FILTER_DEFAULTS`. When `metricValue` reads a number from the log, such as `$.latency`, those zeros pull down the average and the minimum. Turn the default off with `.defaultValue(undefined)`.

### Alarms

There are no recommended alarms, because what a match means depends on the pattern. Add your own with [`addAlarm` or `addAlarms`](https://github.com/laazyj/composureCDK/blob/main/packages/cloudwatch/README.md#custom-alarms), and route them with [`alarmActionsPolicy`](https://github.com/laazyj/composureCDK/blob/main/packages/cloudwatch/README.md#alarmactionspolicy).

**Count matches with `Sum`.** `filter.metric()` averages by default, and the zeros from `defaultValue` can pull the average below a threshold of 1, so the alarm would miss matches.

**A quiet log group counts as OK.** The default value is only reported while logs arrive, so with no logs there is no data. Alarms from `addAlarm` treat missing data as not breaching unless you set `treatMissingData`.

**Say what matched.** A notification has the alarm's description but not the log event. Put the pattern in the `description`, which can have 1,024 characters, and whoever gets the notification can paste it into the log group's search.

### Dimensions

`dimensions` splits the metric by up to three fields the pattern names:

```ts
createMetricFilterBuilder()
  // …
  .filterPattern(FilterPattern.exists("$.errorCode"))
  .dimensions({ ErrorCode: "$.errorCode" })
  .addAlarm("accessDenied", (alarm) =>
    alarm
      .metric((filter) =>
        filter.metric({ statistic: "Sum", dimensionsMap: { ErrorCode: "AccessDenied" } }),
      )
      .threshold(1)
      .greaterThanOrEqual(),
  );
```

- **An alarm must name a value for every dimension,** as above. The metric doesn't exist without its dimensions, so an alarm that leaves one out never gets data. By default it shows OK forever. The builder warns about it at synth, with `METRIC_FILTER_ALARM_DIMENSIONS_WARNING_ID`.
- **Each distinct value is billed as a separate custom metric.** Don't use a field with many values, such as an IP address or request ID. CloudWatch Logs may disable a filter that produces [1,000 different name and value pairs in an hour](https://docs.aws.amazon.com/AmazonCloudWatchLogs/latest/APIReference/API_PutMetricFilter.html).
- **There is no default value.** AWS doesn't allow one with dimensions, so the builder leaves its `0` out, and throws if you set both.

### Limits

- The log group must be in the [Standard log class](https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/MonitoringLogData.html).
- A log group can have [100 metric filters](https://docs.aws.amazon.com/AmazonCloudWatchLogs/latest/APIReference/API_PutMetricFilter.html), and five regular expressions across its filter patterns, with at most two in one pattern.
