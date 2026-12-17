# @composurecdk/cloudformation

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

CloudFormation builders for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

This package provides a fluent builder for CloudFormation Stacks, which is a stack source for `@composurecdk/core`'s stack strategies, and a post-build hook for creating CloudFormation outputs from composed systems.

## Stack Builder

```ts
import { createStackBuilder } from "@composurecdk/cloudformation";

const { stack } = createStackBuilder()
  .description("Network infrastructure")
  .terminationProtection(true)
  .build(app, "NetworkStack");
```

Every [StackProps](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.StackProps.html) property is available as a fluent setter on the builder.

### Tags

Add tags that propagate to all resources within the stack:

```ts
const { stack } = createStackBuilder()
  .tag("team", "platform")
  .tag("environment", "production")
  .build(app, "ServiceStack");
```

Each tag lands on the Stack itself as well as on the resources inside it, and
does so whether or not `@aws-cdk/core:explicitStackTags` is set. That flag makes
CDK's `Tags.of(...).add(...)` skip the Stack, which would otherwise leave the
stack-level tag that cost allocation and tag-based governance key on silently
missing. The same guarantee holds for `tags()` applied via `afterBuild`,
including when a stack strategy — not the caller — created the Stack.

#### Tagging a stack the app built

For a stack no builder can make, such as a deployment framework's own `Stack`
subclass, `tagStack(stack, t)` tags it as `createStackBuilder().tags(t)` would.
`Tags.of(stack).add(...)` would leave the stack itself untagged under
`explicitStackTags`.

```ts
import { tagStack } from "@composurecdk/cloudformation";

const stack = new FrameworkStack(app, "Api", { env });
tagStack(stack, { app: "MyApp" }); // the stack, and each resource in it
```

### Variants and snapshots with `.copy()`

`.copy()` returns an independent builder with the same configured state. Use it to derive variants from a shared base, or to snapshot a builder before handing it to a stack strategy that may be invoked after further mutations:

```ts
const baseStack = createStackBuilder().tag("team", "platform");

const { stack: us } = baseStack.copy().description("US region").build(app, "UsStack");
const { stack: eu } = baseStack.copy().description("EU region").build(app, "EuStack");
```

## Using with stack strategies

A stack builder is a stack source for `withStacks`, and for the `singleStack` and `groupedStacks` strategies in [`@composurecdk/core`](https://github.com/laazyj/composureCDK/blob/main/packages/core/README.md#stack-routing): each builds it under its `at()` pin, or else an id it derives. See [Stack management](https://github.com/laazyj/composureCDK/blob/main/docs/stack-management.md) for when to use which.

```ts
import { compose, groupedStacks } from "@composurecdk/core";
import { createStackBuilder } from "@composurecdk/cloudformation";

const base = createStackBuilder().tag("team", "platform");

compose({ site, cdn, cert }, { ... })
  .withStackStrategy(
    groupedStacks(
      {
        site: base.copy().env({ account, region: "eu-west-2" }),
        edge: base.copy().env({ account, region: "us-east-1" }),
      },
      { site: "site", cdn: "site", cert: "edge" },
    ),
  )
  .build(app, "Website");
```

Pass `builder.copy()` when the original may be changed after hand-off: the strategy builds it when the system builds.

## outputs

A post-build hook that creates CloudFormation stack outputs from a composed system's build results. Output values can be concrete strings or `Ref`s that resolve against the system's results.

```ts
import { compose, ref } from "@composurecdk/core";
import { outputs } from "@composurecdk/cloudformation";

compose(
  { site: createBucketBuilder(), cdn: createDistributionBuilder() },
  { site: [], cdn: ["site"] },
)
  .afterBuild(
    outputs({
      DistributionUrl: {
        value: ref("cdn", (r) => `https://${r.distribution.distributionDomainName}`),
        description: "CloudFront distribution URL",
      },
      BucketName: {
        value: ref("site", (r) => r.bucket.bucketName),
        description: "S3 bucket name for site content",
      },
    }),
  )
  .build(stack, "StaticWebsite");
