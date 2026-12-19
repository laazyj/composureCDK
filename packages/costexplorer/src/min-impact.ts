import { Stack, Token, Tokenization } from "aws-cdk-lib";
import type { IConstruct } from "constructs";

/** The largest threshold value Cost Explorer accepts. */
const MAX_IMPACT_THRESHOLD = 10_000_000_000;

/**
 * How two thresholds combine: `"all"` alerts only when an anomaly meets
 * both (`And`), `"any"` when it meets either (`Or`).
 */
export type ImpactMatch = "all" | "any";

/**
 * The smallest anomaly a subscription alerts on, by its total impact.
 *
 * - `absolute`: the anomaly's total cost impact, in the billing currency's
 *   units (`ANOMALY_TOTAL_IMPACT_ABSOLUTE`).
 * - `percentage`: its impact as a percentage of expected spend
 *   (`ANOMALY_TOTAL_IMPACT_PERCENTAGE`). It can exceed 100.
 *
 * An anomaly meets a threshold when its impact is greater than or equal to it.
 * Give one threshold or both; with both, `match` says whether an anomaly must
 * meet both or either. Anomalies under the threshold still appear in the
 * console and the `GetAnomalies` API.
 *
 * Rendered as the subscription's `ThresholdExpression`, never the deprecated
 * `Threshold`.
 *
 * @see https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-resource-ce-anomalysubscription.html#cfn-ce-anomalysubscription-thresholdexpression
 */
export type MinImpact =
  | {
      readonly absolute: number;
      readonly percentage?: number;
      /** @default "all" */
      readonly match?: ImpactMatch;
    }
  | {
      readonly absolute?: number;
      readonly percentage: number;
      /** @default "all" */
      readonly match?: ImpactMatch;
    };

/**
 * Serialises a {@link MinImpact} as a Cost Explorer `Expression` in JSON.
 *
 * @throws If a threshold is negative, above {@link MAX_IMPACT_THRESHOLD}, or not
 * a finite number, or if neither threshold is given.
 */
export function toThresholdExpression(
  scope: IConstruct,
  minImpact: MinImpact,
  describe: string,
): string {
  const clauses: object[] = [];
  if (minImpact.absolute !== undefined) {
    clauses.push(clause("absolute", minImpact.absolute, describe));
  }
  if (minImpact.percentage !== undefined) {
    clauses.push(clause("percentage", minImpact.percentage, describe));
  }
  if (clauses.length === 0) {
    throw new Error(`${describe}: minImpact needs an absolute or a percentage threshold.`);
  }

  const expression =
    clauses.length === 1 ? clauses[0] : { [minImpact.match === "any" ? "Or" : "And"]: clauses };
  return Stack.of(scope).toJsonString(expression);
}

function clause(what: "absolute" | "percentage", value: number, describe: string): object {
  if (!Token.isUnresolved(value)) {
    if (!Number.isFinite(value) || value < 0 || value > MAX_IMPACT_THRESHOLD) {
      throw new Error(
        `${describe}: the ${what} minImpact must be a number from 0 to ` +
          `${MAX_IMPACT_THRESHOLD.toLocaleString("en-US")}; got ${String(value)}.`,
      );
    }
  }
  return {
    Dimensions: {
      Key: `ANOMALY_TOTAL_IMPACT_${what.toUpperCase()}`,
      MatchOptions: ["GREATER_THAN_OR_EQUAL"],
      Values: [Tokenization.stringifyNumber(value)],
    },
  };
}
