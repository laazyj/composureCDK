import { describe, expect, it } from "vitest";
import { Lazy } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { type Alarm, MathExpression, Metric } from "aws-cdk-lib/aws-cloudwatch";
import {
  FilterPattern,
  LogGroup,
  type MetricFilter,
  type MetricFilterProps,
} from "aws-cdk-lib/aws-logs";
import { assertAssignable, buildFixture, newStack, warnings } from "@composurecdk/cdk-testing";
import type { AlarmMetric, WithCustomAlarms } from "@composurecdk/cloudwatch";
import { compose, type Lifecycle, ref } from "@composurecdk/core";
import { assertCopyPreservesState } from "@composurecdk/core/testing";
import { METRIC_FILTER_DEFAULTS } from "../src/defaults.js";
import { constraints, METRIC_FILTER_ALARM_DIMENSIONS_WARNING_ID } from "../src/index.js";
import { createLogGroupBuilder, type LogGroupBuilderResult } from "../src/log-group-builder.js";
import {
  createMetricFilterBuilder,
  type IMetricFilterBuilder,
  type MetricFilterBuilderProps,
  type MetricFilterBuilderResult,
} from "../src/metric-filter-builder.js";

const METRIC_FILTER = "AWS::Logs::MetricFilter";
const ALARM = "AWS::CloudWatch::Alarm";

const createErrorsBuilder = () =>
  createMetricFilterBuilder()
    .filterPattern(FilterPattern.anyTerm("ERROR"))
    .metricNamespace("MyApp")
    .metricName("Errors");

const buildAndSynth = buildFixture(createErrorsBuilder, "Errors", {
  seed: (b, stack) => b.logGroup(new LogGroup(stack, "Logs")),
});

const addMatchAlarm = (b: IMetricFilterBuilder) =>
  b.addAlarm("matched", (alarm) =>
    alarm
      .metric((filter) => filter.metric({ statistic: "Sum" }))
      .threshold(1)
      .greaterThanOrEqual(),
  );

