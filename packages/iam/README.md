# @composurecdk/iam

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

IAM role, customer-managed policy, and policy-statement builders for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

This package provides fluent builders for the most commonly configured IAM resources and centralises least-privilege guardrails so that consuming packages (Lambda, Budgets, SNS topic policies, …) do not have to reinvent them.

## Role Builder

```ts
import { createRoleBuilder, createStatementBuilder } from "@composurecdk/iam";
import { ServicePrincipal } from "aws-cdk-lib/aws-iam";

const role = createRoleBuilder()
  .assumedBy(new ServicePrincipal("lambda.amazonaws.com"))
  .description("Execution role for the budget remediation Lambda")
  .addInlinePolicyStatements("StopEC2", [
    createStatementBuilder()
      .allow()
      .actions(["ec2:StopInstances", "ec2:DescribeInstances"])
      .resources(["*"])
      .allowWildcardResources(true),
  ])
  .build(stack, "StopEC2Role");
```

Every [RoleProps](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_iam.RoleProps.html) property is available as a fluent setter. `assumedBy` and `permissionsBoundary` additionally accept a `Resolvable` (`Resolvable<IPrincipal>` and `Resolvable<IManagedPolicy>`), so a sibling component can supply the trust principal or boundary policy via `ref(...)`.

### Defaults

| Property             | Default             | Rationale                                                                                                     |
| -------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------- |
| `maxSessionDuration` | `Duration.hours(1)` | Short-lived credentials reduce the blast radius of leaked sessions. See AWS Well-Architected Security pillar. |

Exported as `ROLE_DEFAULTS`.

### Result

```ts
interface RoleBuilderResult {
  role: Role;
  inlinePolicies: Record<string, PolicyDocument>; // keyed by the name passed to addInlinePolicyStatements
}
```

Inline policies are embedded in the underlying `AWS::IAM::Role` resource via its native `Policies` array — no separate `AWS::IAM::Policy` resources are created.

## Managed Policy Builder

```ts
import { createManagedPolicyBuilder } from "@composurecdk/iam";

const boundary = createManagedPolicyBuilder()
  .managedPolicyName("ops-boundary")
  .addStatements([
    createStatementBuilder()
      .allow()
      .actions(["s3:GetObject"])
      .resources(["arn:aws:s3:::my-bucket/*"]),
  ])
  .build(stack, "OpsBoundary");
```

## Statement Builder

`createStatementBuilder()` is a fluent wrapper around the CDK [PolicyStatement](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_iam.PolicyStatement.html). Unlike the other builders in this package it is **not** a `Lifecycle` — its `build()` method returns a `PolicyStatement` synchronously.

### Wildcard guard

By default, `Allow` statements with `resources: ["*"]` fail with `WildcardResourceError`. Opt in explicitly with `.allowWildcardResources(true)` when an action genuinely requires unrestricted scope (such as `ec2:DescribeInstances`, which does not support resource-level permissions).

```ts
createStatementBuilder()
  .allow()
  .actions(["ec2:DescribeInstances"])
  .resources(["*"])
  .allowWildcardResources(true);
```

### Accepting statements in your own builder

If your builder accepts statements the way this package's builders do, as `(PolicyStatement | StatementBuilder)[]`, use `isStatementBuilder` to tell them apart and build only the builders:

```ts
import { isStatementBuilder } from "@composurecdk/iam";

const resolved = statements.map((s) => (isStatementBuilder(s) ? s.build() : s));
```

Don't use `instanceof StatementBuilder`: with the ESM and CommonJS copies of this package both loaded, it misses a builder from the other copy, which then skips `build()` and the wildcard guard ([why](https://github.com/laazyj/composureCDK/blob/main/packages/eslint-plugin/docs/rules/no-realm-bound-instanceof.md)).

## Service Role Helper

```ts
import { createServiceRoleBuilder } from "@composurecdk/iam";

const lambdaRole = createServiceRoleBuilder("lambda.amazonaws.com")
  .description("Execution role for StopEC2 Lambda")
  .addInlinePolicyStatements("StopEC2", [/* statements */]);
```

Thin sugar over `createRoleBuilder().assumedBy(new ServicePrincipal(...))`.

## OIDC Federation

