# composurecdk/props-default-doc

Flags an optional property of a data-type interface whose TSDoc has no `@default` tag.

- **Preset:** `internal` (`error`)
- **Origin:** a port of awslint's [`props-default-doc`](https://github.com/aws/aws-cdk/blob/main/packages/awslint/lib/rules/docs.ts), which enforces the "Defaults" section of the [AWS CDK design guidelines](https://github.com/aws/aws-cdk/blob/main/docs/DESIGN_GUIDELINES.md#defaults)

## Why

Defaults are much of what a builder offers, so a reader needs to find out what happens when they leave a prop out. `aws-cdk-lib` answers that the same way on every optional prop: a `@default` tag. awslint enforces it there, but it cannot run here, because it reads the `.jsii` manifest that a jsii build emits, and these packages build with tshy. This rule ports it so that ComposureCDK's props follow the same convention CDK users already read in `aws-cdk-lib`, and the convention stays in step with CDK's.

It is an `internal` rule because it enforces this repository's documentation convention, not a hazard for other code.

What the tag should say comes from the CDK guideline:

- a value when one describes the default: `@default true`, `@default "MONTHLY"`;
- otherwise `@default - <description>` of the behaviour, such as `@default - an AWS managed key`;
- the behaviour even when the AWS service, not the builder or CDK, decides it;
- never `@default undefined`, which [`props-no-undefined-default`](props-no-undefined-default.md) rejects.

On a build-result interface, `@default - …` says when the member is absent, as on CDK's own output structs.

## ❌ Incorrect

```ts
export interface VpcBuilderProps {
  /** Flow log configuration. Defaults to an auto-managed flow log. */
  flowLogs?: FlowLogsConfig;
}

export interface TableBuilderResult {
  /** The table's stream ARN. */
  tableStreamArn?: string;
}
```

## ✅ Correct

```ts
export interface VpcBuilderProps {
  /**
   * Flow log configuration.
   *
   * @default - a flow log to a log group the builder creates
   */
  flowLogs?: FlowLogsConfig;
}

export interface TableBuilderResult {
  /**
   * The table's stream ARN.
   *
   * @default - absent when no stream is configured
   */
  tableStreamArn?: string;
}
```

## What it checks

The rule follows awslint's selector, which checks jsii's "data type" (a struct):

- an **exported** interface, declared with `export` or named in a local `export { … }` list;
- whose name is **not `I` followed by a capital letter**, jsii's mark of a behavioural interface;
- which declares **no method, call or construct signature**. jsii rejects such an interface without the `I` prefix; in TypeScript it is a behavioural interface, so it is skipped. A getter signature is a property and does not count.

Within such an interface, each **own** property declared with `?` must have a `@default` tag. Members inherited through `extends` or `Omit<…>` are not checked: they keep the documentation of the interface that declares them, which for a CDK prop is CDK's own. A prop re-declared to widen its type ([ADR-0018](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0018-re-declared-props-track-cdk-prop-types.md)) is an own member, so it is checked, and its `@default` should match CDK's. As in awslint, the interface name needs no `Props` suffix: `*Config`, `*Options` and `*Result` interfaces are checked too.

## How it works

Syntactic, with no type information. The rule reads the `/** … */` comments before each property as TypeScript does: a block tag is `@name` at the start of the comment or after whitespace, so `/** Datapoints to alarm. @default 1 */` counts, while `{@link …}` and a tag inside a code span do not. Only `@default` is read; TSDoc's `@defaultValue` is a different tag, as it is for jsii. A bare `@default` with no text counts as present, as it does in awslint.

## Known gaps

- An object-literal type alias (`export type Options = { retention?: number }`) is not checked, nor are the members of an intersection or union type. jsii has no such types, so awslint never sees them, but TypeScript does.
- "Exported" means exported from its module, not from the package's entry point, which is what jsii reads. An interface exported from its module but kept out of the package's `index.ts` is still checked, which is stricter than awslint.
- The rule checks that the tag is there, not what it says. Whether `@default` describes the builder's actual default is for review.
