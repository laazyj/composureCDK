# @composurecdk/organizations

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

AWS Organizations builders for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

This package provides fluent builders for **service control policies** (SCPs) and **organizational units** (OUs). CDK ships no Organizations L2, so the builders wrap the [`CfnPolicy`](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_organizations.CfnPolicy.html) and [`CfnOrganizationalUnit`](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_organizations.CfnOrganizationalUnit.html) L1 constructs, following the same pattern as `@composurecdk/budgets`: typed setters, synth-time validation, and builder tags.

## Before you deploy

- **Deploy from the management account**, or from a member account that is a [delegated administrator for policy management](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_delegate_policies.html). `CreatePolicy` and `AttachPolicy` work nowhere else. Organizational units can only be created from the management account.
- **Enable the SCP policy type on the root** first. This is a one-time step, done in the console or with `aws organizations enable-policy-type --root-id r-xxxx --policy-type SERVICE_CONTROL_POLICY`. CloudFormation has no resource for it, and the builder does not automate it: `DisablePolicyType` detaches every SCP in the organization, so no single stack should own it.
- **Turn on termination protection** for the stack that holds your organization's guardrails. Deleting that stack detaches every SCP in it.
- **Validate before deploying.** IAM Access Analyzer's [`ValidatePolicy`](https://docs.aws.amazon.com/access-analyzer/latest/APIReference/API_ValidatePolicy.html) accepts `policyType: SERVICE_CONTROL_POLICY`. [`cfn-policy-validator`](https://github.com/awslabs/aws-cloudformation-iam-policy-validator) runs it over a synthesised template. The builder doesn't call it, because synth stays offline.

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

## organizationsPolicy

Some mistakes only show across every policy in the app, so no builder can catch them. `organizationsPolicy` is a [Policy](https://github.com/laazyj/composureCDK/blob/main/docs/architecture.md#policies) that checks for three of them:

```ts
import { organizationsPolicy } from "@composurecdk/organizations";

organizationsPolicy(app, {
  allowAtRoot: { types: ["AISERVICES_OPT_OUT_POLICY"] },
});
```

| Check              | Finds                                                                                                                                                                  | Why                                                                                                                                                               |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rootAttachments`  | A policy of any type attached to the organization root, or a budget action that attaches its SCP to the root when it runs.                                             | A policy on the root reaches every member account at once, so it can't be tried on a test OU first. One bad statement locks every account out at the same moment. |
| `attachmentQuotas` | More policies of one type attached to one root, OU or account than [AWS allows](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies.html). | The attachment fails at deploy. For a budget action, it fails when the action runs, so the kill switch doesn't engage.                                            |
| `duplicateNames`   | Two policies of one type with one name, in stacks that deploy to one account.                                                                                          | Organizations rejects a policy whose name is already in use, so the second policy fails to deploy.                                                                |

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

`constraints.validate` exposes this package's validators: `policyName`, `policyDescription`, `rootId`, `organizationalUnitId`, `accountId`, `policyTargetId`, `organizationalUnitName` and `organizationalUnitParentId`. See [ADR-0010](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0010-aws-property-constraints.md).
