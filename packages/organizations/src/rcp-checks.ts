import { type PolicyStatement, StarPrincipal } from "aws-cdk-lib/aws-iam";
import { describeStatement, exemptPrincipals } from "./policy-statements.js";

/** The parts of a rendered statement that RCPs restrict. */
interface StatementJson {
  readonly Effect: string;
  readonly Principal?: unknown;
  readonly NotPrincipal?: unknown;
  readonly Action?: string | string[];
  readonly NotAction?: unknown;
  readonly Resource?: unknown;
  readonly NotResource?: unknown;
}

/**
 * Checks a statement is valid in an RCP, gives it the `"Principal": "*"`
 * every RCP statement needs, and applies the policy's principal exemption.
 * Changes are made to a copy, never to the caller's statement.
 *
 * @param builderLabel - Names the builder in error messages.
 * @throws If the statement breaks one of the
 * [RCP syntax rules](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_rcps_syntax.html),
 * or has no action or no resource.
 */
export function toResourceControlPolicyStatement(
  builderLabel: string,
  statement: PolicyStatement,
  exceptPrincipals: readonly string[],
): PolicyStatement {
  const label = `${builderLabel}: ${describeStatement(statement)}`;
  // Checked as rendered, because "*" and { "AWS": "*" } are both a principal
  // that matches everyone, and only the JSON tells them apart.
  const json = statement.toStatementJson() as StatementJson;
  const problem = findProblem(json);
  if (problem !== undefined) {
    throw new Error(
      `${label} ${problem} ` +
        `See https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_rcps_syntax.html.`,
    );
  }

  let complete = statement;
  if (json.Principal === undefined) {
    complete = statement.copy();
    // Not addAnyPrincipal(), which renders { "AWS": "*" }.
    complete.addPrincipals(new StarPrincipal());
  }
  const errors = complete.validateForResourcePolicy();
  if (errors.length > 0) throw new Error(`${label} is invalid: ${errors.join("; ")}`);

  return exemptPrincipals(complete, exceptPrincipals);
}

/** What stops AWS accepting the statement in an RCP, if anything does. */
function findProblem(json: StatementJson): string | undefined {
  if (json.Effect !== "Deny") {
    return `has the effect ${json.Effect}, but RCPs can only deny. Call deny() on it.`;
  }
  if (json.NotPrincipal !== undefined) {
    return (
      `has a NotPrincipal, which RCPs do not support. ` +
      `Exempt principals with an aws:PrincipalArn condition instead, or use exceptPrincipals().`
    );
  }
  if (json.Principal !== undefined && json.Principal !== "*") {
    return (
      `has a Principal that is not exactly "*", the only one RCPs support. ` +
      `(AnyPrincipal renders { "AWS": "*" }, which is not the same.) ` +
      `Leave the principal out, as the builder adds "*", and scope principals with a condition ` +
      `such as aws:PrincipalArn instead, or use exceptPrincipals().`
    );
  }
  if (json.NotAction !== undefined) {
    return `has a NotAction, which RCPs do not support. List the actions to deny instead.`;
  }
  if ([json.Action ?? []].flat().includes("*")) {
    return `has the action "*", which RCPs do not support. Name a service, as in "s3:*".`;
  }
  if (json.Resource === undefined && json.NotResource === undefined) {
    return `has no resource, and every RCP statement needs one. Use "*" to cover them all.`;
  }
  return undefined;
}
