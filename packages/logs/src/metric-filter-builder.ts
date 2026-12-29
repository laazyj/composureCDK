import { MetricFilter, type MetricFilterProps } from "aws-cdk-lib/aws-logs";
import { type Construct } from "constructs";
import { COPY_STATE, type Lifecycle, resolve, type Resolvable } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import {
  type AlarmConfigurer,
  AlarmDefinitionBuilder,
  type AlarmsOf,
  createAlarms,
  type WithCustomAlarms,
} from "@composurecdk/cloudwatch";
import { METRIC_FILTER_DEFAULTS } from "./defaults.js";
import { warnIfAlarmOmitsDimensions } from "./metric-filter-alarm-guard.js";
import {
  validateFilterPattern,
  validateMetricFilterName,
  validateMetricName,
  validateMetricNamespace,
} from "./metric-filter-constraints.js";

/**
 * Configuration properties for the CloudWatch Logs metric filter builder.
 *
 * The CDK {@link MetricFilterProps} surface, with `logGroup` widened so the
 * log group can come from a composed component.
 */
export interface MetricFilterBuilderProps extends Omit<MetricFilterProps, "logGroup"> {
  /**
   * The log group to filter. It must be in the Standard log class: AWS does
   * not support metric filters on the others.
   *
   * Accepts a concrete log group or a {@link Resolvable}, typically a
   * {@link Ref} to the component that builds it.
   */
  logGroup: Resolvable<MetricFilterProps["logGroup"]>;
}

/** The build output of an {@link IMetricFilterBuilder}. */
export interface MetricFilterBuilderResult {
  /** The metric filter. Its `metric()` is the metric it emits. */
  metricFilter: MetricFilter;

  /**
   * The CloudWatch alarms created, keyed by alarm key. What a match means
   * depends on the pattern, so there are no recommended alarms and every key
   * is a compile error; read a custom alarm through {@link WithCustomAlarms}.
   *
   * No alarm actions are configured; apply them from the result or with
   * `alarmActionsPolicy`.
   */
  // eslint-disable-next-line @typescript-eslint/no-generated-empty-object-type -- deliberately `{}`: a metric filter has no recommended alarm keys
  alarms: AlarmsOf<never>;
}

/**
 * A fluent builder for a CloudWatch Logs metric filter, which turns matching
 * log events into a CloudWatch metric.
 *
 * @see {@link createMetricFilterBuilder}
 */
export type IMetricFilterBuilder = ITaggedBuilder<MetricFilterBuilderProps, MetricFilterBuilder>;

class MetricFilterBuilder implements Lifecycle<
  WithCustomAlarms<MetricFilterBuilderResult, string>
