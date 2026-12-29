import { Annotations } from "aws-cdk-lib";
import type { Alarm, IMetric } from "aws-cdk-lib/aws-cloudwatch";
import type { MetricFilterProps } from "aws-cdk-lib/aws-logs";

/**
 * Warns when an alarm watches a metric filter's metric without naming all of
 * the filter's dimensions. CloudWatch keeps no total across dimensions, so that
 * metric has no data, and an alarm that treats missing data as not breaching
 * shows OK forever. Acknowledge it with
 * `Annotations.of(result.alarms.<key>).acknowledgeWarning(...)`.
 *
 * @see https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/cloudwatch_concepts.html
 */
export const METRIC_FILTER_ALARM_DIMENSIONS_WARNING_ID =
  "@composurecdk/logs:metric-filter-alarm-dimensions";

type EmittedMetric = Pick<MetricFilterProps, "metricNamespace" | "metricName" | "dimensions">;

/**
 * Adds {@link METRIC_FILTER_ALARM_DIMENSIONS_WARNING_ID} to `alarm` if `watched`
 * is the metric the filter emits, without all of the filter's dimensions.
 */
export function warnIfAlarmOmitsDimensions(
  label: string,
  alarm: Alarm,
  watched: IMetric,
  emitted: EmittedMetric,
): void {
  const missing = missingDimensions(watched, emitted);
  if (missing.length === 0) return;

  Annotations.of(alarm).addWarningV2(
    METRIC_FILTER_ALARM_DIMENSIONS_WARNING_ID,
    `${label} gets no data: it watches "${emitted.metricName}" without the metric filter's ` +
      `${missing.join(", ")} dimension(s), and CloudWatch keeps no total across dimensions. ` +
      `Give each one a value with filter.metric({ dimensionsMap: { … } }).`,
  );
}

/** The filter's dimensions that `metric`, or a metric in its expression, leaves out. */
function missingDimensions(metric: IMetric, emitted: EmittedMetric): string[] {
  const { metricStat, mathExpression } = metric.toMetricConfig();

  if (mathExpression !== undefined) {
    const missing = Object.values(mathExpression.usingMetrics).flatMap((m) =>
      missingDimensions(m, emitted),
    );
    return [...new Set(missing)];
  }

  if (
    metricStat?.namespace !== emitted.metricNamespace ||
    metricStat.metricName !== emitted.metricName
  ) {
    return [];
  }
  const named = new Set(metricStat.dimensions?.map((d) => d.name));
  return Object.keys(emitted.dimensions ?? {}).filter((name) => !named.has(name));
}
