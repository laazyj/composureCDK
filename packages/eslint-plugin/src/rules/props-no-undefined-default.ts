import type { Rule } from "eslint";
import { dataTypeVisitor } from "./lib/data-types.js";

/**
 * Port of awslint's `props-no-undefined-default`: `@default undefined` is
 * rejected on a property of a data-type interface.
 *
 * It says what the value is, which the reader knows already, and not what
 * happens when the property is left out, which is what the tag is for.
 *
 * See {@link https://github.com/laazyj/composureCDK/blob/main/packages/eslint-plugin/docs/rules/props-no-undefined-default.md | the rule documentation}.
 */
export const rule: Rule.RuleModule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "`@default undefined` is rejected on a data-type property, as awslint's " +
        "`props-no-undefined-default` rejects it in aws-cdk-lib.",
    },
    schema: [],
    messages: {
      undefinedDefault:
        "`@default undefined` on `{{name}}` says what the value is, not what happens when it " +
        "is left out. Describe the behaviour instead: `@default - <behaviour>`.",
    },
  },
  create(ctx) {
    return dataTypeVisitor(ctx, ({ key, name, defaultTag }) => {
      if (defaultTag === "undefined") {
        ctx.report({ node: key, messageId: "undefinedDefault", data: { name } });
      }
    });
  },
};
