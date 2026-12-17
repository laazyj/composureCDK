import { type StringConstraint, validateString } from "@composurecdk/cloudformation";
import { Stack } from "aws-cdk-lib";
import {
  type IOpenIdConnectProvider,
  type OpenIdConnectPrincipal,
  OpenIdConnectProvider,
} from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";
import {
  createOpenIdConnectProviderBuilder,
  type IOpenIdConnectProviderBuilder,
} from "./open-id-connect-provider-builder.js";
import {
  createOidcProviderNativeBuilder,
  type IOidcProviderNativeBuilder,
} from "./oidc-provider-native-builder.js";
import {
  openIdConnectPrincipal,
  type OpenIdConnectPrincipalOptions,
} from "./open-id-connect-principal.js";

/**
 * GitHub Actions OIDC batteries, exposed under the `githubActions` sub-namespace
 * (`import { githubActions } from "@composurecdk/iam"`) to keep the
 * GitHub-specific surface isolated from the general IAM API.
 *
 * These helpers layer the GitHub constants on the general OIDC primitives
 * ({@link createOidcProviderNativeBuilder}, {@link createOpenIdConnectProviderBuilder},
 * {@link openIdConnectPrincipal})
 * so consumers stop hand-rolling the security-critical trust policy.
 *
 * @example
 * ```ts
 * import { compose, ref } from "@composurecdk/core";
 * import {
 *   createRoleBuilder,
 *   githubActions,
 *   type OidcProviderNativeBuilderResult,
 * } from "@composurecdk/iam";
 *
 * compose(
 *   {
 *     github: githubActions.nativeProvider(),
 *     deployRole: createRoleBuilder().assumedBy(
 *       ref("github", (r: OidcProviderNativeBuilderResult) =>
 *         githubActions.principal({
 *           owner: "acme",
 *           repo: "app",
 *           provider: r.provider,
 *           subjects: [githubActions.Subject.branch("main")],
 *         }),
 *       ),
 *     ),
 *   },
 *   { github: [], deployRole: ["github"] },
 * ).build(stack, "Ci");
 * ```
 *
 * @module
 */

/** The GitHub Actions OIDC issuer URL (the `iss` claim of its ID tokens). */
const GITHUB_OIDC_URL = "https://token.actions.githubusercontent.com";

/** The GitHub Actions issuer host, used to prefix trust-policy condition keys. */
const GITHUB_OIDC_ISSUER_HOST = "token.actions.githubusercontent.com";

/** The default audience (`aud`) for GitHub Actions → AWS STS federation. */
const GITHUB_OIDC_AUDIENCE = "sts.amazonaws.com";

/**
 * A GitHub user, organisation or repository ID: the decimal number GitHub
 * puts in the `repository_owner_id` and `repository_id` claims, which are
 * strings. GitHub IDs start at 1, so a leading zero would never match.
 */
const GITHUB_ID: Omit<StringConstraint, "name"> = {
  pattern: /^[1-9]\d*$/,
  allowed: 'decimal digits without a leading zero, as a string — e.g. "123456"',
  source:
    "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_iam-condition-keys.html#condition-keys-wif",
};

/**
 * Produces a GitHub OIDC `sub`-claim string for a `owner/repo` slug. This is
 * the trust-policy security boundary — it decides which workflows may assume
 * the role. Use the {@link Subject} constructors rather than hand-writing
 * these strings.
 *
 * {@link principal} may call a factory more than once: with `"<owner>/<repo>"`,
 * and, when given the IDs, with the `StringLike` pattern
 * `"*@<ownerId>/*@<repoId>"`. Build the claim from the argument rather than
 * from names captured elsewhere, and don't parse names out of it.
 */
export type SubjectFactory = (ownerRepo: string) => string;

/**
 * Type-safe constructors for GitHub Actions OIDC `sub` claims, covering the
 * standard workflow-scoping shapes.
 *
 * @see https://docs.github.com/en/actions/deployment/security-hardening-your-deployments/about-security-hardening-with-openid-connect#example-subject-claims
 *
 * @example
 * ```ts
 * githubActions.Subject.branch("main");        // repo:acme/app:ref:refs/heads/main
 * githubActions.Subject.pullRequest();         // repo:acme/app:pull_request
 * githubActions.Subject.environment("prod");   // repo:acme/app:environment:prod
 * githubActions.Subject.tag("v*");             // repo:acme/app:ref:refs/tags/v*
 * ```
 */
