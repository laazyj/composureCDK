# @composurecdk/cloudfront

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

CloudFront builders for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

This package provides a fluent builder for CloudFront distributions with secure, AWS-recommended defaults, and builders for the resources around one: its alarms in `us-east-1`, its standard logging (v2) delivery, KeyValueStores for its functions, and response headers policies to share between distributions. It wraps the CDK [Distribution](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_cloudfront.Distribution.html) construct — refer to the CDK documentation for the full set of configurable properties.

## Distribution Builder

```ts
import { createDistributionBuilder } from "@composurecdk/cloudfront";
import { S3BucketOrigin } from "aws-cdk-lib/aws-cloudfront-origins";

const cdn = createDistributionBuilder()
  .origin(S3BucketOrigin.withOriginAccessControl(bucket))
  .comment("My website CDN")
  .build(stack, "CDN");
```

Every [DistributionProps](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_cloudfront.DistributionProps.html) property (except `defaultBehavior.origin`) is available as a fluent setter on the builder. The origin is set via the dedicated `.origin()` method, which supports `Ref` for cross-component wiring.

### Cross-component wiring

The `origin` method accepts a `Ref` for use in composed systems:

```ts
import { compose, ref } from "@composurecdk/core";
import type { BucketBuilderResult } from "@composurecdk/s3";

const cdn = createDistributionBuilder().origin(
  ref("site", (r: BucketBuilderResult) => S3BucketOrigin.withOriginAccessControl(r.bucket)),
);

compose({ site: createBucketBuilder(), cdn }, { site: [], cdn: ["site"] }).build(stack, "Website");
```

