import type { Rule } from "eslint";
import { dataTypeVisitor } from "./lib/data-types.js";

/**
 * Port of awslint's `props-default-doc`: an optional property of a data-type
 * interface must document its default with a `@default` tag.
 *
 * Keeps ComposureCDK's props documented the way `aws-cdk-lib`'s are, so a
 * reader moving between the two finds the default in the same place.
 *
 * See {@link https://github.com/laazyj/composureCDK/blob/main/packages/eslint-plugin/docs/rules/props-default-doc.md | the rule documentation}.
 */
export const rule: Rule.RuleModule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "An optional property of a data-type interface documents its default with `@default`, " +
        "as awslint's `props-default-doc` requires in aws-cdk-lib.",
    },
    schema: [],
    messages: {
      missingDefault:
        "Optional property `{{name}}` has no `@default` tag. Add one that says what happens " +
        'when it is left out: a value (`@default true`, `@default "MONTHLY"`) or ' +
        "`@default - <behaviour>`, even when the AWS service rather than the builder decides it.",
    },
  },
  create(ctx) {
    return dataTypeVisitor(ctx, ({ key, name, optional, defaultTag }) => {
      if (optional && defaultTag === undefined) {
        ctx.report({ node: key, messageId: "missingDefault", data: { name } });
      }
    });
  },
};
