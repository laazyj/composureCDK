import type { AlarmConfig } from "@composurecdk/cloudwatch";

/**
 * Configuration for an alarm whose threshold is a fraction of a quota the
 * caller supplies.
 */
export type QuotaAlarmConfig = Omit<AlarmConfig, "threshold"> & {
  /** The applied quota, in the metric's unit. Required when enabling the alarm. */
  quota: number;
  /** Threshold as a fraction of {@link quota}, in (0, 1]. */
  thresholdPercent?: number;
};

/**
 * Controls which recommended alarms are created for a model. Set an alarm to
 * `false` to disable it, or provide a config to enable it (if opt-in) or tune
 * it.
 *
 * Every alarm uses the `AWS/Bedrock` namespace, the `ModelId` dimension and a
 * 1-minute period. Bedrock metrics aggregate every caller of the model in the
 * account and Region.
 *
 * AWS publishes no recommended thresholds for Bedrock. The Well-Architected
 * Generative AI Lens names which signals to alarm on; the thresholds are this
 * library's.
 *
 * @see https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/genops02-bp02.html
 * @see https://docs.aws.amazon.com/bedrock/latest/userguide/monitoring-runtime-metrics.html
 */
export interface ModelAlarmConfig {
  /**
   * Master switch: set to `false` to disable all recommended alarms.
   * @default true
   */
  enabled?: boolean;

  /**
   * Alarm when requests are throttled. Throttled requests are not counted in
   * `Invocations`, and SDK retries mean a count here was already retried.
   *
   * Metric: `InvocationThrottles`, statistic Sum.
   *
   * @default - enabled, threshold > 0
   *
   * @see https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/genops02-bp03.html
   */
  invocationThrottles?: AlarmConfig | false;

  /**
   * Alarm on server-side (5xx) invocation errors.
   *
   * Metric: `InvocationServerErrors`, statistic Sum.
   *
   * @default - enabled, threshold > 0
   */
  invocationServerErrors?: AlarmConfig | false;

  /**
   * Alarm on client-side (4xx) invocation errors, including `AccessDenied`
   * from a Region missing from a cross-Region grant and validation errors
   * such as a prompt over the context window.
   *
   * Metric: `InvocationClientErrors`, statistic Sum.
   *
   * @default - enabled, threshold > 0
   */
  invocationClientErrors?: AlarmConfig | false;

  /**
   * Alarm when invocation latency, in milliseconds to the last token, exceeds
   * the threshold. Latency depends on the model and output length, so there
   * is no default threshold.
   *
   * Metric: `InvocationLatency`, statistic p90.
   *
   * @default - disabled; set a threshold to enable it
   */
  invocationLatency?: AlarmConfig | false;

  /**
   * Alarm when time to first token, in milliseconds, exceeds the threshold.
   * Emitted for streaming APIs only.
   *
   * Metric: `TimeToFirstToken`, statistic p90.
   *
   * @default - disabled; set a threshold to enable it
   */
  timeToFirstToken?: AlarmConfig | false;

  /**
   * Alarm when estimated tokens-per-minute usage approaches the applied
   * quota. AWS advises against relying on this metric alone for quota use.
   *
   * Metric: `EstimatedTPMQuotaUsage`, statistic Maximum.
   *
   * @default - disabled; set `quota` to enable it
   *
   * @see https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/genrel01-bp01.html
   */
  estimatedTpmQuotaUsage?: QuotaAlarmConfig | false;
}

/**
 * Keys of the recommended alarms a model alarm builder can create: every
 * {@link ModelAlarmConfig} entry except the `enabled` master switch.
 */
export type ModelAlarmKey = Exclude<keyof ModelAlarmConfig, "enabled">;
