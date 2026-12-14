# composurecdk/props-no-undefined-default

Flags `@default undefined` on a property of a data-type interface.

- **Preset:** `internal` (`error`)
- **Origin:** a port of awslint's [`props-no-undefined-default`](https://github.com/aws/aws-cdk/blob/main/packages/awslint/lib/rules/docs.ts), which enforces the "Defaults" section of the [AWS CDK design guidelines](https://github.com/aws/aws-cdk/blob/main/docs/DESIGN_GUIDELINES.md#defaults)

## Why

`@default undefined` tells the reader the value is `undefined` when they leave the property out, which they knew already. It does not tell them what happens then, which is what the tag is for. The CDK guidelines ask for the behaviour instead, as `@default - <description>`.

awslint enforces this in `aws-cdk-lib` but cannot run here: it reads the `.jsii` manifest that a jsii build emits, and these packages build with tshy. This rule ports it so that ComposureCDK's props follow the same convention CDK users already read in `aws-cdk-lib`, and the convention stays in step with CDK's. It pairs with [`props-default-doc`](props-default-doc.md), which requires the tag in the first place.

It is an `internal` rule because it enforces this repository's documentation convention, not a hazard for other code.

## ❌ Incorrect

```ts
export interface BucketBuilderProps {
  /**
   * The KMS key to encrypt the bucket with.
   *
   * @default undefined
   */
  encryptionKey?: IKey;
}
```

## ✅ Correct

```ts
export interface BucketBuilderProps {
  /**
   * The KMS key to encrypt the bucket with.
   *
   * @default - no customer managed key; the bucket uses SSE-S3
   */
  encryptionKey?: IKey;
}
```

## What it checks

The same data-type interfaces as [`props-default-doc`](props-default-doc.md#what-it-checks): exported, not named `I` followed by a capital letter, and with no method, call or construct signature. Within one, any own property whose `@default` tag reads exactly `undefined` is reported. As in awslint, this covers required properties as well as optional ones.

## How it works

Syntactic, with no type information. The tag's text runs from `@default` to the next block tag or the end of the comment, and is compared after trimming surrounding whitespace. `@default - undefined, so the service picks one` is a description, not the bare word, and passes.

## Known gaps

The same as [`props-default-doc`](props-default-doc.md#known-gaps): object-literal type aliases are not checked, and "exported" means exported from the module rather than from the package's entry point. A variant such as `` @default `undefined` `` is not caught, as it is not by awslint.