```

## overrideLogicalIds

A combinator that pins the CloudFormation logical IDs of resources a component creates. When a deployed resource changes which construct creates it, its logical ID changes, and CloudFormation replaces it. That happens when a builder option takes over a resource you created yourself, or when a resource moves from one builder to another. See [ADR-0024](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0024-pin-logical-ids-at-composition.md).

Pin only a resource whose replacement would do harm ([PATH-3](https://github.com/laazyj/composureCDK/blob/main/docs/guide/principles.md#path-3-when-a-resource-has-to-move-keep-its-id-or-plan-its-replacement)). Let the rest be replaced, such as unnamed functions and execution roles, and alarms with default names: those are derived from the construct path, so a move renames them. A replacement does harm when:

- **It would fail.** The resource has a fixed name or a value that must be unique, such as a DNS record, a custom domain, or most resources given an explicit physical name. CloudFormation creates the replacement before deleting the original, and the duplicate is rejected.
- **It would be deleted silently.** Its name doesn't change with its logical ID, and the service takes the name over instead of rejecting it, as CloudWatch does with an alarm you named yourself. Deleting the original then deletes the resource.
- **It holds data**, such as a table, a bucket, a stream or a KMS key. The replacement starts empty.
- **Something outside the stack depends on it**, by its ID, ARN or endpoint: another account, a client, a partner's configuration.

Here an app first declared each DNS record as a component of its own, then moved its records into one [`zoneRecords()`](https://github.com/laazyj/composureCDK/blob/main/packages/route53/README.md#zone-dsl) list. The `api` record gets a new parent, and so a new logical ID. Replacing it would fail, because a record with that name and type already exists. The apex record is new, so it needs no pin:

```ts
import { compose, ref } from "@composurecdk/core";
import { overrideLogicalIds } from "@composurecdk/cloudformation";
import { createHostedZoneBuilder, type HostedZoneBuilderResult } from "@composurecdk/route53";
import { A, APEX, zoneRecords } from "@composurecdk/route53/zone";

compose(
  {
    zone: createHostedZoneBuilder().zoneName("example.com"),
    records: overrideLogicalIds(
      zoneRecords([A(APEX, "203.0.113.10"), A("api", "203.0.113.20")]).zone(
        ref<HostedZoneBuilderResult>("zone").get("hostedZone"),
      ),
      // Deployed when "api" was a createARecordBuilder() component of its own.
      (r) => ({ DNSapi5AFFEF69: r.a.api.record }),
    ),
  },
  { zone: [], records: ["zone"] },
).build(stack, "DNS");
```

The selector reads the component's build result and maps each deployed logical ID to a construct. Each construct is pinned through CDK's `overrideLogicalId`: the construct itself if it is a `CfnResource`, or else its `node.defaultChild`. Each ID is checked with [`constraints.validate.logicalId`](https://github.com/laazyj/composureCDK/blob/main/docs/constraints.md).

- **Prefer [`at()`](https://github.com/laazyj/composureCDK/blob/main/docs/architecture.md#pinning-a-components-construct-id-with-at) when a whole component moved.** It keeps the construct path, so everything derived from the path keeps its value too, such as default alarm names. `overrideLogicalIds` keeps logical IDs only. An `at()` pin on the component is kept, inside `overrideLogicalIds` or outside it.
- **Find the old IDs with `cdk diff`.** A resource shown as removed and added again is being replaced, and its old logical ID is the one removed.
- **Say where each ID came from, and test it.** The IDs are hashes, so add a comment naming the deployment that created them, and a test that asserts the template still has them.
- **It throws for a construct that existed before the component built.** That is a resource the component was passed, and pinning it would move another component's resource.

## templateTextPolicy

CloudFormation stores template text as ASCII. An em-dash, a curly quote or an ellipsis is **silently transliterated to `?` at deploy time** — no error, no `CREATE_FAILED`. The deployed template simply stops matching the synthesised one, so `cdk diff` reports a change on every run afterwards, forever, on a stack nobody touched. The only way out is to notice the character and strip it by hand.

`templateTextPolicy` is a [Policy](https://github.com/laazyj/composureCDK/blob/main/docs/architecture.md#policies) that finds those characters at synth time instead.

```ts
import { templateTextPolicy } from "@composurecdk/cloudformation";

