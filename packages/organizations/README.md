# @composurecdk/organizations

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

AWS Organizations builders for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

This package has a builder for [**organizational units**](#organizational-unit-builder) (OUs), and one for each of these kinds of policy:

| Builder                                                                    | Policies                                                                                                                                                                                   | Written as                          |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| [`createServiceControlPolicyBuilder()`](#service-control-policy-builder)   | Service control policies (SCPs)                                                                                                                                                            | IAM statements                      |
| [`createResourceControlPolicyBuilder()`](#resource-control-policy-builder) | Resource control policies (RCPs)                                                                                                                                                           | IAM statements, with stricter rules |
| [`createDeclarativePolicyBuilder()`](#declarative-policy-builder)          | [Declarative policies](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies.html): S3, EC2, AI services opt-out, and every other type through `declarative.raw` | One settings document               |

CDK ships no Organizations L2, so each builder wraps an L1 construct, [`CfnPolicy`](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_organizations.CfnPolicy.html) or [`CfnOrganizationalUnit`](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_organizations.CfnOrganizationalUnit.html), following the same pattern as `@composurecdk/budgets`: typed setters, synth-time validation, and builder tags. [`organizationsPolicy`](#organizationspolicy) checks the policies in an app against each other.

## Before you deploy

- **Deploy from the management account**, or from a member account that is a [delegated administrator for policy management](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_delegate_policies.html). `CreatePolicy` and `AttachPolicy` work nowhere else. Organizational units can only be created from the management account.
- **Enable each policy type on the root** first. This is [a one-time step](https://docs.aws.amazon.com/organizations/latest/userguide/enable-policy-type.html) for each type you use, done in the console or with `aws organizations enable-policy-type --root-id r-xxxx --policy-type SERVICE_CONTROL_POLICY` (or `RESOURCE_CONTROL_POLICY`, `S3_POLICY`, and so on). CloudFormation has no resource for it, and the builders do not automate it: `DisablePolicyType` detaches every policy of that type in the organization, so no single stack should own it.
- **Turn on termination protection** for the stack that holds your organization's guardrails. Deleting that stack detaches every policy in it.
- **Validate SCPs and RCPs before deploying.** Pass the policy's `Content` from the synthesised template to IAM Access Analyzer's [`ValidatePolicy`](https://docs.aws.amazon.com/access-analyzer/latest/APIReference/API_ValidatePolicy.html), with `aws accessanalyzer validate-policy --policy-type SERVICE_CONTROL_POLICY --policy-document file://content.json` (or `RESOURCE_CONTROL_POLICY`). The builders don't call it, because synth stays offline.

## How SCPs behave

SCPs [grant nothing](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps.html). They set the most an identity policy in a member account can allow. A `Deny` anywhere on the path from the root to the account wins, and an action must be allowed at every level.

- **Start with deny lists.** Leave the AWS-managed `FullAWSAccess` SCP attached everywhere and add `Deny` policies alongside it. That is AWS's recommended starting point. The builder never detaches `FullAWSAccess`. If you move to allow lists, managing `FullAWSAccess` is your job: removing it without an `Allow` replacement blocks every action in the affected accounts.
- **SCPs do not apply to the management account**, nor to service-linked roles. Attaching a policy to the root does not protect the management account.
- **Test on a test OU first.** Attach a new SCP to an OU holding a test account before attaching it to production OUs or the root. AWS [strongly recommends](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps.html) against attaching an SCP to the root without that testing. [`organizationsPolicy`](#organizationspolicy) can enforce it.

## Service Control Policy Builder

```ts
import { createStatementBuilder } from "@composurecdk/iam";
import { createServiceControlPolicyBuilder, target } from "@composurecdk/organizations";

const { policy, document } = createServiceControlPolicyBuilder()
  .name("SandboxGuardrails")
  .description("Guardrails for the sandbox OU")
  .addStatements([
    createStatementBuilder()
      .sid("DenyLeaveOrg")
      .deny()
      .actions(["organizations:LeaveOrganization"])
      .resources(["*"]),
    createStatementBuilder()
      .sid("DenyLargeInstances")
      .deny()
      .actions(["ec2:RunInstances"])
      .resources(["arn:aws:ec2:*:*:instance/*"])
      .conditions({ StringNotLike: { "ec2:InstanceType": ["t3.*", "t4g.*"] } }),
  ])
  .exceptPrincipals(["arn:aws:iam::*:role/OrganizationAccountAccessRole"])
  .attachTo([target.ou("ou-ab12-cdef3456")])
  .tag("project", "sandbox")
  .build(stack, "SandboxGuardrails");
```

`Type` is always `SERVICE_CONTROL_POLICY`. The result exposes the `CfnPolicy` and the `PolicyDocument` that is its `Content`.

| Method                         | Purpose                                                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `name(string)`                 | The policy's `Name`. Required; 1 to 128 characters.                                                                     |
| `description(string)`          | The policy's `Description`. Up to 512 characters.                                                                       |
| `addStatements([...])`         | Statements, as `@composurecdk/iam` statement builders or CDK `PolicyStatement`s. Repeated calls add to the list.        |
| `exceptPrincipals([...])`      | Exempts principals, such as break-glass and pipeline roles, from every `Deny` statement. See [Statements](#statements). |
| `attachTo([...])`              | The policy's `TargetIds`. See [Targets](#targets). Calls add to the list.                                               |
| `detached()`                   | Creates the policy without attaching it. See below.                                                                     |
| `tag(key, value)` / `tags({})` | Tags the policy.                                                                                                        |

### Statements

Statements are IAM statements: SCPs [support the full IAM policy language](https://aws.amazon.com/about-aws/whats-new/2025/09/aws-organizations-iam-language-service-control-policies/). A statement builder's wildcard-resource guard still runs, which matters for allow-list SCPs: an `Allow` on `"*"` needs `allowWildcardResources(true)`.

`Principal` and `NotPrincipal` are the one part of the IAM grammar SCPs [do not support](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps_syntax.html). Scope principals with an `aws:PrincipalArn` condition instead. `exceptPrincipals` writes one, `ArnNotLike: { "aws:PrincipalArn": [...] }`, on every `Deny` statement. It merges with any conditions a statement already has, and leaves the caller's `PolicyStatement` unchanged.

### Targets

`attachTo` takes `target.root(id)`, `target.ou(id)` and `target.account(id)`, or a `ref` to a sibling that produces one. The three constructors check the ID's format where you call them, so a typo fails at synth with the expected format in the message, not at deploy. A value holding an unresolved token is passed through unchecked. The builder checks every target again at build, which also covers values from a `ref`.

For an OU the app creates, attach to the [organizational unit builder](#organizational-unit-builder)'s `target` with a `ref`. For one it doesn't, pass its ID in, for example from configuration.

### Synth-time checks

`build()` throws when:

- `name` is unset, or the name or description is too long;
- the policy has no statements;
- a statement has a `Principal` or `NotPrincipal`, or no action;
- a target ID is malformed;
- the policy has no targets and `detached()` wasn't called, or has targets and `detached()` was called.

Synthesis fails when the document is longer than `SERVICE_CONTROL_POLICY_QUOTAS.maxCharacters`. That's 10,240 characters, measured as CloudFormation sends the document: resolved, so merged where `@aws-cdk/aws-iam:minimizePolicies` is on, and minified. AWS [raised the limit from 5,120 in May 2026](https://aws.amazon.com/about-aws/whats-new/2026/05/aws-organizations-increased-scp-quotas/). The check runs at synthesis, so it also counts statements added to the returned `document` after `build()`. It is skipped when the document holds an unresolved token.

**Why a policy with no targets throws.** A detached SCP deploys and does nothing, and nothing reports that it does nothing. Call `detached()` when you mean it, for example to stage a policy before you attach it.

### Attachment slots

Each root, OU and account can have [at most 10 SCPs attached](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_reference_limits.html), and `FullAWSAccess` takes one of them. To save attachment slots, put several unrelated statements in one policy. The size check is what makes this safe. A builder sees only its own policy, so [`organizationsPolicy`](#organizationspolicy) counts the slots across the app.

## Organizational Unit Builder

```ts
import { compose, ref } from "@composurecdk/core";
import {
  createOrganizationalUnitBuilder,
  createServiceControlPolicyBuilder,
  type OrganizationalUnitBuilderResult,
  scpGuardrails,
  target,
} from "@composurecdk/organizations";

const ou = (key: string) => ref(key, (r: OrganizationalUnitBuilderResult) => r.target);

compose(
  {
    sites: createOrganizationalUnitBuilder().name("Sites").parent(target.root("r-ab12")),
    prod: createOrganizationalUnitBuilder().name("Prod").parent(ou("sites")),
    sitesBaseline: createServiceControlPolicyBuilder()
      .name("SitesBaseline")
      .addStatements([scpGuardrails.denyLeaveOrganization()])
      .attachTo([ou("sites")]),
  },
  { sites: [], prod: ["sites"], sitesBaseline: ["sites"] },
);
```

The result exposes the `CfnOrganizationalUnit` and the OU's `target`, its ID from the resource's `Ref`. Pass `target` through a `ref` to a policy's `attachTo`, or to a child OU's `parent`.

| Method                         | Purpose                                                                                                  |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `name(string)`                 | The OU's `Name`. Required; 1 to 128 characters. Renaming updates the OU in place.                        |
| `parent(target)`               | The root or OU to create it in: `target.root(id)`, `target.ou(id)` or a `ref`. Required; not an account. |
| `removalPolicy(RemovalPolicy)` | What happens to the OU when it leaves the stack or is replaced. Defaults to `RETAIN`; see below.         |
| `tag(key, value)` / `tags({})` | Tags the OU.                                                                                             |

**Retained by default.** An OU outlives the stack that declares it: accounts live in it, and policies are attached to it. Removing it from the code leaves it in the organization. CloudFormation's own default, `Delete`, fails while the OU holds accounts or child OUs. Set `RemovalPolicy.DESTROY` for a short-lived OU.

**Keep its logical ID.** Organizations rejects a second OU with the same name under the same parent, so an OU behaves like a resource with a fixed name. A change to its construct path, such as a renamed compose key or a move into a nested `compose()`, creates a new OU with the old name, and the deploy fails with `DuplicateOrganizationalUnitException`. Before you move one that is deployed, pin it with `at()` from `@composurecdk/core`, or `overrideLogicalIds` from `@composurecdk/cloudformation`.

**Changing `parent` replaces the OU.** CloudFormation can't move one. It creates a new, empty OU under the new parent, and the policies attached by `ref` follow it. The old OU is retained with its accounts; move them, then delete it.

**Accounts aren't moved by CloudFormation.** Move an existing account with `aws organizations move-account`. An account created with `AWS::Organizations::Account` is created in the OU its `ParentIds` names. CloudFormation [retains that resource by default](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-organizations-account.html).

**Nesting.** With SCPs enabled, OUs nest at most [five levels](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-organizations-organizationalunit.html) below the root. The builder doesn't check the depth.

## SCP guardrails

`scpGuardrails.*` are curated `Deny` statements for the common deny-list SCPs. Each call returns a fresh `@composurecdk/iam` statement builder, so a guardrail can be its own policy or share one with others:

```ts
import {
  createServiceControlPolicyBuilder,
  scpGuardrails,
  target,
} from "@composurecdk/organizations";

// Org-wide baseline, in one policy (see Attachment slots).
createServiceControlPolicyBuilder()
  .name("OrgBaseline")
  .addStatements([
    scpGuardrails.denyLeaveOrganization(),
    scpGuardrails.denyIamUsers(),
    scpGuardrails.denyDisablingSecurityServices(),
  ])
  .attachTo([target.root("r-ab12")]);

// Sandbox OU only.
createServiceControlPolicyBuilder()
  .name("SandboxLimits")
  .addStatements([
    scpGuardrails.restrictRegions(["eu-west-2"]),
    scpGuardrails.restrictInstanceTypes(["t3.*", "t4g.*"]),
  ])
  .attachTo([target.ou("ou-ab12-cdef3456")]);
```

| Guardrail                         | Denies                                                                                                                                                                                                               |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `denyLeaveOrganization()`         | `organizations:LeaveOrganization`.                                                                                                                                                                                   |
| `denyIamUsers()`                  | Creating IAM users, access keys and console passwords, so access goes through IAM Identity Center and roles. Existing users are untouched.                                                                           |
| `denyDisablingSecurityServices()` | Stopping, deleting or narrowing CloudTrail, AWS Config and GuardDuty. This includes `cloudtrail:UpdateTrail` and `cloudtrail:PutEventSelectors`, and both the current and deprecated GuardDuty disassociate actions. |
| `restrictRegions(regions, opts?)` | Every action requested outside `regions`, except the global services in `scpGuardrails.GLOBAL_SERVICE_ACTIONS`. `opts.exemptActions` adds to that list.                                                              |
| `restrictInstanceTypes(types)`    | `ec2:RunInstances` for instance types outside `types`. Entries can be wildcards (`"t4g.*"`), matched with `StringNotLike`.                                                                                           |

They are for service control policies only. `restrictRegions` uses `NotAction`, which resource control policies [don't support](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_rcps_syntax.html). The set used to be called `guardrails`. That name still works, but is deprecated and will be removed in a later breaking release.

Each factory's JSDoc links the AWS example it follows. Extend one with the statement builder's setters, or write your own statements alongside them. The set is kept small on purpose, because each list needs maintaining as AWS adds actions and services.

**`scpGuardrails.GLOBAL_SERVICE_ACTIONS` includes `budgets:*`.** Budgets is a global service served from `us-east-1`. Without the exemption, a region-pinned account could not deploy an `AWS::Budgets::Budget`, a cost kill-switch for example.

## Resource Control Policy Builder

An SCP limits what the principals in your accounts can do. A **resource control policy** (RCP) limits what can be done to the resources in your accounts, [whoever is asking](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_rcps.html), including principals outside your organization. Like SCPs, RCPs grant nothing, and they don't affect the management account's resources or service-linked roles.

```ts
import { createStatementBuilder } from "@composurecdk/iam";
import { createResourceControlPolicyBuilder, target } from "@composurecdk/organizations";

createResourceControlPolicyBuilder()
  .name("OrgIdentitiesOnly")
  .addStatements([
    createStatementBuilder()
      .sid("DenyOutsideOrg")
      .deny()
      .actions(["s3:*", "sqs:*"])
      .resources(["*"])
      .conditions({
        StringNotEqualsIfExists: { "aws:PrincipalOrgID": "o-exampleorgid" },
        BoolIfExists: { "aws:PrincipalIsAWSService": "false" },
      }),
  ])
  .exceptPrincipals(["arn:aws:iam::111122223333:role/Partner"])
  .attachTo([target.ou("ou-ab12-cdef3456")])
  .build(stack, "OrgIdentitiesOnly");
```

The methods are the same as the [SCP builder's](#service-control-policy-builder), and so are the target, name and size checks. For the common data perimeter statements, use [`dataPerimeter.*`](#data-perimeter-statements) instead of writing them. `Type` is always `RESOURCE_CONTROL_POLICY`.

- **RCPs cover only [the services AWS lists](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_rcps.html#rcp-supported-services).** The builder doesn't check actions against that list, because it changes.
- **The quotas are tighter.** A document can be [at most 5,120 characters](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_reference_limits.html), and each root, OU and account can have at most 5 RCPs. `RCPFullAWSAccess` always takes one, which leaves 4.

### RCP statements

RCPs accept [less of the IAM language](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_rcps_syntax.html) than SCPs. `build()` throws when a statement:

- is an `Allow`;
- has a `NotPrincipal` or a `NotAction`;
- has the action `"*"`, which names no service;
- has no action or no resource;
- has a principal other than `"*"`.

A statement you add to the returned `document` after `build()` gets only the size check.

Leave the principal out. Every RCP statement needs exactly `"Principal": "*"`, and the builder adds it, to a copy of your statement. CDK's `StarPrincipal` renders the same and is accepted. `AnyPrincipal` renders `{ "AWS": "*" }`, so it is rejected. Scope principals with a condition instead, such as `aws:PrincipalOrgID` or `aws:PrincipalArn`.

### Exempting principals and AWS services

`exceptPrincipals` writes the same `ArnNotLike` condition on `aws:PrincipalArn` as it does for an SCP. Two things differ in an RCP:

- **Name the account in each ARN.** An RCP also applies to principals outside your organization, so `arn:aws:iam::*:role/Admin` exempts a role of that name in any AWS account.
- **AWS services need their own exemption.** Some services call your resources as a service principal, as CloudTrail does to deliver logs. AWS describes [`aws:PrincipalArn`](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_condition-keys.html#condition-keys-principalarn) for IAM principals only, so don't rely on `exceptPrincipals` for these calls. Add `BoolIfExists: { "aws:PrincipalIsAWSService": "false" }` to the statement, as the example does. [That key](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_condition-keys.html#condition-keys-principalisawsservice) is false when a service uses a service role, so exempt the role by its ARN. `BoolIfExists` matters: anonymous requests don't carry the key, and with a plain `Bool` the statement would no longer deny them.

### Data perimeter statements

`dataPerimeter.*` are curated `Deny` statements for an RCP [data perimeter](https://aws.amazon.com/identity/data-perimeters-on-aws/): only your organization reaches your resources, AWS services reach them only on its behalf, only over TLS, and only trusted OIDC identities assume your roles. They follow AWS's [data perimeter](https://github.com/aws-samples/data-perimeter-policy-examples/tree/main/resource_control_policies) and [RCP](https://github.com/aws-samples/resource-control-policy-examples) examples, and are for RCPs only: each leaves the principal out for the builder to add.

```ts
import {
  createResourceControlPolicyBuilder,
  dataPerimeter,
  target,
} from "@composurecdk/organizations";

createResourceControlPolicyBuilder()
  .name("DataPerimeter")
  .addStatements([
    dataPerimeter.enforceOrgIdentities({
      orgId: "o-a1b2c3d4e5",
      trustedAccounts: ["111122223333"],
    }),
    dataPerimeter.enforceConfusedDeputyProtection({ orgId: "o-a1b2c3d4e5" }),
    dataPerimeter.enforceSecureTransport(),
  ])
  .attachTo([target.ou("ou-ab12-cdef3456")])
  .build(stack, "DataPerimeter");
```

| Statement                               | Denies                                                                                                                                                                           |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enforceOrgIdentities(opts)`            | Access by principals outside `opts.orgId`, unless their account is in `opts.trustedAccounts`. AWS services calling as a service principal are left to the next statement.        |
| `enforceConfusedDeputyProtection(opts)` | AWS services calling for anyone but `opts.orgId` or a trusted account, where the request names a source account. Services using a role you pass, or a KMS grant, are unaffected. |
| `enforceSecureTransport(opts?)`         | Access over an unencrypted connection.                                                                                                                                           |

All three together fit in one RCP, inside its 5,120-character limit. If you use `exceptPrincipals`, which covers every statement in the policy, put `enforceSecureTransport` in an RCP of its own.

- **Each covers a list of services** (`dataPerimeter.ORG_IDENTITY_ACTIONS`, `CONFUSED_DEPUTY_ACTIONS` and `SECURE_TRANSPORT_ACTIONS`), as AWS's examples did in December 2026. AWS keeps adding services that support RCPs, so pass `opts.actions` to replace a list until the default catches up.
- **`orgId` is a validated string.** The organization ID isn't an attribute of anything a member stack creates, so pass it in. A token, such as one read from a `CfnOrganization`, is accepted unchecked.
- **Exempt deliberately, and roll out on a test OU first.** An identity perimeter breaks access you may rely on. Elastic Load Balancing access logs in some regions, and FinSpace, call with AWS-owned accounts: put those in `trustedAccounts`. A CloudFront origin access identity (OAI) is blocked from an S3 origin: migrate to origin access control, or exempt the OAI's ARN with `exceptPrincipals`. `exceptResourcesTagged: "dp:exclude:identity"` exempts resources tagged with that key set to `"true"`, but anyone who can tag a resource can then exempt it, so limit who can set the tag with an SCP.
- **Federation isn't in `enforceOrgIdentities`.** `sts:AssumeRoleWithSAML` and `sts:AssumeRoleWithWebIdentity` carry no organization ID, so it leaves them out, as AWS's example does. For OIDC, use the statements below.

#### OIDC federation

Two more statements limit `sts:AssumeRoleWithWebIdentity`, as a backstop for role trust policies. A role that trusts a provider too loosely, such as one that would accept any GitHub repository's workflow, still can't be assumed with a token from outside the tenants you trust.

```ts
createResourceControlPolicyBuilder()
  .name("TrustedOidc")
  .addStatements([
    dataPerimeter.enforceTrustedOidcTenants({
      provider: "token.actions.githubusercontent.com",
      values: ["repo:my-org/*"],
      match: "pattern",
    }),
    dataPerimeter.enforceTrustedOidcProviders(["token.actions.githubusercontent.com"]),
  ])
  .attachTo([target.ou("ou-ab12-cdef3456")])
  .build(stack, "TrustedOidc");
```

| Statement                           | Denies                                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `enforceTrustedOidcTenants(opts)`   | A token from `opts.provider` whose `opts.claim` (default `sub`) matches none of `opts.values`, exactly or as patterns. |
| `enforceTrustedOidcProviders(list)` | A token from any provider not in `list`.                                                                               |

- **A GitHub `sub` needs a pattern.** It changes with the repository, the event and the ref (`repo:my-org/app:ref:refs/heads/main`, `repo:my-org/app:pull_request`), so match it with `match: "pattern"`. A pattern names the owner by name, so it would match a different owner that later registers the name.
- **Another claim is unverified in an RCP (verify).** IAM evaluates claims such as GitHub's fixed `repository_owner_id` in role trust policies, and `claim` lets you name one. AWS's example only shows `sub` working in an RCP, so test another claim before relying on it: attach the RCP to one test account, with a value that doesn't match your token, and check that assuming the role fails.
- **The statement guards on `sub`, whichever claim it compares.** Every OIDC token has a `sub`, so a token from the provider that lacks the compared claim is denied, not let through.
- **One tenant statement per provider.** Sids are unique within a policy, so give the second and later ones their own with `.sid("…")`.
- **`enforceTrustedOidcProviders` covers every web identity federation.** List each provider your accounts use, including an Amazon Cognito identity pool (`cognito-identity.amazonaws.com`) and each EKS cluster's own provider for IAM roles for service accounts (`oidc.eks.<region>.amazonaws.com/id/<id>`). Leave one out and its roles stop being assumable.

## Declarative Policy Builder

A declarative policy sets a service's configuration across accounts, rather than allowing or denying requests. Each one is a single settings document, which a `declarative.*` function writes:

```ts
import { createDeclarativePolicyBuilder, declarative, target } from "@composurecdk/organizations";

createDeclarativePolicyBuilder()
  .name("S3BlockPublic")
  .content(declarative.s3({ blockPublicAccess: "all" }))
  .attachTo([target.ou("ou-ab12-cdef3456")])
  .build(stack, "S3BlockPublic");
```

The content decides the policy's `Type`. `content` also takes a `ref` that produces one, for a document that names another component's resource. `name`, `description`, `attachTo`, `detached` and tags work as they do on the SCP builder, including the [target checks](#targets). `build()` also throws when `content` is unset or didn't come from a `declarative.*` function, and synthesis fails when the document is over [its type's size limit](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies.html). The result exposes the `CfnPolicy`.

Three things differ from an SCP:

- **The management account is included.** A declarative policy on the root [affects it](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies.html), like every other account.
- **Attaching one changes settings that accounts may already rely on.** Try it on a test OU first. [`organizationsPolicy`](#organizationspolicy) stops any policy going on the root, so list a type you mean to put there in its `allowAtRoot.types`.
- **Policies combine down the tree.** An account's settings come from every policy between it and the root. By default, a policy lower down [can override](https://docs.aws.amazon.com/organizations/latest/userguide/policy-operators.html) what a parent sets. AWS's S3 and EC2 pages don't describe a way to lock that, so only [`declarative.aiServicesOptOut`](#ai-services-opt-out) offers one.

### S3

`declarative.s3({ blockPublicAccess })` sets [S3 Block Public Access](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_s3.html) and overrides each account's own settings. The policy type is `S3_POLICY`.

- **`"all"` turns all four settings on, and `"none"` turns all four off.** Those are the only values AWS accepts, so there is no option for a single setting.
- **`"none"` does not hand the choice back to accounts**, because it overrides their settings too. For that, leave the accounts without an S3 policy.
- **Detaching the policy restores each account's earlier settings.** They may be less strict, so deleting the stack can make buckets public again.

### EC2

`declarative.ec2(options)` sets [account attributes for EC2, VPC and EBS](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ec2_syntax.html), which the accounts then can't change. The policy type is `DECLARATIVE_POLICY_EC2`.

```ts
declarative.ec2({
  imageBlockPublicAccess: "block_new_sharing",
  snapshotBlockPublicAccess: "block_all_sharing",
  serialConsoleAccess: "disabled",
  instanceMetadataDefaults: { httpTokens: "required", httpPutResponseHopLimit: 2 },
  exceptionMessage: "Blocked by the organization. See https://wiki.example.com/ec2",
});
```

| Option                      | Sets                                                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `imageBlockPublicAccess`    | Public sharing of AMIs: `"block_new_sharing"` or `"unblocked"`.                                                                                                    |
| `snapshotBlockPublicAccess` | Public sharing of EBS snapshots: `"block_all_sharing"`, `"block_new_sharing"` or `"unblocked"`.                                                                    |
| `serialConsoleAccess`       | The EC2 serial console: `"enabled"` or `"disabled"`.                                                                                                               |
| `instanceMetadataDefaults`  | The metadata service settings new instances launch with: `httpTokens`, `httpTokensEnforced`, `httpPutResponseHopLimit`, `httpEndpoint` and `instanceMetadataTags`. |
| `vpcBlockPublicAccess`      | VPC Block Public Access: `mode` (`"block_bidirectional"`, `"block_ingress"` or `"off"`) and `exclusionsAllowed`.                                                   |
| `exceptionMessage`          | What users see when the policy blocks a request.                                                                                                                   |

The values are AWS's own. The policy holds only what you set: nothing is on by default, and `ec2` throws when nothing is set.

- **Block Public Access for VPCs can cut off running workloads.** `"block_bidirectional"` stops internet egress as well as ingress. `"block_ingress"` still lets traffic out through NAT gateways and egress-only internet gateways, but nothing else. `exclusionsAllowed: "disabled"` stops accounts exempting a VPC or subnet. Set it along with `mode`, because AWS doesn't say what leaving it out means.
- **Turn on trusted access for EC2** as well as the policy type. AWS [asks for both](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies-ec2_getting-started.html): the console does them together, and the CLI needs `enable-aws-service-access` too. It lets you run the [account status report](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ec2_status-report.html), which shows what each account has set now. Read it before you attach the policy.
- **Detaching the policy [rolls each attribute back](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_declarative.html)** to what it was before.
- **Not covered yet:** allowed images settings, VPC encryption control and networking flexible cost allocation. Use [`declarative.raw`](#other-types) with `DECLARATIVE_POLICY_EC2` for those. A policy has one content, so they go in a second policy, which takes another [attachment slot](#organizationspolicy).

### AI services opt-out

`declarative.aiServicesOptOut(options?)` stops AWS's AI services [storing and using your content](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out.html) to improve themselves. The policy type is `AISERVICES_OPT_OUT_POLICY`. It is usually set once, on the root:

```ts
createDeclarativePolicyBuilder()
  .name("AiOptOut")
  .content(declarative.aiServicesOptOut())
  .attachTo([target.root("r-ab12")]);

organizationsPolicy(app, { allowAtRoot: { types: ["AISERVICES_OPT_OUT_POLICY"] } });
```

With no options, every service is opted out, including those AWS adds later, and no policy lower down can change that.

| Option           | Default  | Purpose                                                             |
| ---------------- | -------- | ------------------------------------------------------------------- |
| `optOut`         | `"all"`  | The services to opt out: `"all"`, or a list.                        |
| `optIn`          | none     | Services to opt in. With `optOut: "all"`, these are the exceptions. |
| `childOverrides` | `"none"` | What policies lower down can change. See below.                     |

`childOverrides` writes [AWS's child control operators](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out_syntax.html) where each value needs them:

| Value                 | A policy lower down can change a service this one names | It can add a service this one doesn't name                    |
| --------------------- | ------------------------------------------------------- | ------------------------------------------------------------- |
| `"none"`              | No                                                      | No                                                            |
| `"unlisted-services"` | No                                                      | Yes, so **it can opt a service in even with `optOut: "all"`** |
| `"any"`               | Yes                                                     | Yes                                                           |

To let one OU opt in to a service, use `"unlisted-services"` on the root, then attach `declarative.aiServicesOptOut({ optOut: [], optIn: ["lex"] })` to the OU.

- **Opting out deletes content.** The service [deletes what it already stored](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out.html) from the account for its own improvement. It keeps what it needs to serve you.
- **The size limit is small.** The document can hold 2,500 characters, which is about 15 services listed one by one with the default lock. `"all"` counts as one.

### Other types

`declarative.raw(type, document)` takes any other type, or a setting the functions above don't cover, and a document in [AWS's own syntax](https://docs.aws.amazon.com/organizations/latest/userguide/syntax-inheritance.html), operators included:

```ts
declarative.raw("INSPECTOR_POLICY", {
  inspector: {
    enablement: {
      ec2_scanning: {
        enable_in_regions: { "@@assign": ["eu-west-2"] },
        disable_in_regions: { "@@assign": [] },
      },
    },
  },
});
```

Only the document's size is checked, so a mistake in it fails at deploy. A type this package doesn't know is passed through. A type can also have setup and detach behaviour of its own: Inspector, for example, [needs](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_inspector.html) trusted access and a delegated administrator first, and stays on after its policy is detached. `raw` rejects `SERVICE_CONTROL_POLICY` and `RESOURCE_CONTROL_POLICY`, because those hold IAM statements. Use the [SCP](#service-control-policy-builder) or [RCP](#resource-control-policy-builder) builder for them.

## organizationsPolicy

Some mistakes only show across every policy in the app, so no builder can catch them. `organizationsPolicy` is a [Policy](https://github.com/laazyj/composureCDK/blob/main/docs/architecture.md#policies) that checks for three of them:

```ts
import { organizationsPolicy } from "@composurecdk/organizations";

organizationsPolicy(app, {
  allowAtRoot: { types: ["AISERVICES_OPT_OUT_POLICY"] },
});
```

| Check              | Finds                                                                                                                                                                  | Why                                                                                                                                                                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rootAttachments`  | A policy of any type attached to the organization root, or a budget action that attaches its SCP to the root when it runs.                                             | A policy on the root reaches every member account at once, and the management account too unless it is an SCP or RCP, so it can't be tried on a test OU first. One bad SCP statement locks every member account out at the same moment. |
| `attachmentQuotas` | More policies of one type attached to one root, OU or account than [AWS allows](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies.html). | The attachment fails at deploy. For a budget action, it fails when the action runs, so the kill switch doesn't engage.                                                                                                                  |
| `duplicateNames`   | Two policies of one type with one name, in stacks that deploy to one account.                                                                                          | Organizations rejects a policy whose name is already in use, so the second policy fails to deploy.                                                                                                                                      |

Each check takes `"throw"` (the default), `"warn"` or `"off"`. `warn` annotates each construct involved, with an id from `ORGANIZATIONS_POLICY_WARNINGS` that `Annotations.of(construct).acknowledgeWarning(...)` accepts. Use it to adopt the policy on an existing estate: list what it finds, fix it, then switch back to `throw`.

**Allowing a policy at the root.** `allowAtRoot` takes policy `types` and `names`. The AI services opt-out policy is the usual case: it changes no permissions, and [AWS's first example](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out_syntax.html) attaches it to the root. A budget action matches by its SCP's name when that SCP is in the same stack, which is how `@composurecdk/budgets` wires one.

**Counting slots.** The quotas come from [AWS's table](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies.html): 5 for RCPs, chat applications and AI services opt-out policies, and 10 for every other type in it. Only direct attachments count; a policy inherited from a parent OU doesn't. `FullAWSAccess` and `RCPFullAWSAccess` take a slot on every target. You can't detach `RCPFullAWSAccess`, but you can replace `FullAWSAccess` once you move to allow-list SCPs. If you have, and you need its slot, set `attachmentQuotas` to `"warn"` and acknowledge the warning. A type that isn't in the table isn't counted: GuardDuty policies have limits, but AWS gives no figures for them.

**Duplicate names.** The check compares policies of one type only. AWS doesn't document whether two policies of different types can share a name. Stacks are compared when they name the same account. An environment-agnostic stack is compared only with itself and its nested stacks, because two such stacks could deploy to different organizations.

### What it doesn't cover

- **Anything outside the app.** The policy sees only the policies and budget actions in this app, so it can't count policies attached some other way, such as by Control Tower or the console.
- **Target IDs and names that aren't known at synth**, such as an import from another stack. Those are skipped. A target referenced in the same stack, such as an OU from the [organizational unit builder](#organizational-unit-builder), is counted as that resource.
- **Nested Stages.** Like CDK's own Aspects, it doesn't reach into a nested `Stage`. Call it on each Stage.

It reads every `AWS::Organizations::Policy` and `AWS::Budgets::BudgetsAction`, however it was made, including property overrides. So it also covers policies made with the L1 or by other libraries.

## Constraints

`constraints.validate` exposes this package's validators: `policyName`, `policyDescription`, `rootId`, `organizationalUnitId`, `accountId`, `policyTargetId`, `organizationalUnitName`, `organizationalUnitParentId` and `organizationId`. See [ADR-0010](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0010-aws-property-constraints.md).
