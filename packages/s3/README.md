# @composurecdk/s3

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

S3 builders for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

This package provides fluent builders for S3 buckets and bucket deployments with secure, AWS-recommended defaults. It wraps the CDK [Bucket](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_s3.Bucket.html) and [BucketDeployment](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_s3_deployment.BucketDeployment.html) constructs — refer to the CDK documentation for the full set of configurable properties.

## Bucket Builder

```ts
import { createBucketBuilder } from "@composurecdk/s3";

const site = createBucketBuilder().bucketName("my-website-bucket").build(stack, "SiteBucket");
```

Every [BucketProps](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_s3.BucketProps.html) property is available as a fluent setter on the builder.

### Secure Defaults

`createBucketBuilder` applies the following defaults. Each can be overridden via the builder's fluent API.

| Property                          | Default                          | Rationale                                                                                                                              |
| --------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `serverAccessLogs`                | `{ prefix: "logs/" }`            | Auto-creates a logging bucket for the server access log audit trail under the `logs/` prefix.                                          |
| `blockPublicAccess`               | `BLOCK_ALL`                      | Prevents public access unless explicitly required.                                                                                     |
| `encryption`                      | `S3_MANAGED`                     | Enables server-side encryption with S3-managed keys (SSE-S3). Yields to SSE-KMS when `encryptionKey` is set.                           |
| `enforceSSL`                      | `true`                           | Requires SSL/TLS for all requests to the bucket.                                                                                       |
| `versioned`                       | `true`                           | Protects against accidental deletions and supports rollback.                                                                           |
| `removalPolicy`                   | `RETAIN`                         | Retains the bucket on stack deletion to prevent data loss. A retained bucket's policy is retained with it.                             |
| `abortIncompleteMultipartUploads` | `Duration.days(7)`               | Aborts incomplete multipart uploads after 7 days, so orphaned upload parts stop being billed. See [Lifecycle rules](#lifecycle-rules). |
| `lifecycleRules`                  | `DEFAULT_BUCKET_LIFECYCLE_RULES` | Expires noncurrent object versions after 1 year.                                                                                       |

These defaults are guided by the [AWS Well-Architected Security Pillar](https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/protecting-data-at-rest.html).

### Customer-managed encryption keys

`.encryptionKey(...)` accepts a concrete `IKey` or a `Resolvable`, so a key built by [`@composurecdk/kms`](https://github.com/laazyj/composureCDK/blob/main/packages/kms/README.md) can be a component of the same system:

```ts
compose(
  {
    bucketKey: createKeyBuilder().description("Encrypts the archive bucket at rest."),
    archive: createBucketBuilder().encryptionKey(ref<KeyBuilderResult>("bucketKey").get("key")),
  },
  { bucketKey: [], archive: ["bucketKey"] },
);
```

Supplying a key switches `encryption` from the `S3_MANAGED` default to `BucketEncryption.KMS` — the two are mutually exclusive, so the default yields rather than making you set both ([ADR-0009](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0009-defaults-yield-to-mutually-exclusive-siblings.md)).

The defaults are exported as `BUCKET_DEFAULTS` for visibility and testing:

```ts
import { BUCKET_DEFAULTS } from "@composurecdk/s3";
```

### Overriding defaults

```ts
import { RemovalPolicy } from "aws-cdk-lib";
import { BlockPublicAccess } from "aws-cdk-lib/aws-s3";

const bucket = createBucketBuilder()
  .blockPublicAccess(BlockPublicAccess.BLOCK_ACLS)
  .versioned(false)
  .removalPolicy(RemovalPolicy.DESTROY)
  .build(stack, "MyBucket");
```

When `removalPolicy` is set to `DESTROY`, the builder automatically enables `autoDeleteObjects` (unless explicitly set to `false`) so that non-empty buckets can be cleanly removed during stack deletion.

### Lifecycle rules

A bucket gets two lifecycle rules by default, and each is set in its own place:

- **`abortIncompleteMultipartUploads`** aborts multipart uploads that haven't completed after 7 days. [AWS recommends](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpu-abort-incomplete-mpu-lifecycle-config.html) this on every bucket, whatever it stores.
- **`lifecycleRules`** holds the retention rules, `DEFAULT_BUCKET_LIFECYCLE_RULES`: noncurrent object versions expire after 1 year.

`.lifecycleRules([...])` replaces every retention rule, like any other default. It doesn't remove the abort rule, which the builder adds ahead of your rules:

```ts
import { Duration } from "aws-cdk-lib";

// Keeps the abort rule; replaces the 1-year noncurrent-version rule.
createBucketBuilder().lifecycleRules([
  { id: "ExpireNoncurrentVersionsAfter90Days", noncurrentVersionExpiration: Duration.days(90) },
]);

// Changes the abort rule, or leaves it out.
createBucketBuilder().abortIncompleteMultipartUploads(Duration.days(3));
createBucketBuilder().abortIncompleteMultipartUploads(false);
```

If one of your `lifecycleRules` already sets `abortIncompleteMultipartUploadAfter`, the builder doesn't add its own, so a rule you wrote yourself decides.

### Access logging

Server access logging is configured through a single `.serverAccessLogs(config)` setting. By default, the builder creates a dedicated logging bucket with secure defaults and writes logs under `logs/`. The created bucket is returned in the build result:

```ts
const result = createBucketBuilder().build(stack, "MyBucket");

result.bucket; // Bucket
result.accessLogsBucket; // Bucket | undefined
```

`.serverAccessLogs(config)` accepts either `false` to disable access logging, or an object describing how to handle logs:

```ts
import { Duration } from "aws-cdk-lib";

// Disable access logging entirely
createBucketBuilder().serverAccessLogs(false);

// Auto-create a logging bucket with a custom prefix
createBucketBuilder().serverAccessLogs({ prefix: "audit/" });

// Auto-create and customize the logging sub-builder
createBucketBuilder().serverAccessLogs({
  configure: (sub) => sub.lifecycleRules([{ id: "ShortLogs", expiration: Duration.days(180) }]),
});

// Bring your own destination bucket
createBucketBuilder().serverAccessLogs({ destination: myBucket });

// Bring your own destination with a prefix
createBucketBuilder().serverAccessLogs({ destination: myBucket, prefix: "x/" });
```

The auto-created logging bucket has [ACLs disabled](https://docs.aws.amazon.com/AmazonS3/latest/userguide/about-object-ownership.html) (`BUCKET_OWNER_ENFORCED`) and grants `logging.s3.amazonaws.com` write access through its bucket policy, whatever your app sets for `@aws-cdk/aws-s3:serverAccessLogsUseBucketPolicy`. A `destination` you supply is wired by CDK, which enables ACLs on it unless that flag is set: build it with [`createAccessLogsBucketBuilder()`](#access-logs-bucket-preset), or set the flag in your `cdk.json`.

`destination` and `configure` cannot be combined — the destination bucket is user-managed and is not built by this builder.

The `configure` callback receives the build context, so anything `IBucketBuilder` accepts as a `Resolvable` can be a `ref` to a sibling — an `@composurecdk/kms` key for `encryptionKey`, for instance. Declare that component as a dependency of the bucket.

#### Access-logs bucket preset

`createAccessLogsBucketBuilder()` returns a bucket builder pre-set to receive access logs, the same setup the auto-created logging bucket starts from: `BUCKET_OWNER_ENFORCED`, no server access logs of its own, unversioned, `RETAIN`, and `DEFAULT_ACCESS_LOG_BUCKET_LIFECYCLE_RULES`, which expires logs after 2 years. Like any bucket, it also aborts incomplete multipart uploads ([Lifecycle rules](#lifecycle-rules)). Use it for a log bucket you build yourself; a plain `createBucketBuilder()` would also create a server-access-logs bucket for it.

As another bucket's `destination`, it receives logs through its bucket policy whatever your app sets for the flag. To make that work, the bucket is built as the `Default` child of a construct with the id you pass, which keeps the logical ID a plain bucket would have; `result.bucket.node.id` is `"Default"`.

```ts
const logs = createAccessLogsBucketBuilder()
  .lifecycleRules([{ id: "ShortLogs", expiration: Duration.days(180) }]) // override a preset
  .build(stack, "Logs").bucket;

createBucketBuilder().serverAccessLogs({ destination: logs }).build(stack, "Site");
```

### Resource policy

`.addToResourcePolicy(statement)` adds a statement to the bucket's own policy at build time, beside the `enforceSSL` statement. Pass a function of the bucket to name its own ARNs:

```ts
import { AnyPrincipal, Effect, PolicyStatement } from "aws-cdk-lib/aws-iam";

createBucketBuilder().addToResourcePolicy(
  (bucket) =>
    new PolicyStatement({
      effect: Effect.DENY,
      principals: [new AnyPrincipal()],
      actions: ["s3:*"],
      resources: [bucket.bucketArn, bucket.arnForObjects("*")],
      conditions: { StringNotEquals: { "aws:PrincipalOrgID": "o-exampleorgid" } },
    }),
);
```

The statement — or the function's return value — may be a `ref` or `combine`, so it can name a sibling the bucket's policy depends on, such as a VPC endpoint for an `aws:SourceVpce` condition. Declare that sibling as a dependency of the bucket.

A component that depends on the bucket cannot be named here: `compose` rejects the cycle. Declare that access where the dependency already points ([ADR-0013](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0013-consumer-side-grants.md)) — a `bucketGrants` grant for an IAM principal, or `S3BucketOrigin.withOriginAccessControl(bucket, { originAccessLevels })` for a CloudFront distribution, which scopes the statement to that distribution. Where neither fits, add the statement in an `afterBuild` hook, which sees every component's result.

The statements apply to this bucket only, not to the auto-created access logs bucket.

## Recommended Alarms

The builder creates [AWS-recommended CloudWatch alarms](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html#S3) automatically when [CloudWatch request metrics](https://docs.aws.amazon.com/AmazonS3/latest/userguide/configure-request-metrics-bucket.html) are configured on the bucket via `.metrics()`. One alarm per metric is created for each metrics configuration entry. No alarm actions are configured — access alarms from the build result to add SNS topics or other actions.

| Alarm          | Metric                 | Default threshold | Created when               |
| -------------- | ---------------------- | ----------------- | -------------------------- |
| `serverErrors` | 5xxErrors (Sum, 5 min) | > 0               | `.metrics()` is configured |
| `clientErrors` | 4xxErrors (Sum, 5 min) | > 0               | `.metrics()` is configured |

Alarm keys include the metrics filter ID (e.g. `serverErrors:EntireBucket`). When multiple metrics configurations are provided, alarms are created for each one.

The defaults are exported as `BUCKET_ALARM_DEFAULTS` for visibility and testing:

```ts
import { BUCKET_ALARM_DEFAULTS } from "@composurecdk/s3";
```

### Enabling alarms

Configure request metrics on the bucket — alarms are created automatically:

```ts
const site = createBucketBuilder().metrics([{ id: "EntireBucket" }]);
```

### Multiple metrics configurations

Alarms are created for each metrics configuration entry:

```ts
const site = createBucketBuilder().metrics([
  { id: "EntireBucket" },
  { id: "UploadsOnly", prefix: "uploads/" },
]);

// Creates: serverErrors:EntireBucket, clientErrors:EntireBucket,
//          serverErrors:UploadsOnly, clientErrors:UploadsOnly
```

### Customizing thresholds

Override individual alarm properties via `recommendedAlarms`. Unspecified fields keep their defaults.

```ts
builder.metrics([{ id: "EntireBucket" }]).recommendedAlarms({
  serverErrors: { threshold: 5, evaluationPeriods: 3 },
  clientErrors: { threshold: 50 },
});
```

### Disabling alarms

Disable all recommended alarms:

```ts
builder.recommendedAlarms(false);
// or
builder.recommendedAlarms({ enabled: false });
```

Disable individual alarms:

```ts
builder.metrics([{ id: "EntireBucket" }]).recommendedAlarms({ clientErrors: false });
```

### Custom alarms

Add custom alarms alongside the recommended ones via `addAlarm`. The callback receives an `AlarmDefinitionBuilder` typed to the S3 `Bucket`, so the metric factory has access to the bucket's metric helpers.

```ts
import { Metric } from "aws-cdk-lib/aws-cloudwatch";

const site = createBucketBuilder()
  .metrics([{ id: "EntireBucket" }])
  .addAlarm("lowTraffic", (alarm) =>
    alarm
      .metric(
        (bucket) =>
          new Metric({
            namespace: "AWS/S3",
            metricName: "GetRequests",
            dimensionsMap: {
              BucketName: bucket.bucketName,
              FilterId: "EntireBucket",
            },
            period: Duration.minutes(5),
          }),
      )
      .threshold(10)
      .lessThan()
      .description("Bucket traffic has dropped below expected level"),
  );
```

### Reading alarms by key

`BucketBuilderResult` types `alarms` by key, so a misspelled key is a compile error rather than `undefined` at synth. A recommended key names its metrics configuration, `serverErrors:<id>` or `clientErrors:<id>`, and its alarm is `Alarm | undefined`, because it can be disabled or the bucket may have no metrics configuration with that ID. To read a custom alarm, name its key with `WithCustomAlarms`, from `@composurecdk/cloudwatch`, and it is typed `Alarm`:

```ts
ref("site", (r: BucketBuilderResult) => r.alarms["serverErrors:EntireBucket"]); // Alarm | undefined
ref("site", (r: WithCustomAlarms<BucketBuilderResult, "lowTraffic">) => r.alarms.lowTraffic); // Alarm
ref("site", (r: BucketBuilderResult) => r.alarms["serverError:EntireBucket"]); // compile error
```

The metrics configuration ID is not checked, and neither are the custom keys you name against the builder's `addAlarm` calls. The result of the builder's own `build()` accepts any key, as `WithCustomAlarms<BucketBuilderResult, string>`. The recommended keys are exported as `BucketAlarmKey`.

### Applying alarm actions

Alarms are returned in the build result's `alarms`, keyed by alarm:

```ts
const result = site.build(stack, "SiteBucket");

const alertTopic = new Topic(stack, "AlertTopic");
for (const alarm of Object.values(result.alarms)) {
  alarm.addAlarmAction(new SnsAction(alertTopic));
}
```

## Bucket Deployment Builder

Deploys local assets to an S3 bucket with optional CloudFront cache invalidation.

```ts
import { createBucketDeploymentBuilder } from "@composurecdk/s3";
import { Source } from "aws-cdk-lib/aws-s3-deployment";

const deploy = createBucketDeploymentBuilder()
  .sources([Source.asset("./site")])
  .destinationBucket(myBucket)
  .build(stack, "Deploy");
```

The `sources`, `destinationBucket` and `distribution` methods accept `Ref` values for cross-component wiring. Each reads what it accepts from CDK's own `BucketDeploymentProps` rather than pinning an interface, so it accepts whatever your installed `aws-cdk-lib` accepts — `distribution` is already the broader [`cloudfront.IDistributionRef`](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_cloudfront.IDistributionRef.html) there.

```ts
import { compose, ref } from "@composurecdk/core";

const deploy = createBucketDeploymentBuilder()
  .sources([Source.asset("./site")])
  .destinationBucket(ref("site", (r) => r.bucket))
  .distribution(ref("cdn", (r) => r.distribution));

compose(
  { site: createBucketBuilder(), cdn: createDistributionBuilder(), deploy },
  { site: [], cdn: ["site"], deploy: ["site", "cdn"] },
).build(stack, "Website");
```

`sources` can come from another component too — for example one that generates files at build time. To deploy static and generated files together, build the array inside the ref:

```ts
const deploy = createBucketDeploymentBuilder()
  .sources(ref("gate", (r) => [Source.asset("./site"), ...r.sources]))
  .destinationBucket(ref("site", (r) => r.bucket));
```

### Secure Defaults

`createBucketDeploymentBuilder` applies the following defaults. Each can be overridden via the builder's fluent API.

| Property            | Default  | Rationale                                                                                                           |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------------------------- |
| `prune`             | `true`   | Removes stale files from the destination, keeping it in sync with the source.                                       |
| `memoryLimit`       | `256`    | Allocates 256 MiB to the deployment Lambda (CDK default of 128 MiB is insufficient for larger deployments).         |
| `retainOnDelete`    | `false`  | Does not retain deployed files on stack deletion, consistent with prune semantics.                                  |
| `distributionPaths` | `["/*"]` | Invalidates all CloudFront paths so content is immediately visible. Only applied when a distribution is configured. |

The builder also auto-creates a managed CloudWatch LogGroup (using `@composurecdk/logs` with its secure defaults) for the deployment's backing Lambda, preventing the auto-created log group with infinite retention.

The defaults are exported as `BUCKET_DEPLOYMENT_DEFAULTS` for visibility and testing:

```ts
import { BUCKET_DEPLOYMENT_DEFAULTS } from "@composurecdk/s3";
```

## Examples

- [StaticWebsiteStack](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/static-website/app.ts) — S3 + CloudFront static website with OAC, error pages, and content deployment
