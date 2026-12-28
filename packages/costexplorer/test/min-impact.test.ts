import { describe, it, expect } from "vitest";
import { Token } from "aws-cdk-lib";
import { newStack } from "@composurecdk/cdk-testing";
import { type MinImpact, toThresholdExpression } from "../src/min-impact.js";

const absolute = (value: string) => ({
  Dimensions: {
    Key: "ANOMALY_TOTAL_IMPACT_ABSOLUTE",
    MatchOptions: ["GREATER_THAN_OR_EQUAL"],
    Values: [value],
  },
});
const percentage = (value: string) => ({
  Dimensions: {
    Key: "ANOMALY_TOTAL_IMPACT_PERCENTAGE",
    MatchOptions: ["GREATER_THAN_OR_EQUAL"],
    Values: [value],
  },
});

function render(minImpact: MinImpact): unknown {
  const stack = newStack();
  return JSON.parse(stack.resolve(toThresholdExpression(stack, minImpact, "test")) as string);
}

describe("toThresholdExpression", () => {
  it("renders an absolute threshold alone", () => {
    expect(render({ absolute: 25 })).toEqual(absolute("25"));
  });

  it("renders a percentage threshold alone", () => {
    expect(render({ percentage: 150 })).toEqual(percentage("150"));
  });

  it("joins both with And by default", () => {
    expect(render({ absolute: 100, percentage: 40 })).toEqual({
      And: [absolute("100"), percentage("40")],
    });
  });

  it('joins both with Or for match "any"', () => {
    expect(render({ absolute: 100, percentage: 40, match: "any" })).toEqual({
      Or: [absolute("100"), percentage("40")],
    });
  });

  it("keeps decimals", () => {
    expect(render({ absolute: 12.5 })).toEqual(absolute("12.5"));
  });

  it.each([-1, 10_000_000_001, Number.NaN, Number.POSITIVE_INFINITY])("rejects %s", (value) => {
    expect(() => render({ absolute: value })).toThrow(/from 0 to 10,000,000,000/);
  });

  it("accepts 0 and the maximum", () => {
    expect(render({ absolute: 0, percentage: 10_000_000_000 })).toEqual({
      And: [absolute("0"), percentage("10000000000")],
    });
  });

  it("skips range checks for a token", () => {
    const stack = newStack();
    expect(() =>
      toThresholdExpression(stack, { absolute: Token.asNumber({ Ref: "Threshold" }) }, "test"),
    ).not.toThrow();
  });

  it("throws when neither threshold is given", () => {
    const stack = newStack();
    expect(() => toThresholdExpression(stack, {} as MinImpact, "test")).toThrow(
      /needs an absolute or a percentage threshold/,
    );
  });
});
