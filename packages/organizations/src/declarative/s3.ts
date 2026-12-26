import { type DeclarativePolicyContent, declarativePolicyContent } from "./content.js";

/** Options for {@link s3}. */
export interface S3PolicyOptions {
  /**
   * S3 Block Public Access, for every account the policy reaches. AWS sets
   * all four settings together, so there is no way to choose them singly.
   *
   * - `"all"` turns all four on.
   * - `"none"` turns all four off. It overrides an account's own settings
   *   too, so it isn't a way to leave the choice to accounts: for that, don't
   *   attach a policy.
   */
  readonly blockPublicAccess: "all" | "none";
}

/**
 * Content for an S3 policy (`S3_POLICY`), which sets S3 Block Public Access
 * across accounts and overrides what each account has set for itself.
 *
 * @example
 * ```ts
 * createDeclarativePolicyBuilder()
 *   .name("S3BlockPublic")
 *   .content(declarative.s3({ blockPublicAccess: "all" }))
 *   .attachTo([target.ou("ou-ab12-cdef3456")]);
 * ```
 *
 * @see https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_s3_syntax.html
 */
export function s3({ blockPublicAccess }: S3PolicyOptions): DeclarativePolicyContent {
  return declarativePolicyContent("S3_POLICY", {
    s3_attributes: { public_access_block_configuration: { "@@assign": blockPublicAccess } },
  });
}
