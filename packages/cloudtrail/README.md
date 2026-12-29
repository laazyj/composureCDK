# @composurecdk/cloudtrail

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

AWS CloudTrail builder for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

This package provides a fluent builder for CloudTrail trails, for one account or a whole AWS Organizations organization. It creates the log bucket, and writes the bucket and KMS key policies CloudTrail needs, scoped to the one trail. It wraps the CDK [Trail](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_cloudtrail.Trail.html) construct.

## Trail Builder

```ts
import { createTrailBuilder } from "@composurecdk/cloudtrail";

const { trail, bucket } = createTrailBuilder().trailName("audit").build(stack, "AuditTrail");
```

| Setter                                                                     | Purpose                                                                                                                      |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `trailName(name)`                                                          | The trail's name. Defaults to a unique one derived from the stack's name and construct path. Changing it replaces the trail. |
| `organizationId(id)`                                                       | Logs every account in the organization; see [Organization trails](#organization-trails).                                     |
| `logBucket(config)`                                                        | Customizes the log bucket, or names your own; see [Log bucket](#log-bucket).                                                 |
| `s3KeyPrefix(prefix)`                                                      | Puts log files under a prefix. The bucket policy follows it.                                                                 |
| `encryptionKey(key)`                                                       | Encrypts log files with a customer-managed key; see [KMS encryption](#kms-encryption).                                       |
| `cloudWatchLogs(config)`                                                   | Also delivers events to CloudWatch Logs; see [CloudWatch Logs and alerts](#cloudwatch-logs-and-alerts).                      |
| `managementEvents(type)`, `insightTypes(types)`                            | Which events to log.                                                                                                         |
| `isMultiRegionTrail`, `includeGlobalServiceEvents`, `enableFileValidation` | On by default; see [Defaults](#defaults).                                                                                    |
| `tag(key, value)`                                                          | Tags the trail and everything the builder creates with it.                                                                   |

The build result has the `trail`, and what the builder created with it: `bucket`, `accessLogsBucket`, `logGroup` and `logsRole`.

`snsTopic` is not offered: CDK's version lets any trail, in any account, publish to the topic. For data events, call `addS3EventSelector` or `addLambdaEventSelector` on the `trail` in the result. Data events are billed.

## Defaults

| Property                     | Default             | Rationale                                                                             |
| ---------------------------- | ------------------- | ------------------------------------------------------------------------------------- |
| `isMultiRegionTrail`         | `true`              | Records activity in every enabled Region, including ones nobody uses.                 |
| `includeGlobalServiceEvents` | `true`              | Records IAM, STS and CloudFront. A multi-Region trail requires it.                    |
| `enableFileValidation`       | `true`              | Digest files show whether a log file was changed or deleted after delivery.           |
| `managementEvents`           | `ReadWriteType.ALL` | Read and write management events, and no data events. The first copy is free.         |
| `cloudWatchLogs`             | `false`             | CloudTrail and CloudWatch Logs both charge for the delivery.                          |
| `encryptionKey`              | none                | Log files use the bucket's encryption, SSE-S3. A customer-managed key costs $1/month. |

They follow CloudTrail's [security best practices](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/best-practices-security.html), and are exported as `TRAIL_DEFAULTS`. AWS also recommends a KMS key and CloudWatch Logs delivery, which are left to you because they cost money. Security Hub reports a trail without them under [CloudTrail.2 and CloudTrail.5](https://docs.aws.amazon.com/securityhub/latest/userguide/cloudtrail-controls.html).

"The first copy is free" counts trails. A second trail that logs management events, such as an account's own trail beside an organization trail, is [billed](https://aws.amazon.com/cloudtrail/pricing/).

## Organization trails

Give the organization's ID, and the trail logs every account in the organization:

```ts
createTrailBuilder()
  .trailName("organization")
  .organizationId("o-exampleorgid")
  .build(stack, "OrganizationTrail");
```

This one setter replaces CDK's `isOrganizationTrail` and `orgId`, so the trail can't be organization-wide without the bucket policy that needs the ID. The ID can be a `ref`.

### Before you deploy

1. **Deploy to the management account.** The bucket and key policies name the trail by the stack's account, and an organization trail always belongs to the management account.
2. **Let CloudTrail work with your organization.** CloudFormation can't do this. Run it once, in the management account. The organization must have [all features](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_org_support-all-features.html) enabled.

   ```sh
   aws organizations enable-aws-service-access --service-principal cloudtrail.amazonaws.com
   ```

3. **Choose a home Region that is on by default.** If the stack's Region is an [opt-in Region](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/creating-trail-organization.html), accounts that haven't enabled it send nothing.
4. **Look for existing trails.** Member accounts' own trails become second copies, which are billed.

Member accounts see the trail but can't change it. Service control policies don't apply to the management account, so limit who can change the trail there with IAM.

## Log bucket

The builder creates the bucket with `@composurecdk/s3`'s [secure defaults](https://github.com/laazyj/composureCDK/blob/main/packages/s3/README.md): no public access, TLS only, versioned, retained when the stack is deleted, and with server access logs in a second bucket. Log files and access logs expire after two years. Log files stay recoverable for 90 days after they expire or are deleted.

Customize it with `configure`. `lifecycleRules` replaces the default rules, exported as `DEFAULT_TRAIL_BUCKET_LIFECYCLE_RULES`:

```ts
createTrailBuilder().logBucket({
  configure: (bucket) =>
    bucket.lifecycleRules([
      {
        id: "ExpireTrailLogsAfter7Years",
        expiration: Duration.days(2557),
        noncurrentVersionExpiration: Duration.days(90),
      },
    ]),
});
```

### Object Lock

[S3 Object Lock](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html) stops anyone deleting or overwriting a log file until its retention period ends. AWS [recommends it](https://docs.aws.amazon.com/prescriptive-guidance/latest/security-reference-architecture/log-archive.html) for log archives. Turn it on in `configure`:

```ts
createTrailBuilder().logBucket({
  configure: (bucket) =>
    bucket.objectLockDefaultRetention(ObjectLockRetention.compliance(Duration.days(365))),
});
```

Once on, Object Lock can't be turned off for that bucket, and in compliance mode not even the root user can shorten a file's lock. The default lifecycle rules still apply, but [can't delete a locked version](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock-managing.html#object-lock-managing-lifecycle). A lock longer than those rules keep a file (821 days by default) keeps the file, and its cost, until it ends.

### Bucket policy

The builder adds the [policy AWS documents](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/create-s3-bucket-policy-for-cloudtrail.html). Every statement has an `aws:SourceArn` condition built from the same name as the trail, so the two can't drift apart. The trail waits for the policy, because CloudTrail checks it on creation.

CDK's `Trail` writes a policy too, but this builder doesn't use it. Two of its statements have no `aws:SourceArn`, and its organization statement leaves out `s3KeyPrefix`, so an organization trail with a prefix can't deliver.

### A bucket of your own

AWS recommends keeping logs in a separate log archive account. Pass any bucket, or a `ref` to one:

```ts
compose(
  {
    archive: createBucketBuilder(),
    trail: createTrailBuilder().logBucket({
      bucket: ref<BucketBuilderResult>("archive").get("bucket"),
    }),
  },
  { archive: [], trail: ["archive"] },
);
```

The builder adds its statements to a bucket built in the same app, including one in another account's stack. It can't change an imported bucket's policy, so it warns with `LOG_BUCKET_NOT_GRANTED_WARNING_ID`. Set `trailName` so you know the trail's ARN, and add the statements where the bucket is defined, with that ARN, `arn:aws:cloudtrail:<region>:<account>:trail/<name>`, as `aws:SourceArn`, then acknowledge the warning.

## KMS encryption

```ts
compose(
  {
    key: createKeyBuilder().description("Encrypts CloudTrail logs."),
    trail: createTrailBuilder().encryptionKey(ref<KeyBuilderResult>("key").get("key")),
  },
  { key: [], trail: ["key"] },
);
```

The builder adds the three [statements CloudTrail requires](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/create-kms-key-policy-for-cloudtrail.html) to the key policy: `kms:GenerateDataKey*` and `kms:DescribeKey` for this trail only, and `kms:Decrypt`. CDK's `Trail` adds none. It can't change an imported key's policy, so it warns with `TRAIL_KEY_NOT_GRANTED_WARNING_ID`.

Anyone who reads the logs needs `kms:Decrypt` as well as access to the bucket: grant it with [`keyGrants.decrypt`](https://github.com/laazyj/composureCDK/blob/main/packages/kms/README.md#grants). The key must be in the log bucket's Region. It encrypts log files only; to encrypt the log group too, set a key in its `configure`.

## CloudWatch Logs and alerts

`cloudWatchLogs(true)` also delivers events to a log group with `@composurecdk/logs`' defaults, and creates the role CloudTrail writes with. For an organization trail, that is every account's events, billed per GB, so the cost grows with the organization. A short retention limits only the storage cost; the log files in S3 are the archive. Pass `configure` to customize the log group, or `logGroup` to use your own, in the trail's account and Region:

```ts
createTrailBuilder().cloudWatchLogs({
  configure: (logs) => logs.retention(RetentionDays.THREE_MONTHS),
});
```

There are two ways to alert on an event:

- **A metric filter and alarm on the log group.** For an organization trail, one log group receives every account's events, so this is the way to alert on member accounts from the management account. The package exports [AWS's patterns](#security-hub-filter-patterns) for changes to IAM policies, root sign-ins and more.
- **An EventBridge rule,** which costs nothing extra and doesn't need `cloudWatchLogs`. CloudTrail sends events to the default event bus of [each Region](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-concepts.html), and IAM's arrive in `us-east-1`. A rule in the management account sees that account's own events, such as its root sign-ins and calls to AWS Organizations. AWS doesn't document that member accounts' events reach the management account's bus, so don't rely on it: for those, put a rule in each account.

CloudTrail publishes no metrics AWS recommends alarms for, so the builder creates none.

### Security Hub filter patterns

`SECURITY_HUB_FILTER_PATTERNS` has the pattern AWS prescribes for each of Security Hub's [CloudWatch.1 to CloudWatch.14](https://docs.aws.amazon.com/securityhub/latest/userguide/cloudwatch-controls.html) controls. Use one with [`createMetricFilterBuilder`](https://github.com/laazyj/composureCDK/blob/main/packages/logs/README.md#metric-filter-builder) from `@composurecdk/logs`:

```ts
const { iamPolicyChanges } = SECURITY_HUB_FILTER_PATTERNS;

compose(
  {
    trail: createTrailBuilder()
      .trailName("organization")
      .organizationId("o-exampleorgid")
      .cloudWatchLogs({ configure: (logs) => logs.retention(RetentionDays.THREE_MONTHS) }),
    iamChanges: createMetricFilterBuilder()
      .logGroup(ref("trail", (r: TrailBuilderResult) => r.logGroup!))
      .filterPattern(iamPolicyChanges)
      .metricNamespace("LogMetrics")
      .metricName("IamPolicyChanges")
      .addAlarm("iamPolicyChange", (alarm) =>
        alarm
          .metric((filter) => filter.metric({ statistic: "Sum" }))
          .threshold(1)
          .greaterThanOrEqual()
          .description(
            `An IAM policy changed in one of the organization's accounts. ` +
              `Matched in the trail's log group by: ${iamPolicyChanges.logPatternString}`,
          ),
      ),
  },
  { trail: [], iamChanges: ["trail"] },
);
```

| Pattern                   | Control       | Matches                                                              |
| ------------------------- | ------------- | -------------------------------------------------------------------- |
| `rootUserUsage`           | CloudWatch.1  | Use of the root user                                                 |
| `unauthorizedApiCalls`    | CloudWatch.2  | API calls denied for lack of permission                              |
| `consoleSignInWithoutMfa` | CloudWatch.3  | Console sign-ins by an IAM user without MFA                          |
| `iamPolicyChanges`        | CloudWatch.4  | Changes to IAM policies                                              |
| `cloudTrailChanges`       | CloudWatch.5  | Trails created, changed, deleted, started or stopped                 |
| `consoleSignInFailures`   | CloudWatch.6  | Failed console sign-ins                                              |
| `kmsKeyDisabledOrDeleted` | CloudWatch.7  | Customer managed keys disabled or scheduled for deletion             |
| `s3BucketPolicyChanges`   | CloudWatch.8  | Changes to S3 bucket policies, ACLs, CORS, lifecycle and replication |
| `configChanges`           | CloudWatch.9  | Changes to AWS Config recording and delivery                         |
| `securityGroupChanges`    | CloudWatch.10 | Changes to security groups                                           |
| `networkAclChanges`       | CloudWatch.11 | Changes to network ACLs                                              |
| `networkGatewayChanges`   | CloudWatch.12 | Changes to customer and internet gateways                            |
| `routeTableChanges`       | CloudWatch.13 | Changes to route tables                                              |
| `vpcChanges`              | CloudWatch.14 | Changes to VPCs, VPC peering and ClassicLink                         |

- **The pattern alone doesn't pass a control.** AWS's steps also need an alarm that notifies an SNS topic with at least one subscription. Add the topic with [`alarmActionsPolicy`](https://github.com/laazyj/composureCDK/blob/main/packages/cloudwatch/README.md#alarmactionspolicy). With an organization trail, Security Hub reports `NO_DATA` for these controls in member accounts.
- **Don't edit a pattern to match more events.** Every control but CloudWatch.4 and CloudWatch.13 fails unless the pattern is exact. Add a second metric filter with your own pattern.
- **The alarm says only that something matched,** not what, or in which account. The example puts the pattern in the alarm's [description](https://github.com/laazyj/composureCDK/blob/main/packages/logs/README.md#alarms), so whoever gets the email can search the log group for the event. To name the account in the alarm, give the filter an account dimension, such as `$.recipientAccountId`, and add an alarm for each account. AWS only lets a dimension use a field the pattern names, so add `&& ($.recipientAccountId = "*")` to a pattern of your own. Each account is then [billed as a custom metric](https://github.com/laazyj/composureCDK/blob/main/packages/logs/README.md#dimensions).

### Other IAM changes

`iamPolicyChanges` matches changes to policies only. `IAM_IDENTITY_CHANGES_FILTER_PATTERN` matches the changes to who can get in: roles and their trust policies, users, access keys, console passwords and identity providers. It also matches `SetDefaultPolicyVersion`, which changes the version of a policy that applies. The two have no event in common, so for alerts on both, use a metric filter for each.

This list is ours, not one AWS prescribes, and no Security Hub control checks for it. It leaves out rarer changes, such as SSH keys and service-specific credentials, because it is close to the 1,024 characters a pattern can have. That also leaves no room for it in an alarm's description, so describe it in words there. The list can change between releases, as IAM adds actions.
