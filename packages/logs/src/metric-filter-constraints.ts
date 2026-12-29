import {
  type StringConstraint,
  stringConstraint,
  validateString,
} from "@composurecdk/cloudformation";

const METRIC_FILTER_SOURCE =
  "https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-logs-metricfilter.html";
const METRIC_TRANSFORMATION_SOURCE =
  "https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-logs-metricfilter-metrictransformation.html";

// A negated class, which stringConstraint() can't derive a sanitising pattern from.
const FILTER_NAME: StringConstraint = {
  name: "Logs MetricFilter FilterName",
  pattern: /^[^:*]+$/,
  minLength: 1,
  maxLength: 512,
  allowed: "any characters except : and *",
  source: METRIC_FILTER_SOURCE,
};

const FILTER_PATTERN: StringConstraint = stringConstraint({
  name: "Logs MetricFilter FilterPattern",
  charClass: "\\s\\S",
  maxLength: 1024,
  allowed: "any characters",
  source: METRIC_FILTER_SOURCE,
});

const METRIC_NAME: StringConstraint = stringConstraint({
  name: "Logs MetricFilter MetricName",
  charClass: " -#%-)+-9;-~",
  minLength: 1,
  maxLength: 255,
  allowed: "printable ASCII characters except :, * and $",
  source: METRIC_TRANSFORMATION_SOURCE,
});

// CloudFormation's documented pattern has no space, but it isn't anchored at
// the end, so it only rules out a leading one. CloudWatch and the Logs API
// allow spaces. A pattern, because the first character is narrower.
const METRIC_NAMESPACE: StringConstraint = {
  name: "Logs MetricFilter MetricNamespace",
  pattern: /^[\w./#-][\w./# -]*$/,
  minLength: 1,
  maxLength: 255,
  allowed: "ASCII letters, digits, and . - _ / #, with spaces after the first character",
  source: METRIC_TRANSFORMATION_SOURCE,
};

/** Validates a metric filter's name. @throws on invalid input. */
export function validateMetricFilterName(value: string): void {
  validateString(value, FILTER_NAME);
}

/** Validates a metric filter's pattern length, not its syntax. @throws on invalid input. */
export function validateFilterPattern(value: string): void {
  validateString(value, FILTER_PATTERN);
}

/** Validates the name of the metric a metric filter emits. @throws on invalid input. */
export function validateMetricName(value: string): void {
  validateString(value, METRIC_NAME);
}

/** Validates the namespace of the metric a metric filter emits. @throws on invalid input. */
export function validateMetricNamespace(value: string): void {
  validateString(value, METRIC_NAMESPACE);
}