export const Subject = {
  /** A push to the named branch: `repo:<owner>/<repo>:ref:refs/heads/<name>`. */
  branch:
    (name: string): SubjectFactory =>
    (ownerRepo) =>
      `repo:${ownerRepo}:ref:refs/heads/${name}`,

  /** A push of the matching tag: `repo:<owner>/<repo>:ref:refs/tags/<pattern>`. */
  tag:
    (pattern: string): SubjectFactory =>
    (ownerRepo) =>
      `repo:${ownerRepo}:ref:refs/tags/${pattern}`,

  /** A pull-request run: `repo:<owner>/<repo>:pull_request`. */
  pullRequest: (): SubjectFactory => (ownerRepo) => `repo:${ownerRepo}:pull_request`,

  /** A deployment to the named GitHub Environment: `repo:<owner>/<repo>:environment:<name>`. */
  environment:
    (name: string): SubjectFactory =>
    (ownerRepo) =>
      `repo:${ownerRepo}:environment:${name}`,

  /** An escape hatch for any other claim suffix: `repo:<owner>/<repo>:<suffix>`. */
  custom:
    (suffix: string): SubjectFactory =>
    (ownerRepo) =>
      `repo:${ownerRepo}:${suffix}`,
} as const;

/**
 * Options for {@link principal}.
 */
export interface PrincipalOptions {
  /** The repository owner (user or organisation). */
  readonly owner: string;

  /** The repository name. */
  readonly repo: string;

  /**
   * The owner's numeric ID: `.owner.id` from `gh api repos/<owner>/<repo>`.
   * Give it with {@link repoId}, or not at all: with both, {@link principal}
   * pins the ID claims and accepts the immutable `sub` form.
   *
   * @default - no ID pins, and only the legacy `sub` form is accepted
   * @see https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_iam-condition-keys.html#condition-keys-wif
   */
  readonly ownerId?: string;

  /**
   * The repository's numeric ID: `.id` from `gh api repos/<owner>/<repo>`.
   * Give it with {@link ownerId}, or not at all.
   *
   * @default - no ID pins, and only the legacy `sub` form is accepted
   */
  readonly repoId?: string;

  /**
   * The GitHub OIDC provider the role federates with — build one with
   * {@link provider} or reference the account singleton with
   * {@link importProvider}. Any provider `openIdConnectPrincipal` accepts works.
   */
  readonly provider: OpenIdConnectPrincipalOptions["provider"];

  /**
   * The workflow scopes allowed to assume the role. **At least one is
   * required** — an empty list would trust every workflow in the repository's
   * account namespace. Build entries with {@link Subject}.
   *
   * @see https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/sec_permissions_reduce_permissions.html
   */
  readonly subjects: SubjectFactory[];

  /**
   * Override the audience (`aud`).
   *
   * @default "sts.amazonaws.com"
   */
  readonly audience?: string;

  /**
   * Further trust-policy conditions, keyed by operator — bare claim keys are
   * qualified with the GitHub issuer host. See
   * {@link OpenIdConnectPrincipalOptions.conditions}. Restating `aud`, `sub`,
   * or a pinned `repository_id` or `repository_owner_id` here with a different
   * value throws rather than loosening the guard.
   *
   * @default - no further conditions
   */
  readonly conditions?: OpenIdConnectPrincipalOptions["conditions"];
}

/**
 * Builds a GitHub Actions OIDC principal for `createRoleBuilder().assumedBy(...)`.
 *
 * Encodes the GitHub issuer host and pins the audience with `StringEquals`
 * while scoping `sub` with `StringLike`, so callers cannot accidentally pick
 * the wrong operator or forget the audience guard. The subject list is the
 * security boundary and must be non-empty.
 *
 * Given `ownerId` and `repoId`, it also pins the `repository_owner_id` and
 * `repository_id` claims with `StringEquals`, so a repository that takes over
 * a freed name cannot assume the role. And it calls each subject factory
 * twice, so `sub` matches both the legacy form and the immutable form
 * `repo:<owner>@<ownerId>/<repo>@<repoId>:…`, which a repository emits if it
 * was created on or after 15 July 2026, opts in, or is renamed or transferred
 * after that date. The immutable entry matches the names with `*`, so a
 * rename needs no redeploy.
 *
 * @throws when `subjects` is empty; when `owner`/`repo` is empty or contains
 * "/"; or when only one of `ownerId` and `repoId` is given, or either is not a
 * string of decimal digits.
 */
