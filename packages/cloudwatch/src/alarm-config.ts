import type { TreatMissingData } from "aws-cdk-lib/aws-cloudwatch";
import type { AlarmLabels } from "./alarm-labels.js";
import type { AlarmName } from "./alarm-name.js";

/**
 * Configuration for a single recommended CloudWatch alarm.
 * Every field has a documented default; users override individual
 * fields to tune thresholds without replacing the entire alarm.
 */
export interface AlarmConfig {
  /**
   * Explicit CloudWatch alarm name.
   *
   * Construct via the {@link alarmName} helper to opt into the same
   * validation the library applies to its own auto-generated names.
   *
   * @default - derived from the stack name, builder id and alarm key
   */
  alarmName?: AlarmName;

  /**
   * Alarm threshold.
   *
   * @default - the alarm's own default, which varies per alarm type
   */
  threshold?: number;

  /** Number of evaluation periods before triggering. @default 1 */
  evaluationPeriods?: number;

  /** Datapoints within evaluation periods required to trigger. @default 1 */
  datapointsToAlarm?: number;

  /** How to treat missing data points. @default TreatMissingData.NOT_BREACHING */
  treatMissingData?: TreatMissingData;

  /** Labels the alarm carries for policies to match on. See {@link AlarmLabels}. @default {} */
  labels?: AlarmLabels;
}

/**
 * Type for per-package `*_ALARM_DEFAULTS` constants. Defaults set every
 * tunable field but never `alarmName` — names are derived per-instance — or
 * `labels`, whose names and values are the app's own.
 */
export type AlarmConfigDefaults = Required<Omit<AlarmConfig, "alarmName" | "labels">>;