templateTextPolicy(app); // fail synth on anything CloudFormation would rewrite
```

### Modes

| `onViolation`         | Behaviour                                                                                         | Use it when                                                |
| --------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `"throw"` _(default)_ | Fails synth, naming the construct path, the field and the offending character.                    | You want the text fixed at the source.                     |
| `"sanitize"`          | Rewrites the value so the synthesised template matches what CloudFormation stores. Nothing fails. | A large existing estate you cannot chase string by string. |
| `"warn"`              | Annotates every violation and carries on.                                                         | Adoption: run it, fix the list, then switch to `"throw"`.  |

`sanitize` replaces per character, not per run — `“value”` becomes `"value"`, not a single `-`. Common typographic characters map to readable ASCII; anything else becomes `?`, which is what CloudFormation would have stored anyway. Override with `replace`:

```ts
templateTextPolicy(app, {
  onViolation: "sanitize",
  replace: (char) => (char === "€" ? "EUR" : transliterate(char)),
});
```

One field is not cosmetic: `AWS::CloudFront::Function`'s `functionCode` is executable source, so a `?` substituted into a string literal there is a behaviour change rather than a tidier template. Use `"throw"` or `"warn"` for an estate with CloudFront Functions.

### Why it is opt-in

Enforcing this inside every builder would turn a working — if diff-noisy — deployment into a synth failure for anyone who has been living with the transliteration. Installing the policy is how you say you would rather know. Constraints whose violation fails the _deploy_ rather than merely the diff, such as an EC2 `GroupDescription`, stay enforced at the builder regardless ([ADR-0010](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0010-aws-property-constraints.md)).

An Aspect also reaches further than a builder can. A per-builder validator only covers fields someone remembered to wire one into — which is exactly how the stack-level `Description` slipped through, since `StackBuilder` passes `description` straight to `StackProps`. The Aspect walks the whole construct tree, so for the resource types it knows about it also catches constructs this library never built: raw L1s and other libraries' L2s alike.

### What it checks

The stack's own `Description`, every `CfnOutput` / `CfnParameter` description, and these resource properties:

| Resource type                                                                             | Property                                 |
| ----------------------------------------------------------------------------------------- | ---------------------------------------- |
| `AWS::CloudFront::Distribution`                                                           | `distributionConfig.comment`             |
| `AWS::CloudFront::Function`                                                               | `functionCode`, `functionConfig.comment` |
| `AWS::CloudFront::KeyValueStore`                                                          | `comment`                                |
| `AWS::CloudFront::ResponseHeadersPolicy`                                                  | `responseHeadersPolicyConfig.comment`    |
| `AWS::CloudWatch::Alarm`, `AWS::CloudWatch::CompositeAlarm`                               | `alarmDescription`                       |
| `AWS::Lambda::Function`, `AWS::Events::Rule`, `AWS::IAM::Role`, `AWS::IAM::ManagedPolicy` | `description`                            |
| `AWS::ApiGateway::RestApi`, `AWS::ApiGateway::Stage`, `AWS::ApiGateway::Deployment`       | `description`                            |
| `AWS::ApiGateway::UsagePlan`, `AWS::ApiGateway::ApiKey`                                   | `description`                            |
| `AWS::Neptune::DBClusterParameterGroup`, `AWS::Neptune::DBParameterGroup`                 | `description`                            |
| `AWS::Organizations::Policy`                                                              | `description`                            |
| `AWS::EC2::SecurityGroup`                                                                 | `groupDescription`                       |
| `AWS::SNS::Topic`                                                                         | `displayName`                            |
| `AWS::Route53::HostedZone`                                                                | `hostedZoneConfig.comment`               |
| `AWS::WAFv2::WebACL`                                                                      | `description`                            |

`functionCode` is the odd one out: a whole JavaScript body rather than a line of prose. It is in the list because it is usually the largest block of free text in a template, and often the only one built from external data — a redirect map read at synth carries whatever was pasted into it. The cost is a wider blast radius than another `description`: a legitimately non-ASCII string literal in a function — a `€` in a redirect target, a non-Latin `Location` header — becomes a synth failure rather than a silent bad deploy. Run `"warn"` first if that might be you.

That is a seed list, not the whole of CloudFormation — several hundred resource types declare a free-text property. Add the ones you use:

```ts
templateTextPolicy(app, { fields: { "AWS::Custom::Widget": ["notes"] } });
```

Keys are CloudFormation resource types; values are **CDK L1 property names** (camelCase — `alarmDescription`, not `AlarmDescription`). A dot-separated path reaches a field inside an object-valued property: `"distributionConfig.comment"`. In `sanitize` mode the policy copies each object on that path rather than editing it, so an object you passed to several resources is not changed under the others. `fields` is merged over the built-in registry, never replacing it, so a built-in entry cannot be narrowed away from config.

### What it does not cover

- Values that resolve to a CloudFormation intrinsic (`Ref`, `Fn::ImportValue`) — the text is not knowable at synth. A `Lazy` that resolves to a plain string **is** checked.
- Values written through `addPropertyOverride`, or set on a bare `CfnResource`'s `properties`. Both bypass the typed L1 accessor the policy reads.
- A nested field whose container is a token — a `Lazy` or intrinsic standing in for the whole `*Config` object — or sits inside an array. The policy steps only through plain objects.
- CloudFront's other `*Config` comments (cache, origin request and response headers policies, origin access identities). The table lists the CloudFront resources this library's builders create; add the others with a nested path.
- Resource types and properties not in the table above, until you add them. A property name that does not match an L1 accessor is skipped silently — the same outcome as not listing it.

To check a single value directly rather than a whole tree, use `constraints.validate.templateText` / `constraints.sanitize.templateText` ([catalogue](https://github.com/laazyj/composureCDK/blob/main/docs/constraints.md)).

## tagPolicy

`.tag()`, `.tags()` and the `tags()` hook validate the tags they are given, but nothing checks a tag set any other way: `Tags.of(...).add(...)`, an L1's `tags` prop, a third-party construct's own tags. A tag a library derives from construct paths is the hardest case, as its length depends on how deeply the consumer nests the library, not on anything the library controls. AWS rejects a bad tag at deploy, when the resource is created, far from the change that caused it.

`tagPolicy` is a [Policy](https://github.com/laazyj/composureCDK/blob/main/docs/architecture.md#policies) that checks every tag in the tree at synth instead, against the rules `validateTag` applies: a key of at most 128 characters that does not start with `aws:`, a value of at most 256, and the AWS tag character set.

```ts
import { tagPolicy } from "@composurecdk/cloudformation";