Let any OpenID Connect provider — GitHub Actions, GitLab, an EKS cluster, and so on — assume a role via `sts:AssumeRoleWithWebIdentity`, without long-lived credentials and without hand-writing the trust-policy condition map.

Build (or import) a provider, then scope a role's trust policy with `openIdConnectPrincipal()`. It prefixes each bare claim key with the issuer host (so you pass `aud`, not `oidc.example.com:aud`) and maps `stringEquals`/`stringLike` onto the trust-policy operators. `issuerHost` is the issuer URL without `https://`, keeping any path (as an EKS issuer has); passing the URL itself throws. A key that already contains `:` — a global or STS key such as `sts:RoleSessionName`, or a claim key already carrying the issuer host — passes through unprefixed:

```ts
import {
  createOpenIdConnectProviderBuilder,
  openIdConnectPrincipal,
  createRoleBuilder,
} from "@composurecdk/iam";

const { provider } = createOpenIdConnectProviderBuilder()
  .url("https://oidc.example.com")
  .clientIds(["sts.amazonaws.com"])
  .build(stack, "OidcProvider");

const principal = openIdConnectPrincipal({
  provider,
  issuerHost: "oidc.example.com",
  stringEquals: { aud: "sts.amazonaws.com" },
  stringLike: { sub: ["repo:acme/app:ref:refs/heads/main"] },
});

createRoleBuilder().assumedBy(principal).build(stack, "DeployRole");
```

`stringEquals` and `stringLike` are shorthand for the two common operators. For any other, use `conditions`, keyed by operator; its keys are qualified by the same rule. A multi-valued claim such as `amr` needs a set operator, and an exclusion needs a negated one:

```ts
const principal = openIdConnectPrincipal({
  provider,
  issuerHost: "oidc.example.com",
  stringEquals: { aud: "sts.amazonaws.com" },
  conditions: {
    "ForAnyValue:StringLike": { amr: "mfa" }, // → oidc.example.com:amr
    StringNotLike: { sub: "repo:acme/app:pull_request" }, // → oidc.example.com:sub
    "ForAllValues:StringEquals": { "aws:TagKeys": ["team"] }, // passes through
  },
});
```

The operator is a typed union, so a typo fails to compile; overlapping operators merge, and one key given two different sets of values throws (`"x"` and `["x"]` are the same set, as IAM reads them). Prefer this to CDK's `.withConditions(...)`, which takes keys verbatim and lets a later value for the same key silently win. `.withSessionTags()` on the returned principal adds `sts:TagSession`.

A value can name a token claim too — to pin the session name to the caller's subject, say. `oidcClaim()` writes the policy variable for you, qualified by the same rule as keys, so the issuer host is not hand-typed on the value side either. IAM substitutes policy variables only under `String*` and `Arn*` operators, so a reference under any other operator throws:

```ts
import { oidcClaim } from "@composurecdk/iam";

openIdConnectPrincipal({
  provider,
  issuerHost: "oidc.example.com",
  stringEquals: { aud: "sts.amazonaws.com" },
  conditions: {
    StringEquals: { "sts:RoleSessionName": oidcClaim("sub") }, // → "${oidc.example.com:sub}"
  },
});
```

The builder wraps the L2 [OpenIdConnectProvider](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_iam.OpenIdConnectProvider.html), which auto-fetches the provider's root-CA thumbprint, so a URL and audience are usually all you need.

`provider` takes whatever CDK's own `OpenIdConnectPrincipal` takes, so on a current `aws-cdk-lib` an [`OidcProviderNative`](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_iam.OidcProviderNative.html) works as well. It maps straight onto `AWS::IAM::OIDCProvider` with no custom-resource Lambda, and IAM no longer needs a thumbprint for most issuers, so prefer it when you do not need the builder.

### GitHub Actions

GitHub Actions is the common case, so its issuer, audience, and `sub`-claim shapes are provided as batteries under the `githubActions` sub-namespace — a thin layer over the primitives above, kept isolated from the general IAM API:

```ts
import { compose, ref } from "@composurecdk/core";
import {
  createRoleBuilder,
  githubActions,
  type OpenIdConnectProviderBuilderResult,
} from "@composurecdk/iam";

compose(
  {
    github: githubActions.provider(),
    deployRole: createRoleBuilder().assumedBy(
      ref("github", (r: OpenIdConnectProviderBuilderResult) =>
        githubActions.principal({
          owner: "acme",
          repo: "app",
          provider: r.provider,
          subjects: [githubActions.Subject.branch("main")],
        }),
      ),
    ),
  },
  { github: [], deployRole: ["github"] },
).build(stack, "Ci");
```

