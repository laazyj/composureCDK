import type { Rule } from "eslint";
import { DURATION_SUFFIX, durationPropListener } from "./lib/duration-props.js";

/**
 * Flags a time-valued property whose name ends in a time-unit suffix — a port
 * of awslint's `duration-prop-name`.
 *
 * A `Duration` carries its own unit, so a suffix such as `Seconds` is redundant
 * on one and misleading once a number becomes a `Duration`. The selector is
 * awslint's, narrowed to properties whose type could hold a time at all.
 *
 * See {@link https://github.com/laazyj/composureCDK/blob/main/packages/eslint-plugin/docs/rules/duration-prop-name.md | the rule documentation}.
 */
export const rule: Rule.RuleModule = {
  meta: {
    type: "suggestion",
    docs: {
      description: "A time-valued property must not end in a time-unit suffix",
    },
    schema: [],
    messages: {
      unitSuffix:
        "`{{name}}` ends in a time-unit suffix. Type it `Duration` from `aws-cdk-lib`, which " +
        'carries its own unit, and drop the suffix (suggested name: "{{suggested}}").',
    },
  },
  create(ctx) {
    return durationPropListener(ctx, ({ name, key }) => {
      if (!DURATION_SUFFIX.test(name)) return;
      ctx.report({
        node: key,
        messageId: "unitSuffix",
        data: { name, suggested: name.replace(DURATION_SUFFIX, "") },
      });
    });
  },
};
