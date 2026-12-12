import { describe, it, expect } from "vitest";
import { Alarm, Metric } from "aws-cdk-lib/aws-cloudwatch";
import { newStack } from "@composurecdk/cdk-testing";
import { alarmLabelsOf, labelAlarm } from "../src/alarm-labels.js";

function alarm(): Alarm {
  return new Alarm(newStack(), "Alarm", {
    metric: new Metric({ namespace: "Test", metricName: "Count" }),
    threshold: 1,
    evaluationPeriods: 1,
  });
}

describe("labelAlarm", () => {
  it("adds to the alarm's labels, replacing a name it already has", () => {
    const a = alarm();
    labelAlarm(a, { class: "system", team: "ingest" });
    labelAlarm(a, { class: "caller" });

    expect(alarmLabelsOf(a)).toEqual({ class: "caller", team: "ingest" });
  });

  it("reads as empty for an alarm with no labels, or none at all", () => {
    expect(alarmLabelsOf(alarm())).toEqual({});
    expect(alarmLabelsOf(undefined)).toEqual({});
  });

  it("keeps the labels under a global-registry symbol, so another copy of the package reads them", () => {
    const a = alarm();
    labelAlarm(a, { class: "caller" });

    const key = Symbol.for("composurecdk.cloudwatch.alarmLabels");
    expect((a as unknown as Record<symbol, unknown>)[key]).toEqual({ class: "caller" });
  });

  it("does not share the record it was given", () => {
    const a = alarm();
    const labels: Record<string, string> = { class: "caller" };
    labelAlarm(a, labels);
    labels.class = "system";

    expect(alarmLabelsOf(a)).toEqual({ class: "caller" });
    expect(Object.isFrozen(alarmLabelsOf(a))).toBe(true);
  });
});
