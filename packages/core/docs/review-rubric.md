# ComposureCDK review rubric

How to review a change to an app or builder library built with ComposureCDK. Each check stands alone and names the rule it enforces, so you don't need to read the [agent rules](agent-rules.md) to review; the [catalogue of principles](https://github.com/laazyj/composureCDK/blob/main/docs/guide/principles.md) gives each rule's reasons. An ID in parentheses is a related rule to cite with the finding.

## How to review

1. **Read the diff, then each `compose()` declaration it touches, in full.** A missing dependency edge shows only against the whole map.
2. **Work through the checks below.**
3. **Report only what you can point at:** a file and line, the rule, and a fix, in the format under [Reporting](#reporting). When two checks match the same code, report the more specific one.
4. **Don't report:**
   - what the type system, or the `@composurecdk/eslint-plugin` presets the project extends, already catch: a component missing from the dependency map, or `instanceof` across packages where the preset is on;
   - matters of taste the rules leave open, such as `.addAlarm()` against `.addAlarms()`;
   - a team's own process: comment style, change descriptions, how a workaround is tracked.
5. **When the fix belongs in ComposureCDK, say so,** and suggest a [feature request](https://github.com/laazyj/composureCDK/issues/new?template=feature_request.md) instead of a workaround.

## Severity

Severity is about impact:

- **Blocking:** replaces or deletes a deployed resource, widens access, hides a dependency, or breaks synthesis, deployment or run time.
- **Should fix:** makes the system harder to read, change or upgrade.
- **Consider:** low cost if left, such as test hygiene.

In an audit of existing code rather than a diff, read "widens access" as "is wider than the code needs", and use "consider" for a rule with no check below unless the finding meets one of these definitions.

Some rules are `provisional` in the catalogue: only one app has needed them so far. Whatever the severity, give the rule's reason with the finding, and accept a reason specific to the system in reply.

## Checks

### Construct paths and access

- **PATH-1** (blocking) A deployed component's construct path changes:
  - its key is renamed;
  - it moves into or out of a nested `compose()`, or between builders;
  - a system is newly wrapped in `scoped()` (INLINE-7);
  - it is wrapped in `at()` with an id other than its current full build id, such as a bare key inside a nested `compose()`, or in `at.relative()` with a segment other than its current key.

  Fix: keep its IDs with `at(id, component)` or `at.relative(segment, component)`, or with `overrideLogicalIds` when a resource moves between builders (PATH-3), or show with a synthesized template diff (PATH-2) what CloudFormation will replace.

- **VOCAB-2** (blocking) A grant is wider than what the code does, such as `readWrite` where the handler only reads, an account or region wildcard in an ARN the code reaches in one account (such as `arn:aws:iam::123456789012:role/cdk-hnb659fds-deploy-role-*`, whose `*` spans every region), or a role whose trust policy admits unreviewed code, such as pull requests, and can do more than read and look up (for CDK, assume more than the lookup role), whatever a workflow's `if:` says.
- **LAYER-4** (should fix) An account ID is written into the app as a default or constant, or the expected account falls back to `CDK_DEFAULT_ACCOUNT` when the credentials are for an account with a deployed environment, so the check against the credentials can't fail.
- **PATH-2** (should fix) The suite has no snapshot test (or synthesized-template diff) covering every stack and deploy variant, so a change that moves or replaces a deployed resource doesn't show in review.
- **PATH-3** (should fix) A resource whose deletion would be costly, such as a hosted zone, isn't retained with `applyRemovalPolicy(RemovalPolicy.RETAIN)`.
- **PATH-3** (consider) A resource that holds data, or that something outside the stack depends on by ID, ARN or endpoint, has no logical-ID pin. With no snapshot test, recommend adding one (PATH-2) before a pin. A pin ahead on anything else, such as a function, a role, an alarm or a resource whose replacement would only fail (a fixed name, an alias in use, a DNS record), is a nit. A logical ID is pinned when it depends on no compose key, system id or nesting: `at()` with a literal id, `at.relative()` on the component and on every system that encloses it, up to a constant build id (PATH-4), `overrideLogicalIds` (or CDK's `overrideLogicalId`), or a literal id at a stack's root.
- **PATH-4** (should fix) The system is built under an id taken from configuration: `.build(app, x)` where `x` comes from a setting.

### The declaration

- **DECL-3** (blocking) A component reads or changes a sibling, through a `ref`, a grant or `resolve(`, that isn't in its dependency entry. Fix: add the edge, and take the value as a builder prop set with a `ref`.
- **DECL-3** (should fix) An inline `{ build }` resolves a ref whose edge is in the map. Fix: a builder prop set with a `ref`, or `dependsOn` for deploy order (VOCAB-3). A builder in the library's shape that resolves its own props in `build()` is not a finding.

- **DECL-8** (blocking) A construct is created outside `compose()`, in a different stack or scope from the component it is passed into (or a value read from it is). Lookups and stacks are allowed. Fix: wrap the construct in a builder and make it a component, pinned with `at()` if it is already deployed. If the consuming prop takes no `ref`, report the library gap instead.
- **DECL-8** (should fix) The same, but the construct shares its only consumer's stack.
- **DECL-8** (consider) A lookup is made inside a system or subsystem module rather than passed in as a typed input.
- **DECL-9** (blocking) Siblings change a shared parent through an `add*`-style call and the order matters, but neither lists the other in the dependency map.
- **DECL-4** (should fix) A subsystem's module imports another subsystem's module, or uses another subsystem's key in a `ref`. Fix: take a typed `Ref<T>` parameter, and wire it in the app layer.
- **DECL-6** (should fix) A component is built in a variable and post-processed, or wrapped in a helper (`withX(builder, …)`) that adds grants, alarms or configuration out of sight (INLINE-1). A component built from a record (DECL-7) by one function of the entry is not a finding.
- **INLINE-2** (should fix) A shared factory takes an options object, or sets something that differs between its uses: a timeout, an environment, grants, alarms or refs.
- **INLINE-3** (should fix) A builder or inline `Lifecycle` returns two or more peers (resources other components ref, grant on or alarm on), or one peer with an edge to a sibling, rather than composing them. Fix: `compose()` them, as a subsystem, or wrapped in `scoped()` when the builder is reusable.
- **INLINE-3** (consider) A builder exposes one peer beside parts it owns. Raise it with the reason, and accept "one consumer, no edges" in reply.
- **DECL-5** (should fix) A side effect, such as a deployment, is made in `.afterBuild()` or inside another component's builder rather than as a component of its own.
- **DECL-2** (should fix) The system is split by size or by stack rather than along its high-level design.

### Layers and stacks

- **LAYER-2** (should fix) `tryGetContext` or `process.env` is read, or a file is read (`readFileSync`, a JSON import), below the app layer: in a subsystem, a component or a builder.
- **LAYER-3** (should fix) A context value is used without being checked against a closed set.
- **LAYER-5** (blocking) The app enforces an app-wide rule with its own Aspect or validation where a library policy does the same, and its version misses resources the library's reaches, such as the roles CDK adds for `crossRegionReferences` after Aspects run. [policies.md](policies.md), in the app's installed `@composurecdk/core`, lists the library's policies. Fix: install the library's policy once, on the `App`.
- **LAYER-5** (should fix) The same, where the app's version reaches every resource the library's does.
- **LAYER-5** (should fix) The same policy, with the same settings, is installed on every stack, or on the system's scope after `build()`, rather than once on the `App` before any stack exists. `alarmActionsPolicy` is ALARM-3's.
- **LAYER-5** (consider) A builder sets what an installed policy enforces, such as `.permissionsBoundary()` naming the same boundary on a role where `permissionsBoundaryPolicy` is installed. A different value set on purpose is not a finding. Fix: drop it.
- **LAYER-6** (should fix) A stack holds a resource of its own, created in it outside any `compose()` (`new X(stack, …)` or a builder's `.build(stack, …)`) and never passed into the system. Report this rather than INLINE-5. If it is passed in, report DECL-8 instead.
- **LAYER-6** (should fix) A stack is added per business area rather than per deployment unit (region, lifetime, blast radius, a reference cycle).
- **LAYER-7** (should fix) A placement (`groupedStacks` or `withStacks`) places a subsystem's inner component rather than the subsystem, other than components a subsystem places itself because they must sit in different stacks, for region or to break a reference cycle.
- **LAYER-7** (blocking) A stack built from a builder gets a new id, because its group, its `withStacks` key or the system id passed to `build()` is renamed, and the builder has no `.stackName()` or `at()` pin: the deployed stack is replaced.
- **LAYER-10** (blocking) A name that links accounts or regions is written out on both sides rather than built by one helper both import.
- **LAYER-10** (should fix) Two stacks in one account are linked by a name rather than a `ref`, and nothing orders their deploys.
- **LAYER-10** (consider) A strong cross-region `ref` points at a resource the change could replace, which will take two deploys.
- **ALARM-3** (should fix) A stack with alarms has no alarm routing, or no test checks that every alarm in every stack has actions.
- **ALARM-3** (should fix) The alarm topic is a component, but `alarmActionsPolicy` is installed per stack, or after `build()` with the built topic, instead of once on the `App` with a `ref` to it.

### The library's vocabulary and defaults

- **VOCAB-1** (should fix) A raw `PolicyStatement`, `addToPrincipalPolicy` or L2 `grant*()` call where the library has a typed `*Grants`, or `grantVia` would do.
- **VOCAB-3** (should fix) `node.addDependency(resolve(…))`, or an inline `Lifecycle` written only to order a deploy. Fix: `dependsOn(component, { target, sources })`.
- **VOCAB-4** (should fix) An L1 construct where a ComposureCDK builder exists.
- **DEFAULT-1** (should fix) A config object or list passed to a builder drops part of its default, for example a list replaced rather than extended by spreading the exported default.
- **DEFAULT-1** (consider) A setter or comment restates a default that would hold anyway, other than one DEFAULT-3 asks you to state.
- **DEFAULT-2** (blocking) A secure default is switched off anywhere but explicitly: at the call site, or in the one resolver of the setting that decides it, with a test of each value. Recommended alarms are ALARM-1's.
- **ALARM-1** (should fix) An alarm the builder would otherwise create is switched off (`recommendedAlarms(false)`, or a key set to `false`) with no reason specific to the system.

### Tests

- **TEST-3** (should fix) A test finds a resource by a literal logical ID or by position, or doesn't assert that exactly one matched. A test that pins a deployed resource's logical ID is the exception.
- **TEST-4** (should fix) IAM statements, trust conditions, alarms, policies, retention or ID pins are checked with `arrayContaining`, `objectLike`, a text search or only a snapshot, where `toEqual` would pin them.
- **TEST-8** (should fix) A loop over found resources has no check that it found any, or selects them by the property it then asserts.
- **TEST-5** (should fix) A stack is missing from the per-stack annotations check.
- **TEST-1** (consider) A test builds `new App()` itself rather than through the shared test app, or the shared test app doesn't load the `cdk.json` context.

### Dependencies

- **DEP-1** (should fix) After a change to `@composurecdk/*` versions, the lockfile resolves one outside its declared range, or more than one version. Read the lockfile, not only `package.json`.

### Builder libraries

Only for a change to a library of builders that others use.

- **LIB-1** (blocking) A builder's `*BuilderProps`, or another type its declarations name, isn't exported from the package.
- **LIB-2** (blocking) A physical name or other durable name is derived from the build id or the compose key.
- **LIB-3** (should fix) "At least one" is typed as a plain array, with no run-time check.
- **LIB-5** (should fix) A test asserts on the wrapped library's internal API rather than what it synthesizes.
- **LIB-6** (should fix) A builder creates a resource with a fixed physical name, and its docs don't say so or how to keep its logical ID when it moves.

## Reporting

One finding per problem, most severe first:

```md
**DECL-3** · blocking · `src/data-plane.ts:42`
The queue resolves `ref("dlq")` inside `build()`, so its dependency on the DLQ is missing from the map.
Fix: `.deadLetterQueue(ref("dlq", (r: QueueBuilderResult) => ({ queue: r.queue, maxReceiveCount: 5 })))`, and `queue: ["dlq"]`.
```

End with a count of findings by severity, or "No findings" when the change is clean. A reviewer who disagrees with a rule itself, rather than its application, can say so with the [Guide feedback template](https://github.com/laazyj/composureCDK/issues/new?template=guide_feedback.md).
