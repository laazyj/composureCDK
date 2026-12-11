import type { IAlarm } from "aws-cdk-lib/aws-cloudwatch";
import type { IConstruct } from "constructs";

/**
 * Labels an alarm carries for policies to match on, such as
 * `{ class: "caller" }`. Names and values are the app's own: the library sets
 * none. They are read at synth only and never rendered into the template.
 */
export type AlarmLabels = Readonly<Record<string, string>>;

/**
 * Where an alarm construct keeps its labels. Registered in the global symbol
 * registry, not held in a module-level map, because the ESM and CommonJS copies
 * of this package can both load in one process: the copy a service package
 * imports writes the labels, and the copy the app's policy imports reads them.
 * See ADR-0007.
 */
const ALARM_LABELS = Symbol.for("composurecdk.cloudwatch.alarmLabels");

const NO_LABELS: AlarmLabels = Object.freeze({});

interface Labelled {
  [ALARM_LABELS]?: AlarmLabels;
}

/**
 * Adds labels to an alarm, for {@link alarmActionsPolicy} and
 * {@link alarmNamePolicy} rules to match on through `ctx.labels`. A label the
 * alarm already has is replaced.
 *
 * Alarms from {@link createAlarms} and the composite alarm builder get their
 * labels from their definition or props; use this for an alarm created any
 * other way.
 *
 * @example
 * ```ts
 * const alarm = new Alarm(stack, "QueueAge", { ... });
 * labelAlarm(alarm, { class: "system" });
 * ```
 */
export function labelAlarm(alarm: IAlarm, labels: AlarmLabels): void {
  const target = alarm as unknown as Labelled;
  target[ALARM_LABELS] = Object.freeze({ ...alarmLabelsOf(alarm), ...labels });
}

/**
 * The labels set on an alarm construct by {@link labelAlarm}, or an empty
 * record when it has none.
 */
export function alarmLabelsOf(alarm: IConstruct | undefined): AlarmLabels {
  return (alarm as Labelled | undefined)?.[ALARM_LABELS] ?? NO_LABELS;
}
