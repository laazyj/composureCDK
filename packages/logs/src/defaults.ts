import { RemovalPolicy } from "aws-cdk-lib";
import { type LogGroupProps, type MetricFilterProps, RetentionDays } from "aws-cdk-lib/aws-logs";

/**
 * Secure, AWS-recommended defaults applied to every log group built with
 * {@link createLogGroupBuilder}. Each property can be individually overridden
 * via the builder's fluent API.
 */
export const LOG_GROUP_DEFAULTS: Partial<LogGroupProps> = {
  /**
   * Retain logs for two years. CloudWatch defaults to indefinite retention;
   * an explicit policy prevents unbounded log accumulation while preserving
   * a meaningful audit window.
   * @see https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/sec_detect_investigate_events_app_service_logging.html
   */
  retention: RetentionDays.TWO_YEARS,

  /**
   * Retain the log group when the stack is deleted. Logs are operational
   * and audit records that should survive infrastructure teardown.
   * @see https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/sec_detect_investigate_events_app_service_logging.html
   */
  removalPolicy: RemovalPolicy.RETAIN,
};

/**
 * AWS-recommended defaults applied to every metric filter built with
 * {@link createMetricFilterBuilder}. Each property can be individually
 * overridden via the builder's fluent API.
 */
export const METRIC_FILTER_DEFAULTS: Partial<MetricFilterProps> = {
  /**
   * Report `0` while logs arrive without a match, so the metric has no gaps.
   * AWS does not allow a default value on a metric with dimensions, so this
   * yields to a user-set `dimensions` (ADR-0009).
   * @see https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/FilterAndPatternSyntaxForMetricFilters.html
   */
  defaultValue: 0,
};