> {
  props: Partial<MetricFilterBuilderProps> = {};
  readonly #customAlarms: AlarmDefinitionBuilder<MetricFilter>[] = [];

  /**
   * Adds a custom alarm. The metric factory receives the metric filter. Its
   * `metric()` averages by default, so to count matches use
   * `filter.metric({ statistic: "Sum" })`. If the filter has `dimensions`,
   * name a value for each with `dimensionsMap`; the builder warns if you don't.
   */
  addAlarm(key: string, configure: AlarmConfigurer<MetricFilter>): this {
    this.#customAlarms.push(configure(new AlarmDefinitionBuilder<MetricFilter>(key)));
    return this;
  }

  /**
   * Adds a set of custom alarms in one call: each entry exactly as if by
   * `addAlarm(key, configure)`, in the record's iteration order.
   */
  addAlarms(alarms: Record<string, AlarmConfigurer<MetricFilter>>): this {
    for (const [key, configure] of Object.entries(alarms)) {
      this.addAlarm(key, configure);
    }
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: MetricFilterBuilder): void {
    target.#customAlarms.push(...this.#customAlarms);
  }

  build(
    scope: Construct,
    id: string,
    context?: Record<string, object>,
  ): WithCustomAlarms<MetricFilterBuilderResult, string> {
    const { logGroup, filterPattern, metricNamespace, metricName, ...configured } = this.props;

    if (
      logGroup === undefined ||
      filterPattern === undefined ||
      metricNamespace === undefined ||
      metricName === undefined
    ) {
      throw new Error(
        `MetricFilterBuilder "${id}" requires a logGroup, a filterPattern, a metricNamespace and ` +
          `a metricName. Call .logGroup(), .filterPattern(), .metricNamespace() and .metricName().`,
      );
    }

    // Fail at synth, at the authoring call site, instead of at deploy time.
    // The validators skip unresolved tokens (ADR-0010).
    if (configured.filterName !== undefined) validateMetricFilterName(configured.filterName);
    validateFilterPattern(filterPattern.logPatternString);
    validateMetricNamespace(metricNamespace);
    validateMetricName(metricName);

    // `r.logGroup!` in a ref hides an absent log group from the type.
    const resolvedLogGroup = resolve(logGroup, context) as
      MetricFilterProps["logGroup"] | undefined;
    if (resolvedLogGroup === undefined) {
      throw new Error(
        `MetricFilterBuilder "${id}": the ref passed to .logGroup() resolved to undefined, so the ` +
          `component it names has no log group in its result. Make that component create one, or ` +
          `pass the log group itself.`,
      );
    }

    const metricFilter = new MetricFilter(scope, id, {
      ...mergeMetricFilterDefaults(id, configured),
      filterPattern,
      metricNamespace,
      metricName,
      logGroup: resolvedLogGroup,
    });

    const definitions = this.#customAlarms.map((b) => b.resolve(metricFilter));
    const alarms = createAlarms(scope, id, definitions);
    for (const { key, metric } of definitions) {
      warnIfAlarmOmitsDimensions(
        `MetricFilterBuilder "${id}": alarm "${key}"`,
        alarms[key],
        metric,
        {
          metricNamespace,
          metricName,
          dimensions: configured.dimensions,
        },
      );
    }

    return { metricFilter, alarms };
  }
}

/**
 * Merges {@link METRIC_FILTER_DEFAULTS} under the user's props. AWS does not
 * allow a default value on a metric with dimensions, so the `defaultValue`
 * default yields to `dimensions`, and setting both throws (ADR-0009).
 */
function mergeMetricFilterDefaults(
  id: string,
  props: Partial<MetricFilterProps>,
): Partial<MetricFilterProps> {
  const hasDimensions = Object.keys(props.dimensions ?? {}).length > 0;
  if (hasDimensions && props.defaultValue !== undefined) {
    throw new Error(
      `MetricFilterBuilder "${id}": .defaultValue() and .dimensions() are mutually exclusive: ` +
        `AWS does not allow a default value on a metric with dimensions. Set one.`,
    );
  }
  return {
    ...METRIC_FILTER_DEFAULTS,
    ...props,
    ...(hasDimensions && { defaultValue: undefined }),
  };
}

/**
 * Creates a builder for a CloudWatch Logs metric filter. It reports `0` while
 * logs arrive without a match, unless it has `dimensions`.
 *
 * @example
 * ```ts
 * compose(
 *   {
 *     logs: createLogGroupBuilder(),
 *     errors: createMetricFilterBuilder()
 *       .logGroup(ref<LogGroupBuilderResult>("logs").get("logGroup"))
 *       .filterPattern(FilterPattern.anyTerm("ERROR"))
 *       .metricNamespace("MyApp")
 *       .metricName("Errors")
 *       .addAlarm("errors", (alarm) =>
 *         alarm
 *           .metric((filter) => filter.metric({ statistic: "Sum" }))
 *           .threshold(1)
 *           .greaterThanOrEqual(),
 *       ),
 *   },
 *   { logs: [], errors: ["logs"] },
 * );
 * ```
 *
 * @see https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/MonitoringLogData.html
 */
export function createMetricFilterBuilder(): IMetricFilterBuilder {
  return taggedBuilder<MetricFilterBuilderProps, MetricFilterBuilder>(MetricFilterBuilder);
}
