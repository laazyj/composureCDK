import { type StringConstraint, validateString } from "@composurecdk/cloudformation";

declare const emailBrand: unique symbol;

/**
 * A validated email address for a Cost Anomaly Detection alert subscription.
 * Construct via {@link email}; the brand rejects bare strings where an `Email`
 * is required, so every address has been checked before it reaches
 * CloudFormation. A value holding an unresolved CDK token is branded
 * unchecked (ADR-0010 rule 6).
 */
export type Email = string & { readonly [emailBrand]: true };

/**
 * The anomaly subscriber email constraint. Email is a *format* rule rather
 * than a character-class one, so it carries an explicit `pattern` instead of
 * being built from `stringConstraint()`'s `charClass`. The pattern errs on the
 * side of acceptance: anything obviously not an email (whitespace, missing
 * `@`, missing TLD) is rejected. The 6 to 302 character bounds are the
 * Cost Explorer `Subscriber.Address` limits.
 *
 * Copied from `@composurecdk/budgets`' `email.ts`, with Cost Explorer's limits
 * in place of Budgets' 50-character cap. The domain is matched as
 * dot-separated labels to avoid an overlapping, super-linear quantifier.
 */
const EMAIL: StringConstraint = {
  name: "Cost Anomaly Detection subscriber email",
  pattern: /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/,
  minLength: 6,
  maxLength: 302,
  allowed: "an email address of the form local@domain.tld",
  source: "https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_Subscriber.html",
};

/** Validates an anomaly subscriber email against {@link EMAIL}. @throws on invalid input. */
export function validateEmail(value: string): void {
  validateString(value, EMAIL);
}

/**
 * Validates and brands a string as an {@link Email}. Surrounding whitespace is
 * trimmed before validation, so the branded value is exactly what AWS
 * receives.
 *
 * @throws If the input is not of the form `local@domain.tld`, or is outside
 * 6 to 302 characters.
 */
export function email(input: string): Email {
  const trimmed = input.trim();
  validateEmail(trimmed);
  return trimmed as Email;
}
