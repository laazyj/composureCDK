# composurecdk/duration-prop-type

Flags a property that looks time-valued but is not typed `Duration` from `aws-cdk-lib`.

- **Preset:** `internal` (`error`)
- **Origin:** awslint's [`duration-prop-type`](https://github.com/aws/aws-cdk/blob/main/packages/awslint/lib/rules/durations.ts)
- **Companion:** [`duration-prop-name`](duration-prop-name.md), which shares this rule's selector

## Why

CDK types every time-valued property as `Duration`, never as a number with a unit in its name. The unit is then explicit at the call site (`Duration.minutes(5)`, not `300`), and conversions happen in one place instead of in every builder. The [CDK design guidelines](https://github.com/aws/aws-cdk/blob/main/docs/DESIGN_GUIDELINES.md#types) ask for strong types over primitives, and keep unit names for [properties that have no strong type](https://github.com/aws/aws-cdk/blob/main/docs/DESIGN_GUIDELINES.md#naming). CDK enforces this for durations with awslint.

awslint reads a jsii manifest, which tshy-built packages do not produce, so it cannot run here. This rule ports it. The goal is to keep ComposureCDK's conventions in line with CDK's: a builder's props sit next to CDK's own, so a `retentionDays: number` beside CDK's `retention: Duration` would look wrong to anyone who knows CDK. The port follows awslint closely, with one deliberate deviation, described below.

It is an `internal` rule: it enforces a house convention, taken from CDK, on composureCDK's own public API.

## ❌ Incorrect

```ts
export interface QueueBuilderProps {
  /** @default 300 */
  visibilityTimeout?: number;
  retentionDays?: number;
}
```

## ✅ Correct

```ts
import { Duration } from "aws-cdk-lib";

export interface QueueBuilderProps {
  /** @default Duration.minutes(5) */
  visibilityTimeout?: Duration;
  retention?: Resolvable<Duration>;
}
```

`Resolvable<Duration>` counts as `Duration`, so a builder can still accept a ref to a duration.

## Selector

These are awslint's tests. A property is checked when it is a property of an **exported class or interface**, and:

- its name matches `/(Days|Milli(?:(?:S|s)econd)?s?|Sec(?:ond)?s?)$/`, except a name ending `PerSecond`, which is a rate,
- or its name ends, ignoring case, in `duration`, `period`, `timeout` or `ttl`,
- or it is already typed `Duration`.

A property passes if it is typed `Duration`, `Resolvable<Duration>`, or either with `| undefined`. `Duration` counts if it is imported from `aws-cdk-lib` or `aws-cdk-lib/core`, by name (aliases included) or through a namespace or default import (`cdk.Duration`).

"Property" means what jsii would expose: interface property signatures and getters, and a class's fields, accessors, getters and parameter properties, static or not. `private`, `#private` and `_`-prefixed members are not public API, so they are skipped. Types named `Cfn*` (L1s) are skipped, as awslint skips them, and so are types nested in a `Cfn*` namespace.

## Deviation: only types that could hold a time

The rule applies only when the property's type could hold a time: `Duration`, `number`, `string` (or a number or string literal type), a `Resolvable<…>` of one of those, or a union with one of those as an arm. An object-typed property is never a time, however it is named.

The selector, applied as awslint applies it, matched two members in this repo. Both were false positives: alarm-config keys named after the CloudWatch metric they watch, not times.

| Property                                                                        | Type                             | What the name refers to                               |
| ------------------------------------------------------------------------------- | -------------------------------- | ----------------------------------------------------- |
| `FunctionAlarmConfig.duration` (`@composurecdk/lambda`)                         | `PercentageAlarmConfig \| false` | Lambda's `Duration` metric                            |
| `StreamAlarmConfig.getRecordsIteratorAgeMilliseconds` (`@composurecdk/kinesis`) | `AlarmConfig \| false`           | Kinesis's `GetRecords.IteratorAgeMilliseconds` metric |

awslint handles these with a `[disable-awslint:duration-prop-type]` marker in each property's docs. That would put an annotation on two members that are not durations at all, and on every new alarm key named after a time metric. Checking the type removes the false positives at the source. The port does not read awslint's marker: where an exception is still needed, use an `eslint-disable` comment with a reason.

## Not flagged

| Shape                                                   | Why it is allowed                                                       |
| ------------------------------------------------------- | ----------------------------------------------------------------------- |
| `requestsPerSecond: number`                             | A rate, excluded by awslint.                                            |
| `retentionMinutes: number`, `maxHours: number`          | awslint's suffix has no minutes or hours, and the port mirrors it.      |
| `seconds: number`                                       | The suffix is case-sensitive, so an all-lowercase name does not match.  |
| `duration?: AlarmConfig \| false`, `enableTtl: boolean` | The type cannot hold a time (the deviation above).                      |
| `timeouts: number[]`                                    | An array cannot hold a single time, so the deviation leaves it out too. |

## Known gaps

- **Type-literal aliases are not covered.** `export type Props = { timeoutSeconds: number }` is not checked. jsii cannot express such a type, so awslint never sees one, and this repo writes its props as interfaces.
- **The type is read syntactically.** A property typed through a local alias (`type Time = number`) or an imported type that is a number underneath is not recognised as able to hold a time, so it is skipped.
- **An unannotated class field** is checked only when its initializer is a number or string literal, or a `Duration.*(…)` call. Any other initializer leaves it out.
- **Export is judged per file.** A type exported from its own module counts as public, whether or not the package entry point re-exports it.
- **Only declared members are checked.** A property inherited from another type is checked where it is declared, if that type is in scope.
- A setter with no getter is not checked, and nor is a nested type literal (`foo: { timeoutSeconds: number }`), which jsii cannot express.

## How it works

Purely syntactic, with no type information, so it runs in the flat config and reports as you type. `Duration` is recognised by following the identifier to its import.
