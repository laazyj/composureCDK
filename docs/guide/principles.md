# Principles for architecting a ComposureCDK app

This is the catalogue of rules for laying out an application built with ComposureCDK: where configuration, policy, stacks and the `compose()` system go, and the habits that keep the system readable and upgradable as it grows. It is for people writing apps, for coding agents, and for anyone reviewing either. A section at the end covers writing a builder library.

This catalogue is the source of truth. The guide, the condensed rules for agents and the reviewer rubric are written from it, and refer to rules by ID. How the library works is explained in [architecture.md](../architecture.md); the rules link to it rather than repeat it.

## What the catalogue holds

- **Infrastructure built with ComposureCDK, and nothing else.** It takes no position on application code, a team's process, or tooling outside the CDK app.
- **Only rules with evidence.** A rule enters when an app shows it is needed ([How rules change](#how-rules-change)).
- **Short rules.** Each is a statement and, where it isn't obvious, a sentence or two of why. Code examples belong in the guide, the agent rules and the package READMEs.

## Reading an entry

Each rule has an ID. Once the catalogue is released, IDs are never reused or renumbered: a retired rule keeps its ID and is marked **retired**, so feedback and review comments that cite it still resolve.

Each entry ends with a line of tags, in this order:

1. **Kind**, always given.
   - `core`: a rule about using ComposureCDK.
   - `practice`: good practice for any CDK app that the other rules rely on.
   - `library`: a rule for writing builders that others use.
2. **Confidence**, always given.
   - `decided`: the maintainer decided it, with a link to the decision, ADR or lint rule.
   - `established`: at least two independent apps needed it.
   - `provisional`: one app needed it, and the maintainer accepted it.
3. **enforced:** what catches a breach before a reviewer does: `type` (the type system), `lint` (a named rule in `@composurecdk/eslint-plugin`) or `test` (the app's own tests). A rule with no `enforced` tag is caught only in review.
4. **gap:** the issue tracking a library gap behind the rule.
5. **see:** the part of the library's docs the rule applies.

### How rules change

A rule moves from `provisional` to `established` when a second, unrelated app needs it: an audit or a review finds a breach of it that a person agreed was worth fixing. Apps that share code count as one; one author's separate apps count separately. A rule that apps keep reporting as a poor fit is narrowed, reworded or retired. The evidence for each change is in the issue or commit that makes it, not here. This bar is a starting point, and will rise as more apps report back. A pull request that changes a rule changes it everywhere it is stated: the agent rules, every rubric check that cites it, and the guide.

To say a rule is missing, wrong, unclear, in conflict with another, belongs somewhere else, or held up in your app, use the [**Guide feedback** template](https://github.com/laazyj/composureCDK/issues/new?template=guide_feedback.md). Rules that were removed for lack of evidence are listed as [candidates](https://github.com/laazyj/composureCDK/issues/784#issuecomment-7257580671), and feedback can bring one back.

## Reporting a gap in ComposureCDK

When ComposureCDK lacks a builder, a grant or an option your app needs, [open a feature request](https://github.com/laazyj/composureCDK/issues/new?template=feature_request.md). Describing the use case is what gets a gap closed, and closing it lets you delete the workaround.

## The layers

An infrastructure app has four layers: configuration, app, stack and system. Each one owns something different. How deployment tooling, such as CI workflows or a pipeline framework with its own app, fits these layers isn't covered yet.

### LAYER-1: Keep configuration, app, stack and system as separate layers, depending one way

Configuration chooses the environment. The app applies policy that holds whatever the system contains. A stack is a unit of deployment. The system is the `compose()` declaration of the architecture. Each layer may use what the layers before it provide, never what comes after. The separation matters, not the files: in a small app, the layers can share one file as long as each keeps to its role.

`core` · `established`

### LAYER-2: Read and validate configuration once, at the app layer, into typed settings

Every external input (context, environment variables, files the app reads) is read in one module and turned into typed settings. The choice is configuration, but what each choice means is code: a context value selects an entry in a typed record. Nothing below the app reads context, `process.env` or a file. Treat `process.env` as a parameter, so tests can drive it.

`core` · `established`

### LAYER-3: Validate settings against a closed set, in combination, and with one default each

Throw on an unknown value, so a typo can't deploy the other variant. Check combinations at synth, not at deploy, ordering the checks so each error names the actual mistake. Each switch has one resolver that holds its default and feeds every consumer (environment variables, conditional grants and conditional alarms). Pass `undefined` through rather than defaulting a second time.

`core` · `established` · enforced: `test`

### LAYER-4: Don't hard-code the account; check the credentials against the account you expect

Take the expected account from committed configuration or explicit context, such as a value the deploy pipeline passes from a stored variable so a public repository needn't commit it. Fail synthesis when it differs from the account the credentials resolve to (`CDK_DEFAULT_ACCOUNT`). Require it to be named when the credentials are for an account with a deployed environment; a developer's own account may default to its credentials. Comparing `CDK_DEFAULT_ACCOUNT` with itself proves nothing.

`practice` · `established`

### LAYER-5: Install app-wide policy once, on the `App`, before any stack exists

Use the library's [policies](../architecture.md#policies) first. Where none exists, write one in the same shape, so it reaches the resources builders create internally. Once the app enforces something, don't configure it again per builder. Tests that build their own `App` don't get these policies unless they install them, so make that an explicit choice. Alarm routing is ALARM-3's.

`core` · `established` · see: [Policies](../architecture.md#policies), [ADR-0002](../adr/0002-policies.md), [ADR-0026](../adr/0026-policies-resolve-refs-from-the-tree.md)

### LAYER-6: A stack is a deployment unit: it carries an environment, not architecture

A stack carries its account and region, tags, description, deploy order, and any retention that differs between deployment units. It has no resources of its own and does no wiring. Split stacks by deployment unit (region, lifetime, blast radius, or a reference cycle that would otherwise form), not by business area.

`core` · `established`

### LAYER-7: Place the system on stacks with the simplest strategy that fits

- **One stack:** `.withStackStrategy(singleStack(createStackBuilder()…))`.
- **A stack per top-level subsystem:** `.withStacks(map)`, the shortcut for `groupedStacks` with each key its own group.
- **Stacks per Region, or per deployment unit of subsystems:** `groupedStacks(groups, placement)`.
- **A rule `groupedStacks` can't express:** a custom `StackStrategy`.

Place the **top-level subsystems**, never their inner components, so each deployment unit matches part of the architecture. Each stack source is a stack builder with its own environment, or a stack built in the stack layer when the app needs a handle for retention, Aspects or deploy order. A builder's stack is named after the system and its key or group, so renaming either replaces a deployed stack: pin it with `.stackName()`, or with `at()`.

A subsystem that spans regions, such as a CloudFront app with parts that must be in `us-east-1`, can't be placed whole, and nor can one whose components must sit in different stacks to break a reference cycle. Pass it the stacks it needs as typed inputs, and let it place those components itself, keeping the rest in its parent's stack with [`BUILD_SCOPE`](../stack-management.md#3-stack-map-withstacks). In a flat system, the top-level keys are the components themselves, and `.withStacks(map)` may send several of them to the same stack built in the stack layer.

A deployment framework that supplies its own `Stack` subclass needs the stack layer from the start. If that stack needs a component that is already built (say its environment comes from a pipeline construct), build that part of the system first, then the stacks, then the rest, until stack sources can depend on components.

`core` · `decided` ([decision 3](https://github.com/laazyj/composureCDK/issues/784#issuecomment-7081589648), [7](https://github.com/laazyj/composureCDK/issues/784#issuecomment-7125872913)) · enforced: `type` (placement keys) · gap: [#884](https://github.com/laazyj/composureCDK/issues/884), [#888](https://github.com/laazyj/composureCDK/issues/888) · see: [Stack strategies](../stack-management.md#4-stack-strategies-withstackstrategy), [Stack ids and renames](../stack-management.md#stack-ids-and-renames), [Decision guide](../stack-management.md#decision-guide)

### LAYER-8: Put a region-bound resource in a stack in that region, rather than switching it off

This covers a feature the builder leaves off by default, too: leaving it off because its resources would sit in the wrong region is the same choice. Switching a feature off for its own reason, such as cost, is DEFAULT-2's explicit opt-out.

`core` · `established`

### LAYER-9: A choice between variants of the system is made visibly in the app layer

Configuration may choose the system's shape, but only as an expression in the app layer's `compose()` call, from settings passed in as parameters (LAYER-2).

`core` · `established`

### LAYER-10: Cross a stack boundary with `ref` in one account, and by deterministic name across accounts

- **Within one account, in the same region or another:** a `ref` between stacks becomes a cross-stack reference, whose strength is your decision. A strong reference to another region goes through CDK's export custom resources and blocks replacing the resource it points at, so replacing it takes two deploys. A weak one reads the value with `Fn::GetStackOutput` and blocks nothing.
- **When a name links two stacks in one account instead of a `ref`:** nothing orders their deploys. Add the deploy order with `addStackDependency(…, reason)` in the stack layer, and test it.
- **Across accounts, or into a stack that may not exist:** both sides import one function that builds the name, and the system takes the link as an optional typed input. For example, an approval step in a pipeline's account that waits on an alarm in the service's account names the alarm by ARN, and both sides import the helper that builds it.

Make the link visible in the declaration rather than hiding it. Test the name helper by rebuilding the name from the synthesized resource's properties, so it can't drift from what the builder produces.

`core` · `provisional` · see: [Cross-stack references](../stack-management.md#cross-stack-references)

## The declaration

### DECL-1: The `compose()` declaration is the architecture diagram

A reader should see the components, their key configuration and their dependencies in the `compose()` call. If the map is only a list of names that call factories elsewhere, it is too thin to describe the system.

`core` · `established`

### DECL-2: Start with one `compose()`; split into named subsystems along the high-level design

Begin with one flat `compose()`. Split it into named subsystems when the system has subsystems in its high-level design (for example an ingestion edge, a UI edge and a core processing unit), so the compose graph and the HLD show the same shape. Size alone is not a reason to split: shorten a long declaration with factories (INLINE-2). The app composes the subsystems, and each subsystem composes its components inline. Settle the split before production (PATH-1). A separately deployed concern with no edges to the system, such as a CI deploy role, may be a `compose()` of its own, built into its own stack. A flat system already in production is not a breach on its own: weigh a split against the `at()` pins it needs (PATH-1).

`core` · `decided` ([decision 1](https://github.com/laazyj/composureCDK/issues/784#issuecomment-7081589648))

### DECL-3: Every edge is in the dependency map, and every input is a `ref` set in the declaration

Never resolve a `ref` the declaration didn't pass in: expose it as a builder prop so the dependency shows in the declaration. A grant that refers to a sibling needs that sibling in the map.

`core` · `established` · enforced: `type` (exhaustive map) · see: [Dependency declarations are exhaustive](../architecture.md#dependency-declarations-are-exhaustive)

### DECL-4: Wire subsystems together in the app layer with typed `Ref<T>` parameters

A subsystem asks for what it needs (`{ queue }: { queue: Ref<Queue> }`), and the app layer says which component provides it. Subsystems never import each other or know each other's keys.

`core` · `established`

### DECL-5: Side effects that create resources are named components in the map, not hidden in `.afterBuild()` or inside another builder

`.afterBuild()` is for outputs. Pin logical IDs with `overrideLogicalIds` on the component (PATH-3). Apply policy app-wide (LAYER-5), or stack-wide on a stack the stack layer builds; `.afterBuild()` is the escape hatch when neither is narrow enough.

`core` · `provisional`

### DECL-6: Each component is one fluent expression in the map

Don't hoist a component into a variable to post-process it.

`core` · `established`

### DECL-7: Generate conditional components and their dependency entries from the same source

When components come from a record or a condition, derive their dependency entries from it too, so adding one can't leave an entry missing. Build each from one function of the entry; that function is the component's one expression (DECL-6).

`core` · `established`

### DECL-8: Build every construct inside the graph; give one with no library builder a builder of your own

A construct from CDK or a third-party library that has no ComposureCDK builder (VOCAB-4) joins the system as a component, through a builder written as INLINE-4 describes. Never create it outside `compose()` and pass it, or values read from it, into the graph: it would have no dependency edge (DECL-3), sit at a construct path off the compose tree (PATH-1), and be missed by the stack layer and `afterBuild` hooks. Until the builder exists, an inline `{ build } satisfies Lifecycle<…>` will do; replace it once one exists, yours or the library's. If the consuming builder's prop doesn't accept a `ref`, that is a library gap: keep the construct in the same stack as its only consumer, and [report the gap](#reporting-a-gap-in-composurecdk).

Lookups of existing resources (`Bucket.fromBucketName(…)`, `Vpc.fromLookup(…)`) and stacks are the exceptions: make them in the stack or app layer and pass them in as typed inputs (DECL-4, LAYER-7).

`core` · `decided` ([decision 6](https://github.com/laazyj/composureCDK/issues/784#issuecomment-7094761842)) · see: [Implementing a component with a builder](../architecture.md#implementing-a-component-with-a-builder), [Implementing Ref support in a builder](../architecture.md#implementing-ref-support-in-a-builder)

### DECL-9: When the order of side effects on a shared parent matters, make it an edge

Siblings with no edge between them have no defined build order. When each one changes a shared parent through an `add*`-style API (`pipeline.addStage(…)`), that order becomes the result's, and the map shows nothing of it. List each one's predecessor in the dependency map (`prod: ["pipeline", "beta"]`), and pin the order in a test (TEST-4).

`core` · `decided` ([feedback 2](https://github.com/laazyj/composureCDK/pull/859#issuecomment-7106549266)) · see: [compose](../architecture.md#compose)

## Abstraction

### INLINE-1: Write it inline first; abstract only for reuse

A helper that hides part of a builder chain, or ties two subsystems together, makes the system harder to read. A one-off wrapper adds opacity for no gain.

`core` · `established`

### INLINE-2: A shared factory sets only what every use shares

A factory may set only what is true of every use (runtime, handler, code, encryption), takes at most an identifying argument, returns the builder interface (`IFunctionBuilder`, `ITableV2Builder`, …) so call sites can chain on it, and lives beside the map. Everything that varies (timeout, environment, grants, alarms, refs) is chained at the call site. No options bags. A second variant is a second factory, or code written inline. Share values (constants, paths, selectors) freely.

`core` · `decided` ([decision 2](https://github.com/laazyj/composureCDK/issues/784#issuecomment-7081589648))

### INLINE-3: A builder makes one resource and the parts it owns; resources that are peers in the graph are composed

An owned part, such as a log group, an execution role or an API's stage, exists only to serve its resource and shares its lifetime. A peer is reached by the rest of the graph in its own right: something refs it, grants on it or alarms on it, or it has edges to its siblings. When a component's result would be a set of peers, `compose()` them: as a subsystem in an app (DECL-2), or as a composite builder that returns `scoped(compose(...))` when it is reusable (INLINE-7).

A builder that exposes one peer beside otherwise owned parts, such as a queue it creates that one consumer reads, is a judgement call. Move to `compose()` once a second peer appears, a peer gains an edge to a sibling, or the peer needs configuration of its own. A builder that hides peers hides their dependency map, and gives each peer only the configuration it chose to pass through.

`core` · `decided` ([decision 8](https://github.com/laazyj/composureCDK/issues/784#issuecomment-7257580671))

### INLINE-4: Logic beyond a builder chain goes in a named builder of its own

When a component needs validation or a resource the library doesn't cover, write a builder in a module of its own, in the library's shape, and create it inline (`createX()`). When it would create peers, INLINE-3 applies. Keep each validation with whatever knows the thing it checks. If the library should cover it, [report the gap](#reporting-a-gap-in-composurecdk).

`core` · `decided` (the [`recommended` lint preset](../../packages/eslint-plugin/README.md#rules)) · enforced: `lint` · see: [Implementing a component with a builder](../architecture.md#implementing-a-component-with-a-builder)

### INLINE-5: Your app's helper modules hold pieces, not components

A state-machine definition, constants, log formats and URI helpers live in helper modules. They take resources that are already resolved, and never resolve refs or build whole components.

`core` · `established`

### INLINE-6: Export only what another module or test imports; delete unused helpers and options on every refactor

Keep `xOf` selectors private. Keep a one-line `ref` beside its only consumer, and move it to a shared module only once a second consumer needs it. In an app, keep a type private while only an exported signature uses it, and export it once another module names it. A library exports it (LIB-1).

`core` · `established`

### INLINE-7: Don't use `scoped()` in an app; keep it for reusable composite builders

It changes the construct path of everything under it (PATH-1).

`core` · `decided` ([decision 5](https://github.com/laazyj/composureCDK/issues/784#issuecomment-7081589648)) · see: [Encapsulating a system with `scoped`](../architecture.md#encapsulating-a-system-with-scoped)

## The library's vocabulary

### VOCAB-1: Grant with a typed `*Grants` first, then `grantVia`, then a raw statement

Declare permissions on the grantee's builder with the library's typed grants. When none is tight enough, use `grantVia(ref, fn)`, and write a raw `PolicyStatement` only when neither fits. A missing typed grant is worth [reporting](#reporting-a-gap-in-composurecdk). Don't let a second grant style grow alongside the library's.

`core` · `established` · see: [ADR-0013](../adr/0013-consumer-side-grants.md)

### VOCAB-2: Grant the narrowest action, on the narrowest resources, that the code needs

When the library adds a narrower verb, sweep every grantee for over-grants, not just the line you came to change. Scope resources too: no account or region wildcard in an ARN the code reaches in one account, whether in the ARN's own fields or in a name that encodes them. Size a role's grants to the least-reviewed code its trust policy admits. Only the trust policy limits who can assume it: a check on the caller's side is no boundary when that code can change it, as a GitHub workflow's `if:` can, because on `pull_request` the workflow file is the pull request's own. So the role that deploys trusts only the branches that deploy, and a role pull requests can assume gets read and lookup access only, such as CDK's lookup role.

`core` · `established` · see: [GitHub Actions](../../packages/iam/README.md#github-actions), [CDK bootstrap roles](../../packages/iam/README.md#cdk-bootstrap-roles)

### VOCAB-3: Work with refs through `ref`, `Ref<T>.map()`, `combine()` and `dependsOn()`

In the declaration, never `resolve()` a ref and then change what it returns. To deploy one component after another that nothing in its template references, wrap it in `dependsOn(component, { target, sources })` rather than an inline `Lifecycle` that calls `node.addDependency(resolve(…))`. A builder resolves its own props inside `build()`, which is how [Ref support](../architecture.md#implementing-ref-support-in-a-builder) works.

`core` · `established` · see: [Combining refs](../architecture.md#combining-refs--one-consumer-many-dependencies), [Deploy-time dependencies](../architecture.md#deploy-time-dependencies-with-dependson), [ADR-0022](../adr/0022-deploy-dependencies-at-composition.md)

### VOCAB-4: Check the library before writing L1 constructs or IAM by hand

Look for a builder (budgets, Bedrock, WAF, …) and its recommended-defaults methods first.

`core` · `established`

### VOCAB-5: Check what a library builder, or CDK itself, synthesizes against your own policies

App-wide policy reaches only constructs in the tree. A builder can add resources you didn't expect, such as a custom-resource Lambda whose log group has no retention, and CDK adds its own, for strong cross-region references and OIDC providers. When a library builder does it, replace it locally (DECL-8) and [report the gap](#reporting-a-gap-in-composurecdk). Check them against the library's defaults too: a Lambda function CDK adds for itself gets a log group that never expires. Report it as a library gap. In a deployed app, the log groups Lambda already created must be imported or removed before CloudFormation can create them.

`core` · `established`

## Defaults

### DEFAULT-1: Know how a builder's defaults combine with what you pass, and add only the difference

Top-level props replace the default, so passing a config object, or a list such as `.lifecycleRules([...])`, can drop the whole default, so repeat each of its fields you still want, such as a log prefix. Override only what differs: spread the exported defaults (`BUCKET_DEFAULTS`, `DEFAULT_BUCKET_LIFECYCLE_RULES`, …) and add the difference. To change one entry of a default list, keep the others (filter by `id`) and replace that one. Then check how what you add combines with what stays: an expiry rule on a versioned bucket combines with the default noncurrent-version rule, and keeps objects longer than either says alone.

Don't restate a default, in a setter that passes the default's value or in a comment that describes it. A restated value stops tracking the library's, and a comment drifts. The exception is a default DEFAULT-3 asks you to state.

`core` · `established` · see: [Defaults](../architecture.md#defaults), [ADR-0009](../adr/0009-defaults-yield-to-mutually-exclusive-siblings.md)

### DEFAULT-2: Opt out of a secure default explicitly, at the call site or in the setting that decides it

A reviewer then sees each weakened default where it is set. When one setting decides an opt-out for every use, such as whether an environment's data is retained, make it in that setting's one resolver (LAYER-3) and test each value.

`core` · `established`

### DEFAULT-3: State the defaults that rollback, security or shared resources depend on, and assert them in a test

A library upgrade can change a default. Stating it in a comment isn't enough: comments drift.

`core` · `established` · enforced: `test`

## Construct paths and logical IDs

### PATH-1: Logical IDs follow the compose tree, so settle the hierarchy before production

Nesting `compose()`, `scoped()` and moving a component between builders all change construct paths, and so logical IDs, alarm names and anything derived from paths. That replaces resources.

`core` · `established` · see: [ADR-0012](../adr/0012-explicit-build-id-decoupled-from-compose-key.md), [ADR-0020](../adr/0020-scoped-system-construct.md)

### PATH-2: Prove a layout refactor is a pure refactor

Diff the synthesized templates resource by resource, for every stack and every deploy variant. A CDK snapshot test in the suite shows that diff on every change.

`core` · `established`

### PATH-3: When a resource has to move, keep its ID or plan its replacement

- To nest a deployed system without changing its IDs, pin them with `at(id, component)`, giving the component's full build id, not its key.
- To keep a component in a subsystem where it is when a key is renamed, pin it with `at.relative(segment, component)` in the subsystem. It replaces only the component's key, so the subsystem names nothing outside it (DECL-4). Pin the subsystem's key the same way in the app layer.
- When a resource changes which construct creates it (a builder option replaces a workaround, or it moves between builders), `at()` can't keep its path. If its replacement would do harm (below), pin its logical ID with `overrideLogicalIds(component, select)`.
- Otherwise CloudFormation creates the new resource before deleting the old one. Plan for both existing at once (for example `retainOnDelete`), and change a unique physical name, or keep it through the builder's `configure` hook.
- Rename with `cdk refactor`.
- A replacement does harm when it would fail (a fixed physical name, a distribution's alias in use, a DNS record), when the resource holds data, when something outside the stack depends on it by ID, ARN or endpoint, or when it would be deleted silently. It is deleted silently when its name doesn't change with its logical ID and the service takes the name over instead of rejecting it, as CloudWatch does with an alarm you named yourself. Let the rest be replaced, such as unnamed functions and execution roles, and alarms with default names: those are derived from the construct path, so a move renames them.
- Pin ahead of any change only a resource whose replacement would be expensive or silent (the last three above), once a snapshot test shows every move (PATH-2). Don't pin ahead one whose replacement would only fail: it rolls back, and the change that moves it keeps its ID or renames it. Each pin freezes a path PATH-1 lets follow the compose tree.
- Retain a resource whose loss is costly, such as a hosted zone, with `applyRemovalPolicy(RemovalPolicy.RETAIN)`. A pin keeps the ID but doesn't stop deletion.

A logical ID is pinned when it depends on no compose key, system id or nesting: `at()` with a literal id, `at.relative()` on the component and on every system that encloses it, up to a constant build id (PATH-4), `overrideLogicalIds` (or CDK's `overrideLogicalId`), or a literal id at a stack's root.

`core` · `established` · see: [Pinning a component's construct id](../architecture.md#pinning-a-components-construct-id-with-at), [Pinning a resource's logical id](../architecture.md#pinning-a-resources-logical-id-with-overridelogicalids), [ADR-0024](../adr/0024-pin-logical-ids-at-composition.md)

### PATH-4: Build the system under a constant id, never one derived from a setting

The id passed to `build()` prefixes every construct path. Taken from configuration, such as a domain name, it lets a settings change replace most of the system's resources (PATH-1).

`core` · `established`

## Tests

### TEST-1: Build every test through one function that pins every input, with the CLI's context

Pass it the context from the same `cdk.json` the CLI uses, never a copy: an `App` built in a test gets none unless passed in (`new App({ context })`). If the app reads `CDK_DEFAULT_ACCOUNT`, blank it in the test config. Say what the tests replace on purpose, such as fixture content.

`core` · `established`

### TEST-2: Synthesize the real app, once per context, and test each subsystem on its own

Build each subsystem into a bare `Stack` with inputs the real app doesn't use yet.

`core` · `established`

### TEST-3: Find a resource by its identity, and assert there is exactly one

Never find it by position or a literal logical ID, which breaks on restructure. The exception is a test whose purpose is to pin a deployed resource's logical ID (PATH-3).

`core` · `established`

### TEST-4: Pin what matters exactly

That means the sorted list of alarms (by component key, TEST-7), IAM statements and trust conditions, redaction lists, bucket policies, retention, deliberate ID pins, and `DependsOn` where order matters. Use `toEqual`, not `arrayContaining` or a text search. Don't assert that every alarm or fixed-name resource is pinned: only what PATH-3 says to pin ahead. A snapshot shows that a template changed, not whether the change is safe, and its update is easy to approve, so it doesn't count as a pin.

`core` · `established`

### TEST-5: Check every stack for annotations, with `it.each` so a failure names the stack

CDK reports some mistakes only as warnings on synth, such as an unset cross-stack reference strength. When the app can synthesize only once, as some construct libraries require, read each stack's messages from that one cloud assembly.

`core` · `established`

### TEST-6: Test both variants of an optional feature, and the failure path

Synthesize every deploy variant, and assert that what is forbidden is absent from the whole template. Guard a security property with `node.addValidation`, and expect synthesis to throw when it is broken.

`core` · `established`

### TEST-7: Assert what clients depend on, not the library's internal naming

For a library-default alarm, assert it by your component key. For an alarm you configured, also assert its metric, dimensions and threshold.

`core` · `established`

### TEST-8: Never pass vacuously

Check a population is non-empty before looping over it. Don't select it by the property under test. Derive expected counts and lists from the source they must cover, never a hard-coded number.

`core` · `established`

### TEST-9: Check invariants across the whole template

For example: every alarm has actions, every role can decrypt with its table's key, and every handler keeps its shared environment. When one can't hold yet, such as alarm actions before their destination exists, mark its test pending (`it.todo`) rather than pinning the gap.

`core` · `established`

### TEST-10: When more than one app synthesizes the system, compare their templates

The CLI's app and a pipeline's app can drift apart. Diff their templates as PATH-2 does, leaving out only what must differ, such as asset locations.

`core` · `provisional`

## Deploying

### DEPLOY-1: Template tests aren't enough: deploy early to a disposable account

Fire each new kind of alarm once, and exercise each cross-stack path, including a failure you cause on purpose. Don't trust a claim that "the service does X itself" until a deploy shows it. Scale it to the app: for a small app in one account, a reviewed `cdk diff`, CloudFormation's rollback and a smoke test can stand in for a disposable account.

`practice` · `established`

### DEPLOY-2: Turn every failure found on deploy into a synth-time guard or a template-wide test

A failure found on deploy costs a deploy cycle every time it recurs. A guard (`node.addValidation`) or a test over the whole template (TEST-9) finds the same mistake at synth, wherever it recurs.

`practice` · `established` · enforced: `test`

## Alarms

### ALARM-1: Keep every alarm the builders recommend; turn one off only for a reason specific to your system

For example, the signal can't occur in this system, the alarm duplicates another, or it costs more than it is worth. Give the reason beside the opt-out. A reason that holds for every use of a shared factory may sit in the factory (INLINE-2).

`core` · `established`

### ALARM-2: An alarm's description says what it measures and what breaching it means

Leave out what changes: remediation steps, runbook links and owners.

`practice` · `decided` ([decision 8](https://github.com/laazyj/composureCDK/issues/784#issuecomment-7257580671))

### ALARM-3: Decide where alarms go once, for the whole system, and in every region that has alarms

Until then, alarms change state and notify no one. An alarm can only notify a topic in its own region, and `alarmActionsPolicy` fails synthesis for one that notifies a topic in another. Route alarms with one `alarmActionsPolicy` on the `App`, or, when each region's topic is a lookup the stack layer makes, on every stack in each region that has alarms. When the topic is a component, name it with a `ref`: the policy resolves it from each alarm at synth, so it is still installed before the system builds. When the topic differs by region, let the actions choose by `Stack.of(ctx.cfn).region`, from a `ref` that `combine`s each region's topic. However alarms are routed, pin it with a test that every alarm in every stack has actions (TEST-9).

`core` · `established` · see: [Actions from a component](../../packages/cloudwatch/README.md#actions-from-a-component), [Per-region routing](../../packages/cloudwatch/README.md#per-region-routing-a-topic-in-each-region)

### ALARM-4: Account-scoped components live once per account and region, in a stack that lives as long as the account

Budgets and account-level alarms sit together, in a stack that is never torn down with an environment. When several apps share an account, one of them owns these, or an app of their own does, and the others import what they need, such as the GitHub OIDC provider.

`core` · `established`

## Dependencies

### DEP-1: List only the `@composurecdk/*` packages the code imports, and their peer dependencies, on one version

A peer dependency is part of a package's contract; left out, it installs at a version nothing ties to the others. One version means what is installed: a lockfile can keep an old version under a range that excludes it.

`practice` · `established`

## Writing a builder library

These apply when you publish builders for others to use, such as a library that fills a DECL-8 gap. Start by extending the `recommended` and `libraryAuthor` [lint presets](../../packages/eslint-plugin/README.md#presets), which check much of what a library owes its consumers; the rules here are what they don't, or don't yet, check. The rules above apply too, wherever a library builds a system of its own. Read them for a library where they assume an app: a part the wrapped library requires for the resource to exist is owned (INLINE-3), even when other components ref it, and the shared test app (TEST-1) pins a private `outdir` and a blank CLI environment, since there is no `cdk.json`. See also [Public API](../architecture.md#public-api) and [Implementing a component with a builder](../architecture.md#implementing-a-component-with-a-builder).

### LIB-1: Export every type your emitted declarations name, starting with each `*BuilderProps`

A consumer's declaration emission has to name them, and fails with TS2883 when the package doesn't export one.

`library` · `decided` ([ADR-0001](../adr/0001-builder-type-emission.md))

### LIB-2: A durable name is a required prop, never derived from the build id or the compose key

A name that must not change, such as a physical name, would otherwise change whenever the construct path does (PATH-1).

`library` · `decided` ([feedback 1](https://github.com/laazyj/composureCDK/pull/859#issuecomment-7106549266)) · see: [ADR-0012](../adr/0012-explicit-build-id-decoupled-from-compose-key.md)

### LIB-3: Type "at least one" as a non-empty tuple, and check it at run time for JavaScript callers

Otherwise a builder that needs at least one value can be configured with none. The tuple only reaches TypeScript callers.

`library` · `decided` ([feedback 1](https://github.com/laazyj/composureCDK/pull/859#issuecomment-7106549266))

### LIB-4: Identify a value by a `Symbol.for` brand, never `instanceof`

The ESM and CommonJS copies of a package can both load in one process, even through a relative import. For a CDK class you can't brand, read its L1 instead.

`library` · `decided` ([ADR-0007](../adr/0007-dual-esm-cjs-publishing.md), [ADR-0011](../adr/0011-cross-component-relationship-guards.md)) · enforced: `lint` ([`no-realm-bound-instanceof`](../../packages/eslint-plugin/docs/rules/no-realm-bound-instanceof.md))

### LIB-5: Test a builder that wraps another library through what it synthesizes

That is the template, or the wrapped library's own output when that is its product. Don't assert on the wrapped library's internal APIs, such as underscore-prefixed methods, or on how it treats your arguments: they change without notice.

`library` · `decided` ([feedback 5](https://github.com/laazyj/composureCDK/pull/859#issuecomment-7106549266))

### LIB-6: Say when a builder creates a resource with a fixed physical name, and how to keep its logical ID

Only the library knows the name is fixed, and it can't pin the ID itself without replacing the resource for consumers who already deployed it. Its docs say that moving it would fail, and to keep its ID with `at()` when it moves (PATH-3).

`library` · `provisional`