export function principal(opts: PrincipalOptions): OpenIdConnectPrincipal {
  for (const [label, value] of [
    ["owner", opts.owner],
    ["repo", opts.repo],
  ] as const) {
    if (!value || value.includes("/")) {
      throw new Error(
        `githubActions.principal: ${label} must be a non-empty value without "/" (got "${value}").`,
      );
    }
  }

  if (opts.subjects.length === 0) {
    throw new Error(
      "githubActions.principal: at least one subject is required. A GitHub OIDC principal " +
        "with no `sub` condition trusts every repository on GitHub. Scope it with " +
        "githubActions.Subject.branch(...), .pullRequest(), .environment(...), etc. See " +
        "https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/sec_permissions_reduce_permissions.html",
    );
  }

  const ids = pinnedIds(opts);
  const ownerRepos = [`${opts.owner}/${opts.repo}`];
  // Names can't contain "@", and GitHub encodes ":" in the claim's context as
  // "%3A", so a "*" can't reach past the real repository segment.
  if (ids) ownerRepos.push(`*@${ids.ownerId}/*@${ids.repoId}`);

  return openIdConnectPrincipal({
    provider: opts.provider,
    issuerHost: GITHUB_OIDC_ISSUER_HOST,
    stringEquals: {
      aud: opts.audience ?? GITHUB_OIDC_AUDIENCE,
      ...(ids && { repository_owner_id: ids.ownerId, repository_id: ids.repoId }),
    },
    // A factory that ignores its argument returns the same claim for each form.
    stringLike: {
      sub: [
        ...new Set(
          opts.subjects.flatMap((subject) => ownerRepos.map((ownerRepo) => subject(ownerRepo))),
        ),
      ],
    },
    conditions: opts.conditions,
  });
}

function pinnedIds(opts: PrincipalOptions): { ownerId: string; repoId: string } | undefined {
  const { ownerId, repoId } = opts;
  if (ownerId === undefined && repoId === undefined) return undefined;
  if (ownerId === undefined || repoId === undefined) {
    throw new Error(
      "githubActions.principal: give ownerId and repoId together, or neither: the immutable " +
        "`sub` form carries both.",
    );
  }
  for (const [label, value] of [
    ["ownerId", ownerId],
    ["repoId", repoId],
  ] as const) {
    // A number would pass the pattern once coerced, and its type says string.
    if (typeof value !== "string") {
      throw new Error(
        `githubActions.principal: ${label} must be a string, as the OIDC claim is (got ${typeof value}).`,
      );
    }
    validateString(value, { ...GITHUB_ID, name: `githubActions.principal ${label}` });
  }
  return { ownerId, repoId };
}

/**
 * A {@link createOpenIdConnectProviderBuilder | provider builder} preset with
 * the GitHub Actions issuer URL and audience. Every value stays overridable via
 * the fluent API.
 *
 * Only one GitHub OIDC provider may exist per account — if one already exists,
 * reference it with {@link importProvider} instead of building a second.
 *
 * Make it a component of the `compose()` that uses it: see the module example.
 * For a new provider, prefer {@link nativeProvider}, which declares the native
 * `AWS::IAM::OIDCProvider` with no custom-resource Lambda.
 */
export function provider(): IOpenIdConnectProviderBuilder {
  return createOpenIdConnectProviderBuilder()
    .url(GITHUB_OIDC_URL)
    .clientIds([GITHUB_OIDC_AUDIENCE]);
}

/**
 * A {@link createOidcProviderNativeBuilder | native provider builder} preset
 * with the GitHub Actions issuer URL and audience. Every value stays
 * overridable via the fluent API.
 *
 * Not a drop-in replacement for {@link provider} in a deployed stack: the
 * resource type changes, so CloudFormation would try to create a second
 * provider for the same URL. Migrate as the package README describes.
 *
 * Requires `aws-cdk-lib` 2.200.0 or later.
 */
export function nativeProvider(): IOidcProviderNativeBuilder {
  return createOidcProviderNativeBuilder().url(GITHUB_OIDC_URL).clientIds([GITHUB_OIDC_AUDIENCE]);
}

/**
 * Imports the account-singleton GitHub Actions OIDC provider by its
 * conventional ARN, so callers never hand-write the ARN format.
 *
 * @example
 * ```ts
 * const provider = githubActions.importProvider(stack, "GithubOidcProvider");
 * ```
 */
export function importProvider(scope: Construct, id: string): IOpenIdConnectProvider {
  const arn = `arn:aws:iam::${Stack.of(scope).account}:oidc-provider/${GITHUB_OIDC_ISSUER_HOST}`;
  return OpenIdConnectProvider.fromOpenIdConnectProviderArn(scope, id, arn);
}