describe("MetricFilterBuilder", () => {
  it("creates a metric filter that counts matches", () => {
    const { result, template } = buildAndSynth();

    expect(result.metricFilter).toBeDefined();
    template.resourceCountIs(METRIC_FILTER, 1);
    template.hasResourceProperties(METRIC_FILTER, {
      FilterPattern: '"ERROR"',
      LogGroupName: { Ref: Match.stringLikeRegexp("^Logs") },
      MetricTransformations: [
        { MetricNamespace: "MyApp", MetricName: "Errors", MetricValue: "1", DefaultValue: 0 },
      ],
    });
  });

  it("accepts everything CDK's own MetricFilterProps accepts (type-level guard)", () => {
    assertAssignable<MetricFilterBuilderProps, MetricFilterProps>();
  });

  it("takes its log group from a composed component", () => {
    const stack = newStack();
    compose(
      {
        logs: createLogGroupBuilder(),
        errors: createErrorsBuilder().logGroup(ref<LogGroupBuilderResult>("logs").get("logGroup")),
      },
      { logs: [], errors: ["logs"] },
    ).build(stack, "App");

    const template = Template.fromStack(stack);
    const [logGroupId] = Object.keys(template.findResources("AWS::Logs::LogGroup"));
    template.hasResourceProperties(METRIC_FILTER, { LogGroupName: { Ref: logGroupId } });
  });

  it.each(["logGroup", "filterPattern", "metricNamespace", "metricName"] as const)(
    "throws when %s is not set",
    (prop) => {
      expect(() => buildAndSynth((b) => b[prop](undefined as never))).toThrow(
        /MetricFilterBuilder "Errors" requires a logGroup, a filterPattern/,
      );
    },
  );

  it("throws when the ref to its log group resolves to undefined", () => {
    expect(() =>
      buildAndSynth((b) => b.logGroup(ref<LogGroupBuilderResult>("trail").get("logGroup")), {
        context: { trail: {} },
      }),
    ).toThrow(/"Errors": the ref passed to \.logGroup\(\) resolved to undefined/);
  });

  describe("default value", () => {
    it("can be overridden", () => {
      const { template } = buildAndSynth((b) => b.defaultValue(5));

      template.hasResourceProperties(METRIC_FILTER, {
        MetricTransformations: [Match.objectLike({ DefaultValue: 5 })],
      });
    });

    it("can be turned off", () => {
      const { template } = buildAndSynth((b) => b.defaultValue(undefined));

      template.hasResourceProperties(METRIC_FILTER, {
        MetricTransformations: [Match.objectLike({ DefaultValue: Match.absent() })],
      });
    });

    it("yields to dimensions, which AWS does not allow with it", () => {
      const { template } = buildAndSynth((b) => b.dimensions({ ErrorCode: "$.errorCode" }));

      template.hasResourceProperties(METRIC_FILTER, {
        MetricTransformations: [
          Match.objectLike({
            DefaultValue: Match.absent(),
            Dimensions: [{ Key: "ErrorCode", Value: "$.errorCode" }],
          }),
        ],
      });
    });

    it("stays when dimensions is empty", () => {
      const { template } = buildAndSynth((b) => b.dimensions({}));

      template.hasResourceProperties(METRIC_FILTER, {
        MetricTransformations: [
          Match.objectLike({ DefaultValue: METRIC_FILTER_DEFAULTS.defaultValue }),
        ],
      });
    });

    it("throws when set together with dimensions", () => {
      expect(() =>
        buildAndSynth((b) => b.defaultValue(0).dimensions({ ErrorCode: "$.errorCode" })),
      ).toThrow(/"Errors": \.defaultValue\(\) and \.dimensions\(\) are mutually exclusive/);
    });
  });

  describe("limits", () => {
    it.each([
      ["FilterPattern", (b) => b.filterPattern(FilterPattern.literal("x".repeat(1025)))],
      ["MetricName", (b) => b.metricName("Errors:All")],
      ["MetricNamespace", (b) => b.metricNamespace("My:App")],
      ["FilterName", (b) => b.filterName("errors*")],
    ] satisfies [string, (b: IMetricFilterBuilder) => unknown][])(
      "rejects an invalid %s",
      (property, configure) => {
        expect(() => buildAndSynth((b) => void configure(b))).toThrow(`MetricFilter ${property}`);
      },
    );

    it("accepts the empty pattern that matches every event", () => {
      const { template } = buildAndSynth((b) => b.filterPattern(FilterPattern.allEvents()));

      template.hasResourceProperties(METRIC_FILTER, { FilterPattern: "" });
    });

    // CDK's own check, pinned because the builder relies on it at every supported version.
    it("rejects a fourth dimension", () => {
      expect(() =>
        buildAndSynth((b) => b.dimensions({ a: "$.a", b: "$.b", c: "$.c", d: "$.d" })),
      ).toThrow(/maximum of 3 dimensions/);
    });

    it("skips a name that is an unresolved token", () => {
      expect(() =>
        buildAndSynth((b) => b.metricName(Lazy.string({ produce: () => "Errors" }))),
      ).not.toThrow();
    });
  });

  describe("alarms", () => {
    it("creates none by default", () => {
      const { result, template } = buildAndSynth();

      expect(result.alarms).toEqual({});
      template.resourceCountIs(ALARM, 0);
    });

    it("adds a custom alarm on the filter's metric", () => {
      const { result, template } = buildAndSynth(addMatchAlarm);

      expect(Object.keys(result.alarms)).toEqual(["matched"]);
      template.hasResourceProperties(ALARM, {
        Namespace: "MyApp",
        MetricName: "Errors",
        Statistic: "Sum",
        Threshold: 1,
        ComparisonOperator: "GreaterThanOrEqualToThreshold",
        TreatMissingData: "notBreaching",
      });
    });

    it("adds each entry of a set under its key", () => {
      const { result } = buildAndSynth((b) =>
        b.addAlarms({
          any: (a) => a.metric((f) => f.metric({ statistic: "Sum" })).threshold(0),
          many: (a) => a.metric((f) => f.metric({ statistic: "Sum" })).threshold(100),
        }),
      );

      expect(Object.keys(result.alarms)).toEqual(["any", "many"]);
    });

    it("preserves custom alarms across .copy()", () => {
      assertCopyPreservesState({
        factory: createErrorsBuilder,
        configure: (b) => {
          addMatchAlarm(b);
        },
        mutate: (b) => {
          b.addAlarm("second", (a) => a.metric((f) => f.metric()).threshold(5));
        },
        build: (b) => {
          const stack = newStack();
          return b.logGroup(new LogGroup(stack, "Logs")).build(stack, "Errors");
        },
        inspect: (r) => Object.keys(r.alarms).sort(),
      });
    });

    it("types a custom alarm read across components (type-level guard)", () => {
      assertAssignable<
        Alarm,
        WithCustomAlarms<MetricFilterBuilderResult, "matched">["alarms"]["matched"]
      >();
      assertAssignable<Lifecycle<MetricFilterBuilderResult>, IMetricFilterBuilder>();
    });
  });

  describe("alarm dimensions guard", () => {
    const DIMENSIONS = { Account: "$.recipientAccountId", ErrorCode: "$.errorCode" };

    /** The warnings on an alarm added to a filter with {@link DIMENSIONS}. */
    const warningsFor = (metric: (filter: MetricFilter) => AlarmMetric) =>
      warnings(
        buildAndSynth((b) =>
          b.dimensions(DIMENSIONS).addAlarm("watched", (a) => a.metric(metric).threshold(0)),
        ).stack,
      );

    it("warns, on the alarm, when its metric names none of the filter's dimensions", () => {
      const found = warningsFor((f) => f.metric({ statistic: "Sum" }));

      expect(found).toHaveLength(1);
      expect(found[0].path).toMatch(/ErrorsWatchedAlarm$/);
      expect(found[0].message).toContain(
        'MetricFilterBuilder "Errors": alarm "watched" gets no data',
      );
      expect(found[0].message).toContain("Account, ErrorCode dimension(s)");
      expect(found[0].message).toContain(METRIC_FILTER_ALARM_DIMENSIONS_WARNING_ID);
    });

    it("names only the dimensions left out", () => {
      const [{ message }] = warningsFor((f) =>
        f.metric({ dimensionsMap: { Account: "111122223333" } }),
      );

      expect(message).toContain("metric filter's ErrorCode dimension(s)");
    });

    it("looks inside a math expression", () => {
      const found = warningsFor(
        (f) => new MathExpression({ expression: "m * 2", usingMetrics: { m: f.metric() } }),
      );

      expect(found).toHaveLength(1);
    });

    it("is silent when every dimension has a value", () => {
      expect(
        warningsFor((f) =>
          f.metric({ dimensionsMap: { Account: "111122223333", ErrorCode: "AccessDenied" } }),
        ),
      ).toEqual([]);
    });

    it("is silent about another metric", () => {
      expect(
        warningsFor(() => new Metric({ namespace: "AWS/Logs", metricName: "IncomingBytes" })),
      ).toEqual([]);
    });

    it("is silent when the filter has no dimensions", () => {
      expect(warnings(buildAndSynth(addMatchAlarm).stack)).toEqual([]);
    });
  });
});

describe.each([
  {
    property: "filterPattern",
    accepts: ["", "x".repeat(1024)],
    rejects: ["x".repeat(1025)],
  },
  {
    property: "metricFilterName",
    accepts: ["iam changes", "x".repeat(512)],
    rejects: ["", "a:b", "a*b", "x".repeat(513)],
  },
  {
    property: "metricName",
    accepts: ["404Count", "Error rate (%)", "~", "x".repeat(255)],
    rejects: ["", "a:b", "a*b", "a$b", "Erreurs é", "x".repeat(256)],
  },
  {
    property: "metricNamespace",
    accepts: ["CloudTrail", "WebServer/404s", "My App", "a.b-c_d#e", "x".repeat(255)],
    rejects: ["", " ", " App", "My:App", "My*App", "My$App", "Café", "x".repeat(256)],
  },
] as const)("constraints.validate.$property", ({ property, accepts, rejects }) => {
  const validate = constraints.validate[property];

  it.each(accepts)("accepts %j", (value) => {
    expect(() => {
      validate(value);
    }).not.toThrow();
  });

  it.each(rejects)("rejects %j", (value) => {
    expect(() => {
      validate(value);
    }).toThrow();
  });
});