`.certificate(...)` takes a `Ref` the same way, so an [`@composurecdk/acm`](https://github.com/laazyj/composureCDK/blob/main/packages/acm/README.md) certificate (issued in `us-east-1`) can be a component of the same system. Its inner type is read from CDK's own `DistributionProps.certificate` rather than pinned to `ICertificate`, so it accepts whatever the `aws-cdk-lib` you have installed accepts — including the broader [`acm.ICertificateRef`](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_certificatemanager.ICertificateRef.html) where CDK has widened the prop.

`.webAclId(...)` takes a `Ref` too, so an [`@composurecdk/wafv2`](https://github.com/laazyj/composureCDK/blob/main/packages/wafv2/README.md) web ACL with scope `CLOUDFRONT` (created in `us-east-1`) can protect the distribution from the same system:

```ts
compose(
  {
    waf: createWebAclBuilder().scope("CLOUDFRONT"),
    cdn: createDistributionBuilder()
      .origin(/* … */)
      .webAclId(ref("waf", (r: WebAclBuilderResult) => r.webAcl.attrArn)),
  },
  { waf: [], cdn: ["waf"] },
).build(usEast1Stack, "Website");
```

A behavior's `responseHeadersPolicy` takes a `Ref` as well, so a response headers policy can be shared between distributions; see [A response headers policy as a component](#a-response-headers-policy-as-a-component).

## Secure Defaults

`createDistributionBuilder` applies the following defaults. Each can be overridden via the builder's fluent API.

| Property                                | Default               | Rationale                                                                                                                                                                                             |
| --------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accessLogs`                            | depends on the region | Auto-creates an S3 logging bucket for the access log audit trail: standard logging (v2), without ACLs, in `us-east-1`; legacy logging under `logs/` elsewhere. See [Access logging](#access-logging). |
| `priceClass`                            | `PRICE_CLASS_100`     | North America and Europe edge locations — sufficient and cost-effective.                                                                                                                              |
| `httpVersion`                           | `HTTP2_AND_3`         | Enables HTTP/2 and HTTP/3 (QUIC) for improved performance.                                                                                                                                            |
| `defaultRootObject`                     | `"index.html"`        | Standard for static website hosting.                                                                                                                                                                  |
| `minimumProtocolVersion`                | `TLS_V1_2_2021`       | Requires TLS 1.2+. Applied only with a custom `certificate`; see below.                                                                                                                               |
| `defaultBehavior.viewerProtocolPolicy`  | `REDIRECT_TO_HTTPS`   | Ensures all viewer traffic is encrypted in transit.                                                                                                                                                   |
| `defaultBehavior.responseHeadersPolicy` | `SECURITY_HEADERS`    | Applies managed security headers (HSTS, X-Content-Type-Options, etc.). See [Extending the security headers](#extending-the-security-headers).                                                         |

A TLS floor needs a custom domain and certificate: the default `*.cloudfront.net` certificate's security policy is fixed, so without `.certificate(...)` the `minimumProtocolVersion` default is not applied (CDK would ignore it and warn). A `minimumProtocolVersion` you set yourself is always passed through.

Path behaviors added with `.behavior(pathPattern, config)` get the same `viewerProtocolPolicy` and `responseHeadersPolicy` defaults, exported as `BEHAVIOR_DEFAULTS`; override either per behavior.

These defaults are guided by the [AWS Well-Architected Security Pillar](https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/protecting-data-in-transit.html).

The defaults are exported as `DISTRIBUTION_DEFAULTS` for visibility and testing:

```ts
import { DISTRIBUTION_DEFAULTS } from "@composurecdk/cloudfront";
```

### Overriding defaults

```ts
import { PriceClass, ViewerProtocolPolicy } from "aws-cdk-lib/aws-cloudfront";

const cdn = createDistributionBuilder()
  .origin(myOrigin)
  .priceClass(PriceClass.PRICE_CLASS_ALL)
  .accessLogs(false)
  .defaultBehavior({ viewerProtocolPolicy: ViewerProtocolPolicy.ALLOW_ALL })
  .build(stack, "CDN");
```

### Extending the security headers

`SECURITY_HEADERS` is CloudFront's managed `SecurityHeadersPolicy`. A managed policy is only an ID: a behavior can attach it, but nothing can add a header to it. To add one, set `.responseHeaders(...)` rather than replacing the policy and restating its headers:

```ts
createDistributionBuilder()
  .origin(siteOrigin)
  .errorResponses([{ httpStatus: 404, responseHttpStatus: 404, responsePagePath: "/404.html" }])
  .responseHeaders((h) => h.customHeader("Cache-Control", "public, max-age=0, must-revalidate"));
```

The callback receives a response headers policy builder that starts from the managed policy's headers. The distribution builder builds one custom policy from it, with construct id `` `${id}ResponseHeaders` ``, and returns it as `responseHeadersPolicy` on the build result. It attaches the policy to the default behavior and to every path behavior that does not set its own `responseHeadersPolicy`. A behavior's own policy always wins.

- **`.customHeader(header, value, override = false)`** adds a header. With `override: false`, a header of the same name from the origin wins. Either way, a viewer-response function runs after the policy, so it can still overwrite the header.
- **`.securityHeadersBehavior({...})`** changes the security headers one header at a time. A header given replaces that header's default whole, `false` drops it, and the rest keep their defaults:

  ```ts
  .responseHeaders((h) =>
    h.securityHeadersBehavior({
      strictTransportSecurity: {
        accessControlMaxAge: Duration.days(730),
        includeSubdomains: true,
        preload: true,
        override: true,
      },
      xssProtection: false,
    }),
  )
  ```

- The other [`ResponseHeadersPolicyProps`](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_cloudfront.ResponseHeadersPolicyProps.html), such as `comment`, `corsBehavior` and `removeHeaders`, are setters as usual.

**CloudFront does not run viewer-response functions on error responses.** It skips them when the origin returns a status of 400 or higher, and so for custom error pages too ([Restrictions on all edge functions](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/edge-function-restrictions-all.html#function-restrictions-status-codes)). A header that an error response needs, such as the `Cache-Control` of a 404 page, has to come from the response headers policy, which applies to every response.

**Custom policies count against a quota of 20 per account**; managed ones do not ([CloudFront quotas](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html#limits-policies)). So `responseHeaders` is unset by default, and then every behavior attaches the managed policy and no custom policy is created. With it set, nothing is built if every behavior sets its own policy, or opts out with `responseHeadersPolicy: undefined`. A policy may hold 10 custom headers by default; above that the builder warns at synth, with the id `RESPONSE_HEADERS_QUOTA_WARNING_ID` to acknowledge if your quota has been raised.

#### A response headers policy as a component

`createResponseHeadersPolicyBuilder()` is the builder `responseHeaders` hands its callback, as a component of its own: the same defaults, the same `.customHeader(...)` and the same header-by-header `.securityHeadersBehavior({...})`. A behavior's `responseHeadersPolicy` takes a `Ref` to it, on `.defaultBehavior({...})` and on `.behavior(pathPattern, {...})` alike, so one policy can serve several distributions:

```ts
import { compose, ref } from "@composurecdk/core";
import {
  createDistributionBuilder,
  createResponseHeadersPolicyBuilder,
  type ResponseHeadersPolicyBuilderResult,
} from "@composurecdk/cloudfront";

const headers = ref("headers", (r: ResponseHeadersPolicyBuilderResult) => r.responseHeadersPolicy);

compose(
  {
    headers: createResponseHeadersPolicyBuilder().customHeader(
      "Cache-Control",
      "public, max-age=0, must-revalidate",
    ),
    siteA: createDistributionBuilder()
      .origin(originA)
      .defaultBehavior({ responseHeadersPolicy: headers }),
    siteB: createDistributionBuilder()
      .origin(originB)
      .defaultBehavior({ responseHeadersPolicy: headers }),
  },
  { headers: [], siteA: ["headers"], siteB: ["headers"] },
).build(stack, "Sites");
```

One policy can be attached to up to 100 distributions, while each distribution's `responseHeaders` builds a policy of its own against the quota of 20. So:

- **One distribution, the same headers on every behavior:** use `responseHeaders`. It needs no wiring, and it builds nothing when every behavior has its own policy.
- **Several distributions with the same headers**, such as several sites, or several environments in one account: build the policy once with `createResponseHeadersPolicyBuilder()` and pass each behavior a `ref` to it.
- **One path behavior with different headers:** build a second policy with `createResponseHeadersPolicyBuilder()`, and give that behavior a `ref` to it. A behavior given a `ref` has its own policy, so `responseHeaders`, if set, still applies to the others.

Outside a composed system, a behavior's `responseHeadersPolicy` also takes a concrete policy. To build one by hand, start it from `SECURITY_HEADERS_BEHAVIOR`, the managed policy's headers as data, rather than copying them:

```ts
import { SECURITY_HEADERS_BEHAVIOR } from "@composurecdk/cloudfront";
import { ResponseHeadersPolicy } from "aws-cdk-lib/aws-cloudfront";

const apiHeaders = new ResponseHeadersPolicy(stack, "ApiHeaders", {
  securityHeadersBehavior: SECURITY_HEADERS_BEHAVIOR,
  customHeadersBehavior: {
    customHeaders: [{ header: "Cache-Control", value: "no-store", override: true }],
  },
});
```

`SECURITY_HEADERS_BEHAVIOR` is a copy, so it would not follow AWS if the managed policy changed. A scheduled CI job compares it with the live policy ([docs/ci.md](https://github.com/laazyj/composureCDK/blob/main/docs/ci.md#security-headers-drift)).

### Access logging

CloudFront access logging is configured through a single `.accessLogs(config)` setting. Its default depends on the region of the distribution's stack:

- **`us-east-1`:** [standard logging (v2)](#standard-logging-v2), `{ v2: {} }`. The builder creates the delivery and a logging bucket with ACLs disabled.
- **Any other region, or an env-agnostic stack:** CloudFront's **legacy** standard logging, `{ prefix: "logs/" }`. The builder creates a dedicated logging bucket (`@composurecdk/s3`'s `createAccessLogsBucketBuilder()`, with `BUCKET_OWNER_PREFERRED` object ownership) and writes logs under `logs/`. In a known region other than `us-east-1`, it adds an info message on how to get v2 there ([Distributions outside `us-east-1`](#distributions-outside-us-east-1)); setting `.accessLogs()` yourself silences it.

v2 is the default only where its delivery can be built beside the distribution: CloudWatch Logs accepts it only in `us-east-1` ([Region](#region)). The default is chosen from the stack's own region, never from `CDK_DEFAULT_REGION`, so an app synthesises the same template whoever runs it.

Either way, the created bucket is returned in the build result:

```ts
const result = createDistributionBuilder().origin(myOrigin).build(stack, "CDN");

result.distribution; // Distribution
result.accessLogsBucket; // Bucket | undefined
```

> [!IMPORTANT]
> Legacy logging writes through bucket ACLs, so its bucket must have ACLs enabled. Where a guardrail requires `BucketOwnerEnforced` on every bucket, use [standard logging (v2)](#standard-logging-v2) instead.

`.accessLogs(config)` accepts `false` to disable access logging, `{ v2: {...} }` for [standard logging (v2)](#standard-logging-v2), or an object describing how to handle legacy logs:

```ts
import { Duration } from "aws-cdk-lib";

// Disable access logging entirely
createDistributionBuilder().origin(myOrigin).accessLogs(false);

// Auto-create a logging bucket with a custom prefix
createDistributionBuilder().origin(myOrigin).accessLogs({ prefix: "cdn/" });

// Include cookies in the logs
createDistributionBuilder().origin(myOrigin).accessLogs({ includeCookies: true });

// Auto-create and customize the logging sub-builder
createDistributionBuilder()
  .origin(myOrigin)
  .accessLogs({
    configure: (sub) => sub.lifecycleRules([{ id: "ShortLogs", expiration: Duration.days(180) }]),
  });

// Bring your own destination bucket
createDistributionBuilder().origin(myOrigin).accessLogs({ destination: myBucket });

// Bring your own destination with a prefix and cookies
createDistributionBuilder()
  .origin(myOrigin)
  .accessLogs({ destination: myBucket, prefix: "cdn/", includeCookies: true });
```

`destination` and `configure` cannot be combined — the destination bucket is user-managed and is not built by this builder.

The `configure` callback receives the build context, so anything `IBucketBuilder` accepts as a `Resolvable` can be a `ref` to a sibling — an `@composurecdk/kms` key for `encryptionKey`, for instance. Declare that component as a dependency of the distribution.

The config object replaces the default wholesale rather than merging with it. For example, `.accessLogs({ includeCookies: true })` does **not** preserve the default `prefix: "logs/"` — restate any default you want to keep.

The auto-created logging bucket uses `DEFAULT_ACCESS_LOG_BUCKET_LIFECYCLE_RULES` from `@composurecdk/s3`: access log objects expire after 2 years (matching the default `LogGroup` retention so the audit window is consistent across log destinations). Like every bucket from `@composurecdk/s3`, it also [aborts incomplete multipart uploads](https://github.com/laazyj/composureCDK/blob/main/packages/s3/README.md#lifecycle-rules). CloudFront never deletes its own logs, so this lifecycle is the only thing that bounds the bucket's growth.

### Standard logging (v2)

`.accessLogs({ v2: {...} })` uses CloudFront's [standard logging (v2)](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/standard-logging.html), which delivers through CloudWatch Logs vended-log delivery (`AWS::Logs::DeliverySource`, `AWS::Logs::DeliveryDestination` and `AWS::Logs::Delivery`). Its S3 destination is granted through the bucket policy, so the bucket keeps ACLs disabled.

The delivery is built by `createCloudFrontLogDeliveryBuilder()`: with `{ v2 }`, the distribution builder builds it and `configure` customizes it; for a stack outside `us-east-1`, build it yourself ([Distributions outside `us-east-1`](#distributions-outside-us-east-1)). Its options are listed below; `includeCookies` sits beside `configure` because it is a setting on the distribution.

```ts
// Auto-create an ACL-free bucket (the default destination)
createDistributionBuilder().origin(myOrigin).accessLogs({ v2: {} });

// Customize the bucket, the key prefix and the delivery
createDistributionBuilder()
  .origin(myOrigin)
  .accessLogs({
    v2: {
      configure: (d) =>
        d
          .destination({
            s3: {
              prefix: "cdn",
              configure: (sub) =>
                sub.lifecycleRules([{ id: "ShortLogs", expiration: Duration.days(180) }]),
            },
          })
          .outputFormat("parquet"),
      includeCookies: true,
    },
  });

// Bring your own bucket (any region) or a log group (us-east-1)
createDistributionBuilder()
  .origin(myOrigin)
  .accessLogs({ v2: { configure: (d) => d.destination({ s3: { bucket: myBucket } }) } });

// Deliver to a delivery destination you manage: Firehose, cross-account, …
createDistributionBuilder()
  .origin(myOrigin)
  .accessLogs({
    v2: { configure: (d) => d.destination({ deliveryDestinationArn: myDestinationArn }) },
  });
```

In a composed system, the destination can be a sibling component, passed by `ref`. Declare it as a dependency of the distribution:

```ts
compose(
  {
    // A bucket preset for receiving logs: ACL-free, with no log bucket of its own.
    logs: createAccessLogsBucketBuilder(),
    cdn: createDistributionBuilder()
      .origin(myOrigin)
      .accessLogs({
        v2: {
          configure: (d) =>
            d.destination({ s3: { bucket: ref("logs", (r: BucketBuilderResult) => r.bucket) } }),
        },
      }),
  },
  { logs: [], cdn: ["logs"] },
);
```

A log group from `@composurecdk/logs` plugs in the same way, as `d.destination({ logGroup: ref("logs", (r: LogGroupBuilderResult) => r.logGroup) })`.

The build result's `logDelivery` holds the delivery source, destination and delivery, and `accessLogsBucket` holds the bucket when the builder created one.

The builder's options are only those it needs to know about. The delivery's other settings — the record fields, field delimiter, S3 partitioning suffix and Hive-compatible paths — change nothing the builder creates, so set them on the `CfnDelivery` in `logDelivery.delivery`, which is typed by the aws-cdk-lib you have installed:

```ts
const { logDelivery } = createDistributionBuilder()
  .origin(myOrigin)
  .accessLogs({ v2: {} })
  .build(stack, "CDN");
logDelivery?.delivery.addPropertyOverride("S3SuffixPath", "{DistributionId}/{yyyy}/{MM}/{dd}");
// On aws-cdk-lib 2.167.0 or later, the typed setters work too:
// logDelivery.delivery.recordFields = ["date", "time", "c-ip"];
```

Hive-compatible paths rewrite the suffix path's variables as `key=value` pairs, such as `DistributionId=…/year=…/month=…/day=…`, so without an `S3SuffixPath` they change nothing. And removing `S3EnableHiveCompatiblePath` doesn't turn them off: CloudFormation leaves the delivery at its last value, and the stack drifts. Set it to `false` instead.

| Option                          | Default        | Notes                                                                                                                                                                     |
| ------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.destination()`                | `{ s3: {} }`   | `{ s3 }`, `{ logGroup }` or `{ deliveryDestinationArn }`.                                                                                                                 |
| `.outputFormat()`               | `"w3c"` for S3 | `json`, `plain`, `w3c`, `raw` or `parquet` (S3 only; CloudWatch charges for the conversion), or any format AWS adds later. Changing it replaces the delivery destination. |
| `.s3EnableHiveCompatiblePath()` | `false`        | **Deprecated:** set `S3EnableHiveCompatiblePath` on `logDelivery.delivery` instead. S3 only.                                                                              |
| `includeCookies`                | `false`        | On `{ v2 }`, not the builder. Rendered on the distribution: cookie logging is a distribution-wide setting.                                                                |

#### The auto-created bucket

The bucket is built by `@composurecdk/s3`'s `createAccessLogsBucketBuilder()`, the preset the legacy bucket also starts from, which sets `BUCKET_OWNER_ENFORCED` object ownership explicitly. `s3.configure` customizes it, as `configure` does for legacy logging. It is created at `<id>LogDelivery/Bucket`, beside the delivery resources, not at the legacy `<id>AccessLogs`: a legacy bucket can't be switched to `BucketOwnerEnforced` in place, because CloudFront adds its log-delivery grant to the bucket ACL outside CloudFormation. Moving an existing distribution from legacy to v2 therefore creates a new bucket; see [Switching from legacy logging](#switching-from-legacy-logging).

Without `s3.prefix`, CloudFront writes under `AWSLogs/<account-id>/CloudFront/`. A prefix **replaces** that path rather than preceding it.

#### Permissions

- **S3.** The builder adds a statement to the bucket's policy allowing `delivery.logs.amazonaws.com` to `s3:PutObject` anywhere in the bucket, conditioned on `s3:x-amz-acl: bucket-owner-full-control`, `aws:SourceAccount` and the delivery source's ARN. The conditions, not the path, scope it to this distribution, so changing the prefix or the delivery's settings never narrows it under logs the replaced delivery still holds. It is written into the template on purpose: left out, CloudWatch Logs appends it to the bucket policy itself, and the next deploy of the CDK-managed policy removes it again. If the bucket is encrypted with a customer-managed KMS key, the key policy gets a matching statement; SSE-KMS with an AWS-managed key is not supported by vended-log delivery. For an imported bucket or key, you own those policies.
- **CloudWatch Logs.** A log group defined in your app gets a resource policy statement allowing `logs:CreateLogStream` and `logs:PutLogEvents`. Log group resource policies count against a limit of 10 per account and region.
- **`deliveryDestinationArn`.** You own the destination's permissions and its output format, so `outputFormat` is rejected. A Firehose stream must be in `us-east-1` and tagged `LogDeliveryEnabled: true`.

#### Region

CloudWatch Logs accepts a CloudFront delivery source only in `us-east-1`, so **the stack the delivery is built in must be deployed in `us-east-1`**. With `{ v2 }`, that is the distribution's stack. `build()` throws when the stack's region is a known other region. For an env-agnostic stack it checks `CDK_DEFAULT_REGION`, and warns (`@composurecdk/cloudfront:log-delivery-region`) when that is unset. A log group outside `us-east-1` raises the same warning, since CloudFront documents cross-region delivery for S3 only. An S3 bucket may be in any region.

#### Distributions outside `us-east-1`

When the distribution's stack is in another region, build the delivery in a `us-east-1` stack with `createCloudFrontLogDeliveryBuilder()`, and set `accessLogs({ v2: { external: true } })` on the distribution. `external` builds no delivery and keeps legacy logging off; `includeCookies` still goes beside it, since it is rendered on the distribution. The builder takes the same options as `configure` does.

```ts
import { compose, ref } from "@composurecdk/core";
import {
  createCloudFrontLogDeliveryBuilder,
  createDistributionBuilder,
  type DistributionBuilderResult,
} from "@composurecdk/cloudfront";

compose(
  {
    cdn: createDistributionBuilder()
      .origin(siteOrigin)
      .accessLogs({ v2: { external: true } }),

    cdnLogs: createCloudFrontLogDeliveryBuilder()
      .distribution(ref("cdn", (r: DistributionBuilderResult) => r.distribution))
      .destination({ s3: { prefix: "cdn" } }),
  },
  { cdn: [], cdnLogs: ["cdn"] },
)
  .withStacks({
    cdn: siteStack, // e.g. eu-west-2
    cdnLogs: usEast1Stack, // typically your existing certStack
  })
  .build(app, "App");
```

Set `crossRegionReferences: true` on both stacks, as for the [cross-region alarm builder](#cross-region-alarm-builder). The result is the delivery's `source`, `destination` and `delivery`, and the `bucket` when it auto-created one. That bucket is in `us-east-1`; a bucket you pass in may be in any region.

#### Constraints

- A distribution can have only **one** delivery source, so `{ v2 }` and `createCloudFrontLogDeliveryBuilder()` must not both deliver for it. The source's name is derived from its construct path so it is never replaced; moving the delivery to another path, or between `{ v2 }` and the builder, takes two deploys: one to remove it and one to add it.
- Changing the destination, its prefix or the output format replaces the delivery destination. CloudFormation creates the new one before deleting the old, and the name must be unique in the account, so the destination's name ends in a hash of those settings and changes with them. The delivery is replaced along with it, while the source stays.
- The delivery depends on its destination's constructs (the bucket or log group, with their policies). On stack deletion it is removed first, so a bucket with `autoDeleteObjects` is emptied only once CloudFront has stopped delivering to it.
- S3 bucket names must match `[\w-]`: a bucket name with dots is rejected.
- `accessLogs` takes legacy logging or v2, not both. To run both on one distribution, see [Switching from legacy logging](#switching-from-legacy-logging).

#### Switching from legacy logging

Changing `.accessLogs()` from legacy logging to `{ v2 }` takes one deploy:

- Legacy logging is turned off on the distribution, and the delivery and a new bucket are created. CloudFront's edge locations pick up the change a few minutes after the deploy. The two changes aren't ordered, but by then the delivery exists: in a sandbox test the logs moved to the new bucket at a single request, with none lost or logged twice.
- The legacy bucket leaves the stack but is retained, with its logs, lifecycle rules and bucket policy. It still has CloudFront's ACL grant; delete it yourself once you no longer need its logs.
- `accessLogsBucket` in the build result is now the new bucket. Point anything that reads the logs at it.
- The logs land under a new path (`AWSLogs/<account-id>/CloudFront/` unless you set a prefix).

v2 accepts the legacy field names. To keep legacy's columns for an existing reader, such as an Athena table, set the record fields to them. v2 writes them in the order you give, which CloudFront doesn't document but a sandbox test confirmed. Check a delivered file against the reader before switching it over.

```ts
// Legacy logging's 33 fields, in its order.
const legacyFields =
  "date time x-edge-location sc-bytes c-ip cs-method cs(Host) cs-uri-stem " +
  "sc-status cs(Referer) cs(User-Agent) cs-uri-query cs(Cookie) " +
  "x-edge-result-type x-edge-request-id x-host-header cs-protocol cs-bytes " +
  "time-taken x-forwarded-for ssl-protocol ssl-cipher x-edge-response-result-type " +
  "cs-protocol-version fle-status fle-encrypted-fields c-port time-to-first-byte " +
  "x-edge-detailed-result-type sc-content-type sc-content-len sc-range-start " +
  "sc-range-end";
logDelivery?.delivery.addPropertyOverride("RecordFields", legacyFields.split(" "));
```

To switch with no gap, run both for a while. Keep legacy logging on the distribution builder, and add the v2 delivery with `createCloudFrontLogDeliveryBuilder()`, writing to a different bucket or prefix. Once the new logs check out, change the distribution to `accessLogs({ v2: { external: true } })` and keep the builder. Moving the delivery into `{ v2 }` afterwards takes two deploys (see the constraints above).

### Origin object-expiration guard

An S3 lifecycle rule that expires **current** object versions deletes the very
content the distribution serves. Nothing triggers it — no deployment, no drift —
so the site keeps working until the objects reach the configured age and then
starts returning 404s.

The builder registers a suppressible synth-time warning
(`ORIGIN_OBJECT_EXPIRATION_WARNING_ID`) when a bucket it takes as an origin
carries such a rule:

```ts
createBucketBuilder().lifecycleRules([{ expiration: Duration.days(90) }]);
// DistributionBuilder "cdn": origin bucket "Site/Site/Resource" has lifecycle
// rule "…", which expires current object versions across the whole bucket …
```

The check is deliberately narrow, so it fires only on the unambiguous case:

- **Warns** on an enabled rule with `expiration` or `expirationDate` and no
  `prefix`, `tagFilters`, or object-size filter.
- **Stays quiet** for a rule scoped to a prefix, tag, or size — that is a
  considered act on a known subset, and the guard cannot tell whether the subset
  is served. Scoping an expiry to a prefix that CloudFront does not serve is the
  supported way to age content out of an origin bucket.
- **Stays quiet** for `noncurrentVersionExpiration`, which only ever acts on
  versions already superseded by a newer PUT or a delete marker and so can never
  reach live content. This is what the `@composurecdk/s3` bucket defaults use.
- **Stays quiet** when the relationship is unknowable: an imported origin
  bucket, a bucket in another stack, or a non-S3 origin.

Silence it with
`Annotations.of(stack).acknowledgeWarning(ORIGIN_OBJECT_EXPIRATION_WARNING_ID)`.
The acknowledgement must sit on an **ancestor** of the distribution — the stack
is the natural place — because CDK matches acknowledgements against a node's
ancestor paths, never its own.

L1 property overrides are invisible to the guard:
`cfnBucket.addPropertyOverride("LifecycleConfiguration.Rules", …)` is merged
after Aspects run, so an expiry introduced that way is not seen.

### Listing an S3 origin

Grant the distribution `s3:ListBucket` on its origin so that a missing key returns a 404 rather than a 403. Without it, a 403 error response such as a sign-in redirect also catches missing pages:

```ts
createDistributionBuilder().origin(
  ref("site", (r: BucketBuilderResult) =>
    S3BucketOrigin.withOriginAccessControl(r.bucket, {
      originAccessLevels: [AccessLevel.READ, AccessLevel.LIST],
    }),
  ),
);
```

CDK warns about `AccessLevel.LIST` (`@aws-cdk/aws-cloudfront-origins:listBucketSecurityRisk`) whatever the distribution's settings, because without a `defaultRootObject` a request for `/` returns the bucket listing. The builder acknowledges that warning on its own distribution when `defaultRootObject` is a concrete, non-empty string, which it is by default (`index.html`). If the root object is unset, empty or an unresolved token, the warning stays. The builder decides from its props, so it does not see an L1 override of `DefaultRootObject`.

## Recommended Alarms

The builder creates [AWS-recommended CloudWatch alarms](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html#CloudFront) by default. No alarm actions are configured — access alarms from the build result to add SNS topics or other actions.

| Alarm           | Metric                        | Default threshold | Created when |
| --------------- | ----------------------------- | ----------------- | ------------ |
| `errorRate`     | 5xxErrorRate (Average, 1 min) | > 5 (5%)          | Always       |
| `originLatency` | OriginLatency (p90, 1 min)    | > 5000ms          | Always       |

The `originLatency` alarm requires [additional CloudFront metrics](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/viewing-cloudfront-metrics.html#monitoring-console.distributions-additional) to be enabled on the distribution. With the default `treatMissingData: NOT_BREACHING`, the alarm will not fire when additional metrics are not enabled.

Function-level alarms (FunctionValidationErrors, FunctionExecutionErrors, FunctionThrottles) require per-function dimensions. Use `addAlarm` to add them — see [Custom alarms](#custom-alarms) below.

The defaults are exported as `DISTRIBUTION_ALARM_DEFAULTS` for visibility and testing:

```ts
import { DISTRIBUTION_ALARM_DEFAULTS } from "@composurecdk/cloudfront";
```

### Customizing thresholds

Override individual alarm properties via `recommendedAlarms`. Unspecified fields keep their defaults.

```ts
const cdn = createDistributionBuilder()
  .origin(myOrigin)
  .recommendedAlarms({
    errorRate: { threshold: 2, evaluationPeriods: 3 },
    originLatency: { threshold: 3000 },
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
builder.recommendedAlarms({ errorRate: false });
```

### Custom alarms

Add custom alarms alongside the recommended ones via `addAlarm`. The callback receives an `AlarmDefinitionBuilder` typed to the CloudFront `Distribution`.

For function-level alarms, provide the function name dimension:

```ts
import { Metric } from "aws-cdk-lib/aws-cloudwatch";

const cdn = createDistributionBuilder()
  .origin(myOrigin)
  .addAlarm("functionErrors", (alarm) =>
    alarm
      .metric(
        (dist) =>
          new Metric({
            namespace: "AWS/CloudFront",
            metricName: "FunctionExecutionErrors",
            dimensionsMap: {
              DistributionId: dist.distributionId,
              FunctionName: "MyViewerRequestFn",
              Region: "Global",
            },
            statistic: "Sum",
            period: Duration.minutes(1),
          }),
      )
      .threshold(0)
      .greaterThan()
      .evaluationPeriods(5)
      .datapointsToAlarm(5)
      .description("CloudFront function execution errors detected"),
  );
```

### Reading alarms by key

`DistributionBuilderResult` and `CloudFrontAlarmBuilderResult` type `alarms` by key, so a misspelled key is a compile error rather than `undefined` at synth. A recommended alarm is `Alarm | undefined`, because it can be disabled or belong to a behavior function the distribution does not have. The function alarm keys are typed by pattern: `defaultBehavior` or `behavior<Slug>`, then `ViewerRequest` or `ViewerResponse`, then `ExecutionErrors`, `ValidationErrors` or `Throttles`. To read a custom alarm, name its key with `WithCustomAlarms`, from `@composurecdk/cloudwatch`, and it is typed `Alarm`:

```ts
ref("cdn", (r: DistributionBuilderResult) => r.alarms.errorRate); // Alarm | undefined
ref("cdn", (r: DistributionBuilderResult) => r.alarms.behaviorApiSlashStarViewerRequestThrottles); // Alarm | undefined
ref(
  "cdn",
  (r: WithCustomAlarms<DistributionBuilderResult, "functionErrors">) => r.alarms.functionErrors,
); // Alarm
ref("cdn", (r: DistributionBuilderResult) => r.alarms.errorRat); // compile error
```

The custom keys you name are not checked against the builder's `addAlarm` calls. The result of a builder's own `build()` accepts any key, as `WithCustomAlarms<…, string>`. The recommended keys are exported as `DistributionAlarmKey`.

### Applying alarm actions

Alarms are returned in the build result's `alarms`, keyed by alarm:

```ts
const result = cdn.build(stack, "CDN");

const alertTopic = new Topic(stack, "AlertTopic");
for (const alarm of Object.values(result.alarms)) {
  alarm.addAlarmAction(new SnsAction(alertTopic));
}
```

## KeyValueStore builder

`createKeyValueStoreBuilder` creates a [CloudFront KeyValueStore](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/kvs-with-functions.html), so the store can be a component of the system rather than a construct built outside it. An inline function's `keyValueStore` takes a `Ref` to it:

```ts
import { compose, ref } from "@composurecdk/core";
import {
  createDistributionBuilder,
  createKeyValueStoreBuilder,
  type KeyValueStoreBuilderResult,
} from "@composurecdk/cloudfront";
import { FunctionCode, FunctionEventType, ImportSource } from "aws-cdk-lib/aws-cloudfront";

compose(
  {
    redirects: createKeyValueStoreBuilder().source(ImportSource.fromAsset("redirects.json")),
    cdn: createDistributionBuilder()
      .origin(siteOrigin)
      .defaultBehavior({
        functions: [
          {
            eventType: FunctionEventType.VIEWER_REQUEST,
            code: FunctionCode.fromFile({ filePath: "src/edge/redirect.js" }),
            keyValueStore: ref("redirects", (r: KeyValueStoreBuilderResult) => r.keyValueStore),
          },
        ],
      }),
  },
  { redirects: [], cdn: ["redirects"] },
).build(stack, "Website");
```

A function with a store must use the `cloudfront-js-2.0` runtime, which is the builder's default; the distribution builder throws if you set another. `.source()` takes a `Ref` too, for `ImportSource.fromBucket(...)` on a composed bucket.

The builder sets no defaults and creates no alarms: AWS recommends none for a KeyValueStore.

**CloudFront imports the source only when it creates the store.** CloudFormation does not support updating `ImportSource`, so editing `redirects.json` after the first deploy does not change the store's data. Change the data through the [KeyValueStore API](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/kvs-with-functions-kvp.html), or give the component a new build id so CloudFormation replaces the store with one imported from the new source. A store with an explicit `keyValueStoreName` cannot be replaced that way without also changing its name.

## Cross-region alarm builder

CloudFront emits all metrics to `us-east-1` only. CloudWatch alarms are regional, so alarms created in any other region never fire — they exist but receive no data. When the distribution lives in a stack outside `us-east-1`, use `createCloudFrontAlarmBuilder` to put the alarms in a separate `us-east-1` stack.

The standalone builder reads the distribution's result (including the inline-function entries) and produces the same alarm surface — distribution-level recommended alarms, per-function recommended alarms, and any custom `addAlarm` alarms.

```ts
import { compose, ref } from "@composurecdk/core";
import {
  createDistributionBuilder,
  createCloudFrontAlarmBuilder,
  type DistributionBuilderResult,
} from "@composurecdk/cloudfront";

compose(
  {
    cdn: createDistributionBuilder()
      .origin(siteOrigin)
      .defaultBehavior({
        functions: [{ eventType: FunctionEventType.VIEWER_REQUEST, code }],
      })
      .recommendedAlarms(false), // suppress all alarms in the dist's own stack

    cdnAlarms: createCloudFrontAlarmBuilder()
      .distribution(ref<DistributionBuilderResult>("cdn"))
      .recommendedAlarms({ errorRate: { threshold: 2 } })
      .addAlarm("custom4xx", (a) =>
        a
          .metric(
            () =>
              new Metric({
                namespace: "AWS/CloudFront",
                metricName: "4xxErrorRate",
                statistic: "Average",
              }),
          )
          .threshold(5)
          .greaterThan(),
      ),
  },
  { cdn: [], cdnAlarms: ["cdn"] },
)
  .withStacks({
    cdn: siteStack, // e.g. eu-west-2
    cdnAlarms: usEast1Stack, // typically your existing certStack
  })
  .build(app, "App");
```

Set `crossRegionReferences: true` on both stacks so CDK can export `DistributionId` from the site stack and import it in the alarm stack.

`recommendedAlarms: false` on `createDistributionBuilder` is the master kill switch for both distribution-level and per-function recommended alarms. Custom alarms added via `addAlarm` are unaffected — call `.addAlarm()` on the standalone alarm builder if you want those to live in the us-east-1 stack too.

## Examples

- [StaticWebsiteStack](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/static-website/app.ts) — S3 + CloudFront static website with OAC, error pages, and content deployment
