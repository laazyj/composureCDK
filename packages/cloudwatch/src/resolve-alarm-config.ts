import type { AlarmConfig, AlarmConfigDefaults } from "./alarm-config.js";
import type { AlarmDefinition } from "./alarm-definition.js";

/**
 * A fully-resolved alarm configuration. Every numeric/enum field is required;
 * `alarmName` is carried through verbatim from user config (or `undefined`
 * when the consumer is happy with the library default), and `labels` likewise
 * (or `{}`).
 *
 * Every field is an {@link AlarmDefinition} field of the same type, so a
 * builder spreads it into the definition: `{ key, ...cfg, metric, … }`.
 *
 * Produced by {@link resolveAlarmConfig} after merging user overrides onto
 * defaults.
 */
export type ResolvedAlarmConfig = Pick<
  AlarmDefinition,
  | "alarmName"
  | "threshold"
  | "evaluationPeriods"
  | "datapointsToAlarm"
  | "treatMissingData"
  | "labels"
>;

/**
 * Resolves an absolute-threshold alarm config by layering user overrides
 * onto the defaults. `alarmName` and `labels` are propagated from user
 * config only; defaults intentionally specify neither.
 */
export function resolveAlarmConfig(
  userConfig: AlarmConfig | undefined,
  defaults: AlarmConfigDefaults,
): ResolvedAlarmConfig {
  return {
    alarmName: userConfig?.alarmName,
    threshold: userConfig?.threshold ?? defaults.threshold,
    evaluationPeriods: userConfig?.evaluationPeriods ?? defaults.evaluationPeriods,
    datapointsToAlarm: userConfig?.datapointsToAlarm ?? defaults.datapointsToAlarm,
    treatMissingData: userConfig?.treatMissingData ?? defaults.treatMissingData,
    labels: userConfig?.labels ?? {},
  };
}
