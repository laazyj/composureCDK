import { Effect, PolicyDocument, type PolicyStatement } from "aws-cdk-lib/aws-iam";
import { isStatementBuilder, type StatementBuilder } from "@composurecdk/iam";

/**
 * Builds a policy's document. Statement builders are built, then every
 * statement goes through `convert`, which holds its policy type's rules.
 *
 * @param label - Names the builder in the error message.
 * @throws If there are no statements, or `convert` rejects one.
 */
export function toPolicyDocument(
  label: string,
  statements: readonly (PolicyStatement | StatementBuilder)[],
  convert: (statement: PolicyStatement) => PolicyStatement,
): PolicyDocument {
  if (statements.length === 0) {
    throw new Error(`${label}: the policy has no statements. Add some with addStatements(...).`);
  }
  return new PolicyDocument({
    statements: statements.map((s) => convert(isStatementBuilder(s) ? s.build() : s)),
  });
}

/** Names a statement in an error message, by its `Sid` where it has one. */
export function describeStatement(statement: PolicyStatement): string {
  return statement.sid ? `statement "${statement.sid}"` : "a statement";
}

/**
 * Applies a policy's principal exemption to a statement. A `Deny` statement
 * that needs the exemption is copied first, so the caller's statement is
 * never changed. Any other statement is returned as it is.
 */
export function exemptPrincipals(
  statement: PolicyStatement,
  arnPatterns: readonly string[],
): PolicyStatement {
  if (arnPatterns.length === 0 || statement.effect !== Effect.DENY) return statement;

  // A negated operator with several values matches when the ARN matches none
  // of them, so the union exempts every listed principal. The union is
  // computed here because addCondition's merging differs across CDK versions.
  const arnNotLike = (statement.conditions as Record<string, Record<string, unknown>> | undefined)
    ?.ArnNotLike;
  const existing = arnNotLike?.["aws:PrincipalArn"];
  const exempt = statement.copy();
  exempt.addCondition("ArnNotLike", {
    ...arnNotLike,
    "aws:PrincipalArn": [...new Set([...toArray(existing), ...arnPatterns])],
  });
  return exempt;
}

function toArray(value: unknown): unknown[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}