tagPolicy(app); // fail synth on any tag AWS would reject
```

| `onViolation`         | Behaviour                                                                    | Use it when                                               |
| --------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------- |
| `"throw"` _(default)_ | Fails synth, listing every violation with its construct path, key and limit. | You want tags fixed at the source.                        |
| `"warn"`              | Annotates every violation and carries on.                                    | Adoption: run it, fix the list, then switch to `"throw"`. |

There is no `sanitize` mode: shortening or rewriting a tag can make two values collide, and a tag is usually read by something outside the template — a cost report, an IAM condition, a test runner.

It checks the tags each construct will synthesise with: every taggable resource, through `ITaggable` or `ITaggableV2`, and each Stack's own tags. The check runs as construct validation, after every Aspect — CDK's `Tags` is one — has run, so it sees the final tags whatever set them and at whatever priority. A tag whose key or value resolves to a CloudFormation intrinsic, such as a nested stack's name, is skipped: its text is not known at synth. A `Lazy` that resolves to a plain string is checked.

It does not cover:

- An L1 `tags` prop given as one token, rather than a list of tags.
- Tags written with `addPropertyOverride`, or in a bare `CfnResource`'s `properties`.
- Rules stricter than the general ones that a single service applies.
- A nested `Stage`, which Aspects do not reach. Call `tagPolicy` on it as well.

## stackNameSegments

`stackNameSegments(scope)` returns the synth-time-literal segments that identify `scope`'s stack, for building a stack-scoped default physical name. For a top-level stack it is `[stackName]`. Inside a `NestedStack`, whose own `stackName` is a token CloudFormation fills in at deploy time, it is the top-level stack's name followed by each nested stack's construct id — `["Parent", "Dns"]` — so the name stays readable in the template and can be validated at synth time. Join the segments as the target name format requires.

```ts
import { stackNameSegments } from "@composurecdk/cloudformation";

const name = `/aws/lambda/${stackNameSegments(scope).join("/")}-my-function`;
```

## Constraints for builder authors

Some property strings, such as a non-ASCII security group description, pass `cdk synth` and are rejected only at deploy. A constraint records one property's allowed characters and length limits as data, so your builder can fail at synth instead, with an error that names the allowed characters and links the AWS doc. Every package's [`constraints`](https://github.com/laazyj/composureCDK/blob/main/docs/constraints.md) namespace is built on it; [ADR-0010](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0010-aws-property-constraints.md) explains the design.

Declare the constraint once, next to the builder that enforces it, and keep it module-private. `charSets` holds character classes shared across AWS properties; append your property's own characters.

```ts
import {
  charSets,
  type ConstraintNamespace,
  stringConstraint,
  validateString,
} from "@composurecdk/cloudformation";

const WIDGET_NAME = stringConstraint({
  name: "Widget Name",
  charClass: `${charSets.ALNUM}${charSets.AWS_NAME_PUNCT}`,
  maxLength: 128,
  allowed: "ASCII letters, digits, spaces and _./:+=@#()-",
  source: "https://docs.aws.amazon.com/…",
});

export const constraints = {
  validate: { widgetName: (raw: string) => validateString(raw, WIDGET_NAME) },
  sanitize: {},
} satisfies ConstraintNamespace;
```

Call `constraints.validate.widgetName(this.props.name)` from your builder's `build()`. Typing the object with `satisfies ConstraintNamespace` gives consumers the same call shape in every package.

- **`validateString`** throws, for values the author wrote and can fix. **`sanitizeString`** returns a legal copy, for values the author does not control: it replaces runs of disallowed characters (with `-` by default) and truncates to `maxLength`. Both skip a value holding an unresolved CDK token.
- **`name` and `source` appear in every error, and `allowed` in every character-set error**, so give each a real value. The [`composurecdk/constraint-metadata-required`](https://github.com/laazyj/composureCDK/blob/main/packages/eslint-plugin/docs/rules/constraint-metadata-required.md) lint rule, in its `recommended` preset, catches empty ones.

## Examples

- [MultiStackApp](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/multi-stack-app.ts) — REST API + Lambda split across stacks via `.withStacks()`
- [StaticWebsiteStack](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/static-website/app.ts) — CloudFormation outputs with `afterBuild` and `outputs`
