import type { Rule } from "eslint";
import { durationPropListener } from "./lib/duration-props.js";

/**
 * Flags a property that looks time-valued but is not typed `Duration` — a port
 * of awslint's `duration-prop-type`.
 *
 * CDK types every time-valued property `Duration`, so the unit is explicit at
 * the call site and conversions live in one place. The selector is awslint's,
 * narrowed to properties whose type could hold a time at all.
 *
 * See {@link https://github.com/laazyj/composureCDK/blob/main/packages/eslint-plugin/docs/rules/duration-prop-type.md | the rule documentation}.
 */
export const rule: Rule.RuleModule = {
  meta: {
    type: "suggestion",
    docs: {
      description: "A time-valued property must be typed `Duration` from `aws-cdk-lib`",
    },
    schema: [],
    messages: {
      notDuration:
        "`{{name}}` is named like a time value, so type it `Duration` from `aws-cdk-lib` (or " +
        "`Resolvable<Duration>`), as CDK types its own time-valued props. A bare number or " +
        "string leaves every caller to get the unit right.",
    },
  },
  create(ctx) {
    return durationPropListener(ctx, ({ name, key, hasDurationType }) => {
      if (!hasDurationType) ctx.report({ node: key, messageId: "notDuration", data: { name } });
    });
  },
};
