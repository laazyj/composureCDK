# @composurecdk/kms

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

AWS Key Management Service builder for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

This package provides a fluent builder for KMS customer-managed keys (CMKs) with secure, AWS-recommended defaults, consumer-side grant helpers, and the AWS-recommended imported-key-material expiry alarm. It wraps the CDK [Key](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_kms.Key.html) construct — refer to the CDK documentation for the full set of configurable properties.

## Key Builder

```ts
import { createKeyBuilder } from "@composurecdk/kms";

const { key, alias } = createKeyBuilder()
  .description("Encrypts the Orders table at rest.")
  .alias("orders/table")
  .build(stack, "OrdersTableKey");
```

Every [KeyProps](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_kms.KeyProps.html) property is available as a fluent setter on the builder.

## Keys as components

The point of the builder is that a CMK stops being a construct you create imperatively before `compose` and becomes an ordinary component: placed by the stack strategy, ordered by the dependency graph, and visible in the dependency map as the edge it is.

The key-consuming props on the library's stateful resources accept a `Resolvable`, so the key is wired in with `ref()`:

| Package                    | Prop                    | Accepts                              |
| -------------------------- | ----------------------- | ------------------------------------ |
| `@composurecdk/s3`         | `encryptionKey`         | `Resolvable<IKey>`                   |
| `@composurecdk/dynamodb`   | `encryption` (V2)       | `Resolvable<TableEncryptionV2>`      |
| `@composurecdk/dynamodb`   | `encryptionKey`         | `Resolvable<IKey>` (classic `Table`) |
| `@composurecdk/sqs`        | `encryptionMasterKey`   | `Resolvable<IKey>`                   |
| `@composurecdk/sns`        | `masterKey`             | `Resolvable<IKey>`                   |
| `@composurecdk/kinesis`    | `encryptionKey`         | `Resolvable<IKey>`                   |
| `@composurecdk/logs`       | `encryptionKey`         | `Resolvable<IKey>`                   |
| `@composurecdk/cloudtrail` | `encryptionKey`         | `Resolvable<IKey>`                   |
| `@composurecdk/lambda`     | `environmentEncryption` | `Resolvable<IKey>`                   |
| `@composurecdk/neptune`    | `kmsKey`                | `Resolvable<IKey>`                   |
| `@composurecdk/ec2`        | `encryptionKey`         | `Resolvable<IKey>` (EBS `Volume`)    |

An `IKey` is what these props are written against, but it is not the limit of what they take: where CDK has widened a prop to the broader [`kms.IKeyRef`](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_kms.IKeyRef.html), the builder's prop is read from CDK's own type rather than pinned to an interface, so it accepts whatever the `aws-cdk-lib` you have installed accepts. The `keyGrants` helpers below are pinned to `IKey`, so a key that is only an `IKeyRef` reaches a resource prop but not a grant.

For a key-consuming prop not listed above, build the key as a component and pass `result.key` to it.

```ts
import { AttributeType, TableEncryptionV2 } from "aws-cdk-lib/aws-dynamodb";
import { compose, ref } from "@composurecdk/core";
import { createKeyBuilder, type KeyBuilderResult } from "@composurecdk/kms";
import { createTableV2Builder } from "@composurecdk/dynamodb";
import { createBucketBuilder } from "@composurecdk/s3";

compose(
  {
    tableKey: createKeyBuilder().description("Encrypts the Task State table at rest."),
    dlqBucketKey: createKeyBuilder().description("Encrypts the task publisher DLQ bucket."),

    taskStateTable: createTableV2Builder()
      .partitionKey({ name: "taskId", type: AttributeType.STRING })
      .encryption(
        ref("tableKey", (r: KeyBuilderResult) => TableEncryptionV2.customerManagedKey(r.key)),
      ),

    dlqBucket: createBucketBuilder().encryptionKey(
      ref<KeyBuilderResult>("dlqBucketKey").get("key"),
    ),
  },
  {
    tableKey: [],
    dlqBucketKey: [],
    taskStateTable: ["tableKey"],
    dlqBucket: ["dlqBucketKey"],
  },
).build(stack, "Persistence");
```

Both `encryptionKey`-style props infer the customer-managed encryption mode when a key is supplied, so there is no second prop to remember: `@composurecdk/s3` switches from `BucketEncryption.S3_MANAGED` to `KMS`, `@composurecdk/sqs` from `QueueEncryption.SQS_MANAGED` to `KMS`, `@composurecdk/kinesis` from `StreamEncryption.MANAGED` to `KMS`, and the classic DynamoDB `Table` from `AWS_MANAGED` to `CUSTOMER_MANAGED` (ADR-0009).

## Secure Defaults

`createKeyBuilder` applies the following defaults. Each can be overridden via the builder's fluent API.

