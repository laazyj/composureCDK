# composurecdk/builder-must-be-tagged

Flags `Builder()` or `IBuilder<…>` imported from `@composurecdk/core` in a library builder, where the tagged equivalents belong.

- **Preset:** `internal` (`error`)

## Why

Tagging is a cross-cutting concern every deployable resource needs, and it is not something each builder should re-invent. `taggedBuilder` / `ITaggedBuilder` from `@composurecdk/cloudformation` wrap the core builder with the shared tagging surface, so a consumer gets the same `.tags(…)` API on every builder in the library rather than on whichever ones remembered.

`@composurecdk/core` stays CDK-agnostic and cannot provide this itself — tagging is a CloudFormation concern, so the tagged wrapper lives one layer up.

## ❌ Incorrect

```ts
import { Builder, type IBuilder } from "@composurecdk/core";

export function createBucketBuilder(): IBuilder<BucketBuilderProps, Bucket> {
  return Builder(BucketBuilderImpl);
}
```

## ✅ Correct

```ts
import { taggedBuilder, type ITaggedBuilder } from "@composurecdk/cloudformation";

export function createBucketBuilder(): ITaggedBuilder<BucketBuilderProps, Bucket> {
  return taggedBuilder(BucketBuilderImpl);
}
```

## Escape hatch

Some CloudFormation resources have no `Tags` property at all — Route53 records, IAM `ManagedPolicy`, SNS `Subscription`. A builder whose build result holds nothing but those cannot be tagged, so disable the rule on the line and name the resource, keeping the exception visible in review. Judge by everything on the result, not just its main resource: `.tag()` reaches every construct there, a log group beside an untaggable resource included.

```ts
// eslint-disable-next-line composurecdk/builder-must-be-tagged -- AWS::Route53::RecordSet has no Tags property
return Builder(RecordSetBuilderImpl);
```

In this repo, back each suppression with a test that passes the builder's build result to `assertUntaggable` from [`@composurecdk/cdk-testing`](https://github.com/laazyj/composureCDK/tree/main/packages/cdk-testing). It fails if tagging the result reaches any resource. Pass the whole result, leaving out only a construct the builder does not own, such as a stack-wide singleton, with a comment saying why. Making that builder tagged does not raise its package's floor ([ADR-0008](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0008-aws-cdk-lib-version-floors.md)). A builder that creates no resource of its own, such as a WAF rule, has nothing to test.

The implementation of the tagged wrapper itself is exempt in this repo's root config — `packages/cloudformation/src/tagged-builder.ts` _is_ the tagged surface, so by definition it reaches for the core builder.

## How it works

Syntactic. The rule looks for `Builder` / `IBuilder` bindings imported from `@composurecdk/core` and reports their use.
