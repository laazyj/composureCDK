import type { ConstraintNamespace } from "@composurecdk/cloudformation";
import {
  validateFilterPattern,
  validateMetricFilterName,
  validateMetricName,
  validateMetricNamespace,
} from "./metric-filter-constraints.js";

export {
  createLogGroupBuilder,
  type LogGroupBuilderProps,
  type LogGroupBuilderResult,
  type ILogGroupBuilder,
} from "./log-group-builder.js";
export {
  createMetricFilterBuilder,
  type IMetricFilterBuilder,
  type MetricFilterBuilderProps,
  type MetricFilterBuilderResult,
} from "./metric-filter-builder.js";
export { METRIC_FILTER_ALARM_DIMENSIONS_WARNING_ID } from "./metric-filter-alarm-guard.js";
export { LOG_GROUP_DEFAULTS, METRIC_FILTER_DEFAULTS } from "./defaults.js";

/**
 * This package's AWS-property constraints, grouped by application strategy.
 * The `constraints.validate.*` / `constraints.sanitize.*` shape is identical in
 * every builder package; the underlying constraint definitions stay
 * module-private. See ADR-0010.
 */
export const constraints = {
  validate: {
    filterPattern: validateFilterPattern,
    metricFilterName: validateMetricFilterName,
    metricName: validateMetricName,
    metricNamespace: validateMetricNamespace,
  },
  sanitize: {},
} satisfies ConstraintNamespace;
