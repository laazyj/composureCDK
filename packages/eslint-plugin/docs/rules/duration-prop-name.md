# composurecdk/duration-prop-name

Flags a time-valued property whose name ends in a time-unit suffix, such as `timeoutSeconds` or `retentionDays`.

- **Preset:** `internal` (`error`)
- **Origin:** awslint's [`duration-prop-name`](https://github.com/aws/aws-cdk/blob/main/packages/awslint/lib/rules/durations.ts)
- **Companion:** [`duration-prop-type`](duration-prop-type.md), which shares this rule's selector

## Why

CDK types time-valued properties as `Duration`, and a `Duration` carries its own unit. A unit in the name is then redundant, and it becomes wrong as soon as the value moves to a `Duration`: `timeoutSeconds: Duration.minutes(5)` says seconds and means minutes. The [CDK design guidelines](https://github.com/aws/aws-cdk/blob/main/docs/DESIGN_GUIDELINES.md#naming) keep unit names for properties that have no strong type. CDK enforces this for durations with awslint.

awslint reads a jsii manifest, which tshy-built packages do not produce, so it cannot run here. This rule ports it. The goal is to keep ComposureCDK's conventions in line with CDK's, so that a builder's props read like the CDK props beside them. The port follows awslint closely, with one deliberate deviation, described below.

It is an `internal` rule: it enforces a house convention, taken from CDK, on composureCDK's own public API.

The message suggests the name without the suffix, as awslint's does: `timeoutSeconds` becomes `timeout`.

## ❌ Incorrect

```ts
import { Duration } from "aws-cdk-lib";

export interface TableBuilderProps {
  retentionDays?: Duration;
  timeoutSeconds?: number;
}
```

## ✅ Correct

```ts
import { Duration } from "aws-cdk-lib";

export interface TableBuilderProps {
  retention?: Duration;
  timeout?: Duration;
}
```

A `number` property with a suffix is reported by both rules: this one for the name, and `duration-prop-type` for the type.

## Selector

The same as [`duration-prop-type`'s](duration-prop-type.md#selector), which is awslint's: a property of an exported class or interface that is named like a time or typed `Duration`, skipping L1 `Cfn*` types. This rule then reports the ones whose name matches awslint's suffix:

```js
/(Days|Milli(?:(?:S|s)econd)?s?|Sec(?:ond)?s?)$/;
```

`…PerSecond` keeps a number property out of the selector, since it names a rate. A property already typed `Duration` is in the selector whatever its name, so `delayPerSecond: Duration` is reported, as awslint reports it.

## Deviation: only types that could hold a time

The rule applies only when the property's type could hold a time: `Duration`, `number`, `string`, or a `Resolvable<…>` of one of those. The motivating cases are two alarm-config keys named after the CloudWatch metric they watch, not times: `FunctionAlarmConfig.duration` in `@composurecdk/lambda` and `StreamAlarmConfig.getRecordsIteratorAgeMilliseconds` in `@composurecdk/kinesis`. The second ends in `Milliseconds`, but it is typed `AlarmConfig | false`, and its name has to match the `GetRecords.IteratorAgeMilliseconds` metric. awslint would need a disable marker on it. [`duration-prop-type`](duration-prop-type.md#deviation-only-types-that-could-hold-a-time) has the full reasoning.

## Not flagged

| Shape                                             | Why it is allowed                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| `retentionPeriod: number`, `idleTimeout: number`  | An ending, not a unit. `duration-prop-type` reports the type.      |
| `retentionMinutes`, `maxHours`                    | awslint's suffix has no minutes or hours, and the port mirrors it. |
| `getRecordsIteratorAgeMilliseconds?: AlarmConfig` | The type cannot hold a time (the deviation above).                 |

## Known gaps

The same as [`duration-prop-type`'s](duration-prop-type.md#known-gaps): type-literal aliases are not covered, types are read syntactically, and an unannotated class field is checked only when its initializer is a literal or a `Duration.*(…)` call.

## How it works

Purely syntactic, with no type information, so it runs in the flat config and reports as you type. It shares its selector with `duration-prop-type`, so the two cannot drift apart.
