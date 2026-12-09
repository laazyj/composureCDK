# ADR 0024: Logical IDs are pinned at composition — the `overrideLogicalIds()` combinator

- **Status:** Accepted
- **Date:** 2026-12-08

## Context

CloudFormation identifies a resource by its logical ID, and CDK derives that ID from the resource's full construct path. In ComposureCDK, two things set the path:

1. **Where the component sits:** its compose key, nesting, and `scoped()`. `at()` pins this ([ADR-0012](0012-explicit-build-id-decoupled-from-compose-key.md)).
2. **Which construct creates the resource, under which parent:** a builder, CDK inside a builder, a hand-written `Lifecycle`, or a sibling component. Nothing in the library pins this.

Most migrations of a deployed system change the second. laazyj/composureCDK#952 is one. An app made its REST API's custom domain with a hand-written `Lifecycle` that called `api.addDomainName("customDomain", …)`, the workaround from #897. Moving to the builder's `.domainName()` changes the domain's path from `<api>/customDomain` to `<api>/CustomDomain`. The domain has a fixed name, so CloudFormation can't create its replacement before deleting it, and the deploy fails. Its base-path mapping fails the same way.

`at()` can't help, and neither could a standalone domain-name builder. The workaround created the domain inside the API's construct. A sibling component can't build there, and `/` in an `at()` id becomes `--`. A synthesized template shows that even an id that looks the same hashes differently.

This is not specific to API Gateway. The principles guide asks apps to delete a workaround once the library closes the gap, and deleting a workaround moves what it created into a builder. The same happens when a component moves from raw CDK into a builder, when a builder option is replaced by a standalone component, and when a library upgrade changes how a builder creates a child.

The only fix today is `overrideLogicalId` on the L1, reached from `.afterBuild()` by walking the construct tree.

## Decision

**A deployed resource's logical ID is pinned at composition, with a `Lifecycle` combinator, `overrideLogicalIds(inner, select)`, in `@composurecdk/cloudformation`.**

```ts
api: overrideLogicalIds(
  createSpecRestApiBuilder().domainName({ domainName, certificate }),
  (r) => ({
    AppapicustomDomain9B629872: r.api.domainName,
    AppapicustomDomainMapSAppapi2096A3C1E7DC1F2C: r.basePathMapping,
  }),
),
```

- **The selector reads the component's typed result**, as `dependsOn`'s `target` does ([ADR-0022](0022-deploy-dependencies-at-composition.md)). It maps each deployed logical ID to a construct. This relies on [build results being complete](../architecture.md#build-results-must-be-complete): where a builder creates a resource its result doesn't expose, the fix is to expose it, as #952 did for the API's base-path mapping.
- **The map is open.** Only the selected resources are pinned, and the rest keep their derived IDs.
- **Each value resolves to one L1:** the construct itself if it is a `CfnResource`, else its `node.defaultChild`. Anything else throws, naming the ID.
- **The L1 must not have existed before `inner` built.** A construct the component was passed belongs to another component, and pinning it would move that component's resource. This closes, for pins, the gap ADR-0022 leaves open for `dependsOn`. It costs one walk of the construct tree before each wrapped build.
- **The name mirrors CDK's `overrideLogicalId`**, so a search for the CDK fix finds it. It is plural because it takes a map and wraps a component. `dependsOn` set the precedent of naming after CDK and CloudFormation's own vocabulary.
- **It lives in `@composurecdk/cloudformation`, not `core`.** `CfnResource` and `overrideLogicalId` are in `aws-cdk-lib`, and `core` depends only on `constructs`. `cloudformation` already depends on both and owns template-level concerns such as `outputs`.

`at()` stays the first answer. It keeps the whole path, and with it everything derived from the path: logical IDs, but also default alarm names, `Names.uniqueId`-based names and child IDs. `overrideLogicalIds` keeps logical IDs only. Use `at()` when a component moved. Use `overrideLogicalIds` when a resource changed which construct creates it.

## Consequences

- **A migration that changes which construct creates a resource is one wrapper on the component**, and needs no new builder option. The pin is declared next to the component and moves with it between systems.
- **Pins are literal hashes in source.** They mean nothing to a reader, so each needs a comment naming where it came from, and a test that pins it (the exception in TEST-3). They also stay until someone removes them, so a pinned resource no longer follows its path. `cdk refactor` can retire a pin later, outside the pipeline.
- **Pins are only for resources whose replacement does harm**, as PATH-3 lists. Pins on resources that can safely be replaced, such as functions and roles, only make the declaration harder to read. The open map can't catch a resource that needed a pin and was left out; `cdk diff` shows it as replaced.
- **It doesn't help when a resource's type changes**, or when a physical name has to change. Those still need `cdk import`, `cdk refactor` or a planned replacement (PATH-3).
- **A request for an ID option on a builder is answered with the combinator**, unless the ID is part of what the builder's user authors, as an alarm definition's `constructId` is.

## Alternatives considered

- **An ID option on each builder for each child it creates**, such as `.domainName({ id })`, as #952 proposed. It gives readable paths instead of hashes, and it fixes #952, because the builder can create the domain under the same parent as the workaround did. But it only reaches layouts the builder itself can produce, every builder would need one per child, and it does nothing when a resource moves to another builder or a library upgrade changes a child.
- **A standalone builder for each resource a builder creates**, so `at()` can pin it. It is worth having where several domains or base paths need it (#897). It isn't a migration tool: it can't recreate a path inside another component's construct, and moving to it from a builder option is itself a move that changes paths.
- **`overrideLogicalId` from `.afterBuild()`.** It already works and needs no new API. But the hook sits on the system, not the component, so the pin doesn't move with the component, and it checks nothing.
- **`cdk refactor` (CloudFormation stack refactoring).** It renames logical IDs without replacing resources, and it can later retire pins. It runs outside `cdk deploy`, so it doesn't fit an app deployed by a pipeline on its own.