The provider is a component, so the role's dependency on it is in the map. In an app that already has a deployed provider or role, wrap each in `at()` with its current id, so composing them doesn't replace them.

A role that can deploy should trust only the branches that deploy. Code from a pull request runs before review, and the workflow file that gates it is the pull request's own, so give pull requests a separate role that can do no more than the review needs, such as assuming CDK's lookup role for `cdk diff` ([CDK bootstrap roles](#cdk-bootstrap-roles)).

`githubActions.principal()` pins the `aud` claim with `StringEquals` and scopes `sub` with `StringLike`, and requires at least one subject — a principal with no `sub` condition would trust every repository on GitHub. Further conditions go in `conditions`, as for `openIdConnectPrincipal()`. Build subjects with `Subject.branch(name)`, `.tag(pattern)`, `.pullRequest()`, `.environment(name)`, or `.custom(suffix)`.

Only one GitHub provider is allowed per account; if it already exists, reference it instead of creating a second with `githubActions.importProvider(stack, "GithubOidcProvider")`.

## CDK bootstrap roles

A CI job runs `cdk deploy` or `cdk diff` by assuming the roles `cdk bootstrap` created. `cdkBootstrapGrants.assume()` lets a role assume exactly those it names, so you don't write the `cdk-<qualifier>-<role>-role-<account>-<region>` ARNs by hand:

```ts
import { cdkBootstrapGrants, createRoleBuilder, githubActions } from "@composurecdk/iam";

// Every region the app deploys to.
const regions = ["eu-west-2", "us-east-1"];

// Deploys from main.
createRoleBuilder()
  .assumedBy(
    githubActions.principal({
      owner,
      repo,
      provider,
      subjects: [githubActions.Subject.branch("main")],
    }),
  )
  .grant(cdkBootstrapGrants.assume(["deploy", "file-publishing", "lookup"], { regions }));

// Runs a pull request's template-only `cdk diff`, and can change nothing.
createRoleBuilder()
  .assumedBy(
    githubActions.principal({
      owner,
      repo,
      provider,
      subjects: [githubActions.Subject.pullRequest()],
    }),
  )
  .grant(cdkBootstrapGrants.assume(["lookup"], { regions }));
```

The roles are `deploy`, `file-publishing`, `image-publishing` and `lookup`. Name only those the job uses: `image-publishing` only for an app with container image assets. `lookup` is read-only and can't decrypt with KMS, so it is the one to give a role that unreviewed code can assume. A change-set `cdk diff` needs `deploy`, so that role runs a template-only diff instead. That diff doesn't show what CloudFormation will replace; diff the synthesized templates for that ([PATH-2](https://github.com/laazyj/composureCDK/blob/main/docs/guide/principles.md#path-2-prove-a-layout-refactor-is-a-pure-refactor)). `cfn-exec` isn't offered, because CloudFormation assumes it, not CI.

The grant gives one exact ARN for each role, account and region:

| Option      | Default                                                                      |
| ----------- | ---------------------------------------------------------------------------- |
| `accounts`  | The account of the grantee's stack.                                          |
| `regions`   | Required: every region the app deploys to.                                   |
| `qualifier` | The app's `@aws-cdk/core:bootstrapQualifier` context; otherwise `hnb659fds`. |

A qualifier set on one stack's synthesizer isn't read, because the CI role's stack usually isn't the one it deploys; pass `qualifier` instead. `regions` has no default because the CI role's stack is in one region and the app often deploys to more: defaulting to that stack's region would fail with `AccessDenied` at the first deploy to another region. Reaching beyond the stack's own account means listing `accounts`, which replaces the default, so include the stack's own account if CI deploys there too. A wildcard throws in any option or in the context's qualifier, because `arn:aws:iam::*:…` reaches every account whose bootstrap trusts this one (`cdk bootstrap --trust`).

The statement goes into the role's default policy (`AWS::IAM::Policy`), as any grant does, so replacing a hand-written `addInlinePolicyStatements` entry moves the policy and keeps the role.
