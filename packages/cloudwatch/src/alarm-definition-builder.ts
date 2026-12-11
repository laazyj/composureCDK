import { ComparisonOperator, TreatMissingData } from "aws-cdk-lib/aws-cloudwatch";
import type { AlarmDefinition, AlarmMetric } from "./alarm-definition.js";
import type { AlarmName } from "./alarm-name.js";

/**
 * Fluent builder for constructing deferred {@link AlarmDefinition}s.
 *
 * Stores a metric factory `(construct: T) => AlarmMetric` at configuration time
 * (a `Metric` or a `MathExpression`). Call {@link resolve} during build to
 * invoke the factory and produce a complete {@link AlarmDefinition}.
 *
 * @typeParam TConstruct - The construct type the metric factory receives.
 */
export class AlarmDefinitionBuilder<TConstruct> {
  readonly #key: string;
  #alarmName?: AlarmName;
  #constructId?: string;
  #metricFactory?: (construct: TConstruct) => AlarmMetric;
  #threshold = 0;
  #comparisonOperator = ComparisonOperator.GREATER_THAN_THRESHOLD;
  #evaluationPeriods = 1;
  #datapointsToAlarm = 1;
  #treatMissingData = TreatMissingData.NOT_BREACHING;
  #description: string | ((definition: AlarmDefinition) => string) = "";
  #labels: Record<string, string> = {};

  constructor(key: string) {
    this.#key = key;
  }

  metric(factory: (construct: TConstruct) => AlarmMetric): this {
    this.#metricFactory = factory;
    return this;
  }

  /**
   * Sets an explicit CloudWatch alarm name. When unset, {@link createAlarms}
   * derives a default from the stack name, builder id, and alarm key. Use
   * the {@link alarmName} helper to construct branded values.
   */
  alarmName(name: AlarmName): this {
    this.#alarmName = name;
    return this;
  }

  /**
   * Sets an explicit construct id for the created alarm, used verbatim. When
   * unset, {@link createAlarms} derives `` `${id}${Capitalize(key)}Alarm` ``,
   * with `key` sanitised.
   *
   * Set this to preserve an existing CloudFormation logical ID when
   * grandfathering alarms into a stack.
   */
  constructId(id: string): this {
    this.#constructId = id;
    return this;
  }

  threshold(value: number): this {
    this.#threshold = value;
    return this;
  }

  greaterThan(): this {
    this.#comparisonOperator = ComparisonOperator.GREATER_THAN_THRESHOLD;
    return this;
  }

  greaterThanOrEqual(): this {
    this.#comparisonOperator = ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD;
    return this;
  }

  lessThan(): this {
    this.#comparisonOperator = ComparisonOperator.LESS_THAN_THRESHOLD;
    return this;
  }

  lessThanOrEqual(): this {
    this.#comparisonOperator = ComparisonOperator.LESS_THAN_OR_EQUAL_TO_THRESHOLD;
    return this;
  }

  evaluationPeriods(n: number): this {
    this.#evaluationPeriods = n;
    return this;
  }

  datapointsToAlarm(n: number): this {
    this.#datapointsToAlarm = n;
    return this;
  }

  treatMissingData(treatment: TreatMissingData): this {
    this.#treatMissingData = treatment;
    return this;
  }

  description(text: string | ((definition: AlarmDefinition) => string)): this {
    this.#description = text;
    return this;
  }

  /**
   * Adds a label for {@link alarmActionsPolicy} and {@link alarmNamePolicy}
   * rules to match on through `ctx.labels`. Setting a name again replaces its
   * value.
   */
  label(name: string, value: string): this {
    this.#labels[name] = value;
    return this;
  }

  /**
   * Resolves the deferred metric factory against a construct and
   * returns a complete {@link AlarmDefinition}.
   *
   * @throws If {@link metric} was not called before resolve.
   */
  resolve(construct: TConstruct): AlarmDefinition {
    if (!this.#metricFactory) {
      throw new Error(
        `AlarmDefinitionBuilder "${this.#key}": metric() must be called before resolve()`,
      );
    }

    const definition: AlarmDefinition = {
      key: this.#key,
      alarmName: this.#alarmName,
      constructId: this.#constructId,
      metric: this.#metricFactory(construct),
      threshold: this.#threshold,
      comparisonOperator: this.#comparisonOperator,
      evaluationPeriods: this.#evaluationPeriods,
      datapointsToAlarm: this.#datapointsToAlarm,
      treatMissingData: this.#treatMissingData,
      description: "",
      labels: { ...this.#labels },
    };

    definition.description =
      typeof this.#description === "function" ? this.#description(definition) : this.#description;

    return definition;
  }
}

/**
 * Configures one custom alarm: receives a fresh {@link AlarmDefinitionBuilder}
 * for the alarm's key and returns it configured. This is the callback that
 * builders' `addAlarm(key, configure)` takes, and the value type of the record
 * that `addAlarms(alarms)` takes, so an app can type a reusable alarm set as
 * `Record<string, AlarmConfigurer<IQueue>>`.
 *
 * @typeParam TConstruct - The construct type the metric factory receives.
 */
export type AlarmConfigurer<TConstruct> = (
  alarm: AlarmDefinitionBuilder<TConstruct>,
) => AlarmDefinitionBuilder<TConstruct>;
