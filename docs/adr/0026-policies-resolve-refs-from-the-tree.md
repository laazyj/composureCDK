# ADR 0026: A policy resolves a `ref` from where it is in the construct tree

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

A [policy](0002-policies.md) is configured when it is installed, before the system builds. Its configuration can only name constructs that exist by then. A component of a composed system does not exist until the system builds, so a policy cannot name one.

[#908](https://github.com/laazyj/composureCDK/issues/908) is that gap for alarm routing. An app whose alarm topic is a component has to install `alarmActionsPolicy` after `build()`, outside the app layer that owns alarm routing (LAYER-5, ALARM-3 in the [guide](../guide/principles.md)). With alarms in more than one region it pairs each stack with its region's topic by hand. Every app audited for [#784](https://github.com/laazyj/composureCDK/issues/784) does both.

A `ref` names a component before it exists, but a `Ref` resolves only against a build context: the results that `compose()` hands each component's `build()`. A policy's Aspect runs at synthesis and has no build context. Nothing in the construct tree says which systems were built there, or what they built.

## Decision

**`compose()` records each system's results on the scopes it built into. `resolveFrom(construct, value)` in `@composurecdk/core` resolves a `Resolvable` against the results recorded on `construct` and the constructs above it. A policy that takes a `ref` resolves it this way, from each construct its Aspect visits.**

- **What is recorded where.** Once a system has built, it records its results, by component key, on the scope passed to its `build()` and on each scope its stack strategy placed a component in. The second covers a component routed to a stack outside the build scope, which `scoped()` makes common ([ADR-0020](0020-scoped-system-construct.md)).
- **Nearer wins, by the tree.** From a construct, the results recorded nearest to it shadow those recorded above. A `scoped()` system's keys therefore shadow its parent's for constructs inside it, as at build time ([ADR-0003](0003-nested-compose-context-propagation.md)).
- **Ambiguity throws when it matters.** Two systems built into one construct may share a key. That is legal, so recording it does not throw. Resolving a ref to that key there throws, names the construct, and suggests `scoped()` or a rename. This includes a nested system built into its parent's scope without `scoped()`: the tree cannot say which of the two built a given construct, so a policy cannot know which component its ref means.
- **One value per context.** An Aspect visits many constructs, so a ref resolved from constructs that see the same results returns the same value, and its transform runs once. A ref that maps a topic to `new SnsAction(topic)` yields one action, not one per alarm, and a policy's identity de-duplication still works.
- **Kept on the tree.** Each construct's record is a property under a `Symbol.for` key, as `core` already brands refs and build ids, so a system built by the CommonJS copy is found by a policy that imports the ESM one ([ADR-0007](0007-dual-esm-cjs-publishing.md)). It is collected with the tree. A record carries a version, so a system built after a resolve is seen.
- **A policy takes `Resolvable<T>` where it took `T`.** The change is backward compatible: a concrete value resolves as itself, from anywhere, with no system built.

`alarmActionsPolicy` is the first: every action field takes `Resolvable<AlarmActions>`. A ref that resolves to the function form routes each region's alarms to that region's topic from one policy on the `App`.

## Consequences

- **This amends ADR-0002 §4.** A policy still needs no `compose()`, and still works in a plain CDK app. It may now import `Resolvable` and `resolveFrom` from `@composurecdk/core`, which every package that has a policy already peer-depends on.
- **A policy can be installed in the app layer before the system builds**, even when what it names is a component. LAYER-5 and ALARM-3 no longer need a carve-out for that case.
- **A policy's ref fails at synthesis, not at install**, when no system that has its component was built above the construct. The error names the construct, and the components it could see. An error from the ref's own transform passes through unchanged.

## Options not taken

- **A routing hook on `compose()`, such as `.alarmActions({ topic: ref(…) })`,** as #908 suggested. It puts a CloudWatch concern on `core`'s surface, and app-layer policy in the system layer. ADR-0002 rejected coupling policies to `compose()`.
- **Install the policy from an `afterBuild` hook, or after `build()`.** This works today, and is what the apps do. It moves the policy out of the app layer, and repeats the pairing of stacks and topics in each app.
- **A per-region map on the policy (`defaultsByRegion`).** The function form of `AlarmActions` already chooses by `Stack.of(ctx.cfn).region`. A map adds a second way to say it, and still needs the topics to exist.
- **Record the results on the build scope only.** Simpler, but a component routed to a stack outside a `scoped()` system's construct would not find its siblings.
- **Record which system nested which, so a nested system's keys shadow its parent's on a shared construct.** The tree cannot say which system created an alarm, so a parent's own alarm would silently get the nested system's topic. An error that points at `scoped()` is safer.