| Property            | Default                | Rationale                                                                      |
| ------------------- | ---------------------- | ------------------------------------------------------------------------------ |
| `enableKeyRotation` | `true`                 | Automatic yearly rotation of key material; transparent to existing ciphertext. |
| `removalPolicy`     | `RemovalPolicy.RETAIN` | Deleting a key permanently destroys every ciphertext it protects.              |
| `pendingWindow`     | `Duration.days(30)`    | The maximum window in which a scheduled deletion can still be cancelled.       |

These defaults follow the [Security Pillar's key-management guidance](https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/sec_protect_data_rest_key_mgmt.html) and the [AWS KMS key rotation](https://docs.aws.amazon.com/kms/latest/developerguide/rotate-keys.html) and [key deletion](https://docs.aws.amazon.com/kms/latest/developerguide/deleting-keys.html) documentation.

AWS KMS only rotates symmetric encryption keys, so the `enableKeyRotation` default yields to a `keySpec` that cannot rotate — setting `.keySpec(KeySpec.RSA_4096)` produces a working asymmetric key rather than a CDK validation error ([ADR-0009](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0009-defaults-yield-to-mutually-exclusive-siblings.md)). Asking for both explicitly is still an error, raised by CDK.

The defaults are exported as `KEY_DEFAULTS` for visibility and testing:

```ts
import { KEY_DEFAULTS } from "@composurecdk/kms";
```

## Aliases

`.alias("orders/table")` creates an `AWS::KMS::Alias` for the key and returns it in the build result. The `alias/` prefix is added if you omit it, and CDK rejects a name outside the AWS-allowed character set at synth.

```ts
const { alias } = createKeyBuilder().alias("orders/table").build(stack, "OrdersTableKey");
// alias.aliasName === "alias/orders/table"
```

## Grants

Consumer-side grant helpers ([ADR-0013](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0013-consumer-side-grants.md)) — declared on the grantee, applied at its build:

```ts
import { keyGrants } from "@composurecdk/kms";

const handler = createFunctionBuilder().grant(
  keyGrants.decrypt(ref<KeyBuilderResult>("tableKey").get("key")),
);
```

| Helper                     | Actions                                                 |
| -------------------------- | ------------------------------------------------------- |
| `keyGrants.encrypt`        | `kms:Encrypt`, `kms:ReEncrypt*`, `kms:GenerateDataKey*` |
| `keyGrants.decrypt`        | `kms:Decrypt`                                           |
| `keyGrants.encryptDecrypt` | both of the above                                       |
| `keyGrants.sign`           | `kms:Sign`                                              |
| `keyGrants.verify`         | `kms:Verify`                                            |
| `keyGrants.signVerify`     | both of the above                                       |
| `keyGrants.getPublicKey`   | `kms:GetPublicKey`                                      |
| `keyGrants.generateMac`    | `kms:GenerateMac`                                       |
| `keyGrants.verifyMac`      | `kms:VerifyMac`                                         |
| `keyGrants.admin`          | key administration only — no cryptographic use          |

A grant on the encrypted **resource** usually covers its key already: `bucketGrants.write` and `tableGrants.read` extend to the resource's `encryptionKey` when CDK knows about it. Reach for `keyGrants` for what it cannot infer — a principal decrypting ciphertext it fetched elsewhere, an envelope-encryption client calling `GenerateDataKey` directly, or a key shared with a resource the grantee holds no grant on.

## Key policy

`.addToResourcePolicy(statement)` adds a statement to the key policy at build time, beside CDK's default statement that delegates the key to the account's IAM policies. Reach for it when a principal needs the key and no IAM policy can say so — typically an AWS service using the key on a resource's behalf. CloudWatch alarms publishing to an SNS topic encrypted with this key are one such case:

```ts
import { Effect, PolicyStatement, ServicePrincipal } from "aws-cdk-lib/aws-iam";

createKeyBuilder()
  .description("Encrypts the alerts topic.")
  .addToResourcePolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      principals: [new ServicePrincipal("cloudwatch.amazonaws.com")],
      actions: ["kms:Decrypt", "kms:GenerateDataKey*"],
      resources: ["*"],
      conditions: { StringEquals: { "aws:SourceAccount": "111122223333" } },
    }),
  );
```

Use `resources: ["*"]`: in a key policy it means this key, and the key's own ARN would be a circular reference.

Prefer this to `.policy(...)`. Setting `policy` replaces CDK's default statement, so the account's IAM policies can no longer grant the key — every [`keyGrants`](#grants) grant, and every grant that extends to an encrypted resource's key, stops working. When `policy` is set, the statements join that document instead.

The statement may be a `ref` or `combine`, resolved against the build context, so it can name a sibling the key depends on. A component that depends on the key — anything it encrypts, and anything granted it — cannot be named: `compose` rejects the cycle. Access for an IAM principal belongs on the grantee as a `keyGrants` grant ([ADR-0013](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0013-consumer-side-grants.md)). Where neither fits, add the statement in an `afterBuild` hook, which sees every component's result.

## Recommended Alarms

AWS's [recommended alarms](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html) for KMS cover one metric: `SecondsUntilKeyMaterialExpiration`. It is **opt-in** — KMS publishes the metric only for keys whose material was [imported](https://docs.aws.amazon.com/kms/latest/developerguide/importing-keys.html) with an expiration date, so on a key created by CloudFormation the alarm could never leave `INSUFFICIENT_DATA`.

Switch it on for a key you import material into:

```ts
const key = createKeyBuilder().recommendedAlarms({ keyMaterialExpiration: true });
```

| Alarm                   | Metric                                              | Default threshold       |
| ----------------------- | --------------------------------------------------- | ----------------------- |
| `keyMaterialExpiration` | SecondsUntilKeyMaterialExpiration (Minimum, 1 hour) | ≤ 2,592,000 s (30 days) |

`treatMissingData` defaults to `ignore` so the alarm latches: KMS stops publishing the metric once the material has actually expired, and `notBreaching` would clear the alarm at exactly the moment the key stopped working.

The defaults are exported as `KEY_ALARM_DEFAULTS` for visibility and testing:

```ts
import { KEY_ALARM_DEFAULTS } from "@composurecdk/kms";
```

### Customizing thresholds

```ts
const key = createKeyBuilder().recommendedAlarms({
  keyMaterialExpiration: { threshold: 604800 }, // 7 days, in seconds
});
```

### Disabling alarms

```ts
builder.recommendedAlarms(false);
// or
builder.recommendedAlarms({ enabled: false });
```

### Custom alarms

Add custom alarms via `addAlarm`. The callback receives an `AlarmDefinitionBuilder` typed to `IKey`, so the metric factory has access to the key at build time.

```ts
import { Duration } from "aws-cdk-lib";
import { Metric } from "aws-cdk-lib/aws-cloudwatch";

const key = createKeyBuilder().addAlarm("urgentExpiry", (alarm) =>
  alarm
    .metric(
      (k) =>
        new Metric({
          namespace: "AWS/KMS",
          metricName: "SecondsUntilKeyMaterialExpiration",
          dimensionsMap: { KeyId: k.keyId },
          statistic: "Minimum",
          period: Duration.hours(1),
        }),
    )
    .threshold(Duration.days(3).toSeconds())
    .lessThanOrEqual()
    .description("Imported key material expires within 3 days — page oncall"),
);
```

### Reading alarms by key

`KeyBuilderResult` types `alarms` by key, so a misspelled key is a compile error rather than `undefined` at synth. A recommended alarm is `Alarm | undefined`, because it is opt-in and can be disabled. To read a custom alarm, name its key with `WithCustomAlarms`, from `@composurecdk/cloudwatch`, and it is typed `Alarm`:

```ts
ref("tableKey", (r: KeyBuilderResult) => r.alarms.keyMaterialExpiration); // Alarm | undefined
ref("tableKey", (r: WithCustomAlarms<KeyBuilderResult, "urgentExpiry">) => r.alarms.urgentExpiry); // Alarm
ref("tableKey", (r: KeyBuilderResult) => r.alarms.keyMaterialExpiry); // compile error
```

The custom keys you name are not checked against the builder's `addAlarm` calls. The result of the builder's own `build()` accepts any key, as `WithCustomAlarms<KeyBuilderResult, string>`. The recommended keys are exported as `KeyAlarmKey`.

### Applying alarm actions

Alarms are returned in the build result's `alarms`, keyed by alarm name:

```ts
const result = key.build(stack, "OrdersTableKey");

for (const alarm of Object.values(result.alarms)) {
  alarm.addAlarmAction(new SnsAction(alertTopic));
}
```

Or apply them across a whole scope with [`alarmActionsPolicy`](https://github.com/laazyj/composureCDK/blob/main/packages/cloudwatch/README.md).

## Cost

A customer-managed key costs $1/month, prorated hourly, plus per-request charges. Billing stops when the key is scheduled for deletion: a key waiting out its pending-deletion window isn't charged, unless the deletion is cancelled, in which case the waiting period is billed. A retained key is never scheduled, so it bills until someone deletes it. An AWS-managed key (`aws/dynamodb`, `aws/s3`) is free and is what the library's own encryption defaults use — reach for a CMK when you need control over the key policy, CloudTrail visibility of individual decrypt calls, or an independent rotation schedule. See [KMS pricing](https://aws.amazon.com/kms/pricing/).
