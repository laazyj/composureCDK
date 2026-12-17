# ComposureCDK rules for coding agents

These are the rules for writing, changing or reviewing an app or builder library built with ComposureCDK, condensed for coding agents. ComposureCDK is newer than most training data, so follow these rules rather than habits carried over from plain CDK.

Each rule has an ID from the [catalogue of principles](https://github.com/laazyj/composureCDK/blob/main/docs/guide/principles.md), which gives its reasons and confidence. [Architecting a ComposureCDK app](https://github.com/laazyj/composureCDK/blob/main/docs/guide/architecting-an-app.md) works through them with a running example. Cite rule IDs in review comments and change descriptions, so a person can look each one up. To review a change against these rules, use the [review rubric](review-rubric.md). To audit, upgrade or refactor an existing app, follow [the audit guide](audit.md) first.

## Rules

### Layers

- **LAYER-1** Keep configuration, app, stack and system as separate layers, for example `config.ts`, `app.ts`, `stacks.ts` and a file per subsystem; a small app can share one file. A layer uses only what the layers before it provide.
- **LAYER-2** Read every external input (context, `process.env`, files) once, in the configuration module, into typed settings. Nothing below the app reads them. Take `env` as a parameter so tests can drive it.
- **LAYER-3** Validate settings against a closed set and throw on anything else. Check combinations at synth. Give each switch one resolver that holds its default.
- **LAYER-4** Never hard-code an account. Take the expected account from committed config or from context the pipeline passes, and fail synthesis when it differs from `CDK_DEFAULT_ACCOUNT`. Require it to be named when the credentials are for an account with a deployed environment; a developer's own account may default to its credentials.
- **LAYER-5** Install app-wide policy once, on the `App`, with the library's policies (`templateTextPolicy`, `tagPolicy`, `alarmActionsPolicy`, …) before writing your own. Don't configure per builder what a policy already enforces. Route alarms as ALARM-3 says.
- **LAYER-6** A stack carries an environment (account, region, tags, retention, deploy order), never resources or wiring of its own. Split stacks by deployment unit (region, lifetime, blast radius, a reference cycle), not by business area.
- **LAYER-7** One stack: `singleStack(createStackBuilder()…)`. A stack per top-level subsystem: `.withStacks(map)`. Stacks per Region or per deployment unit: `groupedStacks(groups, placement)`. Place top-level subsystems, never their inner components, except a subsystem's own components that must sit in different stacks (region, reference cycle). In a flat system, `.withStacks(map)` may send several keys to the same stack built in the stack layer. Pin a deployed builder's stack with `.stackName()`, or `at()`, before renaming it.
- **LAYER-8** Put a region-bound resource in a stack in that region. Don't switch it off, or leave a default-off feature off, for that reason; for cost, that is DEFAULT-2.
- **LAYER-9** Choose between variants of the system with an expression in the app layer's `compose()` call, from settings passed in as parameters.
- **LAYER-10** Within one account, connect stacks with `ref`, in the same region or another; choose the reference strength (a strong cross-region reference makes replacing the producer take two deploys). Across accounts: a deterministic name built by one helper both sides import, and tested against the synthesized resource. If a name links stacks in one account, add the deploy order with `addStackDependency` in the stack layer.

### The declaration

- **DECL-1** The `compose()` declaration is the architecture diagram. Keep each component's builder chain, key configuration, grants and refs in it.
- **DECL-2** Start with one flat `compose()`. Split into subsystems along the high-level design, not by size, and before the first production deploy. A separately deployed concern with no edges to the system, such as a CI deploy role, may be its own `compose()` in its own stack.
- **DECL-3** Put every dependency in the dependency map, and pass every input as a `ref` in the declaration. Never resolve a `ref` the declaration didn't pass in.
- **DECL-4** Give each subsystem typed `Ref<T>` parameters for what it needs, and wire them in the app layer. Subsystems never import each other or use each other's keys.
- **DECL-5** Make each side effect that creates resources a named component in the map. Keep `.afterBuild()` for outputs, and pin logical IDs with `overrideLogicalIds`; apply policy app-wide or stack-wide instead, unless neither is narrow enough.
- **DECL-6** Write each component as one fluent expression in the map. Don't hoist it into a variable or wrap it in a helper.
- **DECL-7** When components come from a record or a condition, derive their dependency entries from the same source. Build each from one function of the entry.
- **DECL-8** Never create a construct outside `compose()` and pass it in. Wrap one with no ComposureCDK builder in a builder of your own. Lookups (`fromBucketName`, `fromLookup`) and stacks are the exceptions: make them in the stack or app layer and pass them in as typed inputs. If the consuming prop takes no `ref`, report the gap.
- **DECL-9** When siblings change a shared parent and the order matters, list each one's predecessor in the dependency map. Siblings with no edge between them have no defined order.

### Abstraction

- **INLINE-1** Write it inline first. Extract only what is reused.
- **INLINE-2** A shared factory sets only what every use shares, takes at most an identifying argument, and returns the builder interface. No options bags.
- **INLINE-3** A builder makes one resource and the parts it owns (log group, role, stage). When the result would be a set of peers, which other components ref, grant on or alarm on, or which have edges between them, `compose()` them: a subsystem in an app, or a composite builder returning `scoped(compose(...))` when reusable. One exposed peer is a judgement call.
- **INLINE-4** Put logic beyond a builder chain in a named builder in a module of its own, in the library's shape, and create it inline.
- **INLINE-5** Your app's helper modules hold pieces (a state-machine definition, constants), take resolved resources, and never build whole components.
- **INLINE-6** Export only what another module or test imports. In an app, keep a type that only an exported signature uses private; a library exports it (LIB-1). Delete unused helpers and options on every refactor.
- **INLINE-7** Don't use `scoped()` in an app; keep it for reusable composite builders.

### The library's vocabulary

- **VOCAB-1** Grant with the library's typed `*Grants` on the grantee's builder, then `grantVia`, and a raw `PolicyStatement` only when neither fits.
- **VOCAB-2** Grant the narrowest action on the narrowest resources the code needs: no account or region wildcards in ARNs it reaches in one account (a name that encodes them included), and read and lookup only (`cdkBootstrapGrants.assume(["lookup"])`) for a role whose trust policy admits unreviewed code, such as pull requests, whatever a workflow's `if:` says.
- **VOCAB-3** Use `ref`, `Ref<T>.map()` and `combine()`. Order deploys with `dependsOn(component, { target, sources })`, not an inline `Lifecycle` that resolves refs.
- **VOCAB-4** Look for a library builder before writing L1 constructs or IAM by hand.
- **VOCAB-5** Check what a library builder, or CDK itself (custom-resource Lambdas for strong cross-region references and OIDC providers), synthesizes against the app's policies, which reach only constructs in the tree, and the library's defaults (a CDK-added Lambda's log group never expires: report the gap).

### Defaults

- **DEFAULT-1** Top-level props replace a builder's default, so pass only the difference and repeat the fields of a default object you still want. Extend a default list by spreading the exported default; to change one entry, keep the others by `id` and replace that one. Check how what you add combines with what stays. Don't restate a default in a no-op setter or a comment, except one DEFAULT-3 asks you to state.
- **DEFAULT-2** Opt out of a secure default explicitly: at the call site, or in the one resolver of the setting that decides it for every use, tested for each value.
- **DEFAULT-3** State in code, not only in a comment, the defaults that rollback or security depend on, and assert them in a test.

### Construct paths and logical IDs

- **PATH-1** Construct paths follow the compose tree. Nesting a `compose()` or moving a component replaces its resources.
- **PATH-2** Prove a refactor is pure by diffing the synthesized templates resource by resource. A snapshot test shows that diff on every change.
- **PATH-3** To move a deployed component without replacing it, pin its ID with `at(id, component)`, using its full build id, not its key. In a subsystem, pin a component with `at.relative(segment, component)`, which replaces only its key, and pin the subsystem's key in the app layer the same way, so neither names the other's keys (DECL-4). When a resource changes which construct creates it, pin its logical ID with `overrideLogicalIds(component, select)`. Otherwise plan the replacement. One that would only fail (a fixed name, an alias in use, a DNS record) rolls back: keep its ID or rename it when it moves, and don't pin it ahead. Once a snapshot test (PATH-2) is in place, pin ahead of any change only a resource that holds data, that something outside the stack depends on, or whose replacement would delete it silently: its name doesn't change with its logical ID and the service takes the name over instead of rejecting it (an alarm you named yourself). Don't pin functions, roles or alarms with default names, which are derived from the construct path. A pin doesn't stop deletion: retain a costly one (a hosted zone) with `applyRemovalPolicy(RemovalPolicy.RETAIN)`. A logical ID is pinned only when no compose key, system id or nesting reaches it; CDK's `overrideLogicalId` and a literal id at a stack's root also pin.
- **PATH-4** Build the system under a constant id, never one taken from configuration.

### Tests

- **TEST-1** Build every test through one function that pins every input (a `testApp()`, or a shared `buildApp(options)`), and pass it the context from the same `cdk.json` the CLI uses: `new App()` in a test gets none.
- **TEST-2** Synthesize the real app once per context. Test each subsystem in a bare `Stack`.
- **TEST-3** Find a resource by its identity, and assert there is exactly one. Never by position or a literal logical ID, except in a test that pins a deployed resource's logical ID.
- **TEST-4** Pin exactly, with `toEqual`: alarms, IAM statements, trust conditions, policies, retention, ID pins. A snapshot shows change, not safety, and doesn't count. Don't assert that every alarm or fixed name is pinned: only what PATH-3 pins ahead.
- **TEST-5** Check every stack for warnings and errors, with `it.each` so a failure names the stack. If the app can synthesize only once, read them all from one `app.synth()`.
- **TEST-6** Test both variants of an optional feature, and the failure path.
- **TEST-7** Assert what clients depend on, not the library's internal naming: a library-default alarm by your component key.
- **TEST-8** Never pass vacuously: check a population is non-empty, and don't select it by the property under test.
- **TEST-9** Check invariants across the whole template, such as every alarm having actions. Mark one that can't hold yet as pending, rather than pinning the gap.
- **TEST-10** When more than one app synthesizes the system (the CLI's and a pipeline's), compare their templates, leaving out only asset locations.

### Deploying

- **DEPLOY-1** Template tests aren't enough. Deploy early to a disposable account; in a small single-account app, a reviewed `cdk diff`, rollback and a smoke test can stand in for one.
- **DEPLOY-2** Turn every failure found on deploy into a synth-time guard or a template-wide test.

### Alarms

- **ALARM-1** Keep every recommended alarm. Turn one off only for a reason specific to the system (the signal can't occur, it duplicates another, it costs more than it is worth), given beside the opt-out. A reason that holds for every use of a shared factory may sit in the factory (INLINE-2).
- **ALARM-2** An alarm's description says what it measures and what breaching it means, not remediation steps, runbook links or owners.
- **ALARM-3** Route alarms once, for the whole system, in each region that has alarms (an alarm can only notify a topic in its own region; `alarmActionsPolicy` fails synthesis otherwise): one `alarmActionsPolicy` on the `App`, or on every such region's stacks when each region's topic is a lookup. When the topic is a component, pass a `ref` to it; the policy resolves it at synth, so it is still installed before the system builds. When the topic differs by region, choose by `Stack.of(ctx.cfn).region` in a function the `ref` resolves to. However alarms are routed, test that every alarm in every stack has actions.
- **ALARM-4** Keep account-scoped components once per account and region, in a stack that lives as long as the account. When apps share an account, one owns them and the others import them.

### Dependencies

- **DEP-1** Depend only on the `@composurecdk/*` packages the code imports and their `@composurecdk/*` peer dependencies, all on one version. After a bump, check what is installed, not only `package.json`.

### Writing a builder library

Extend the `recommended` and `libraryAuthor` presets of `@composurecdk/eslint-plugin` first. Under typescript-eslint's `strict` configs, keep `@typescript-eslint/no-unsafe-class-instance-assignment` on: type your scope as `Construct`, and wrap an `IConstruct` from a CDK API in `asConstruct()` instead of casting it ([the plugin's README](https://github.com/laazyj/composureCDK/blob/main/packages/eslint-plugin/README.md#alongside-typescript-eslints-strict-configs)). A part the wrapped library requires is owned (INLINE-3), even when ref'd, and the shared test app (TEST-1) pins a private `outdir` and a blank CLI environment.

- **LIB-1** Export every type your emitted declarations name, starting with each `*BuilderProps`.
- **LIB-2** Make a durable name a required prop. Never derive it from the build id or the compose key.
- **LIB-3** Type "at least one" as a non-empty tuple, and check it at run time.
- **LIB-4** Identify a value by a `Symbol.for` brand, never `instanceof`.
- **LIB-5** Test a builder that wraps another library through what it synthesizes, not that library's internals.
- **LIB-6** Document that a builder creates a resource with a fixed physical name, and how to keep its logical ID with `at()` when it moves.

## Don't and do

The layouts reviewers rejected most often. Names not imported from `@composurecdk/*` (`handler`, `processorAlarms`, `PROCESS_TIMEOUT`, `DataPlane`, `ingestEdge`, `SearchCluster` and its builder, `StreamConsumerBuilder`) are the app's own, for illustration: don't look for them in the library.

### A dependency hidden inside `build()` (DECL-3)

```ts
// Don't: the queue's dependency on the DLQ is invisible in the declaration
queue: {
  build: (scope, id, context) =>
    createQueueBuilder()
      .deadLetterQueue({
        queue: resolve(ref("dlq", (r: QueueBuilderResult) => r.queue), context),
        maxReceiveCount: 5,
      })
      .build(scope, id),
},

// Do: the input is a ref in the declaration, and the edge is in the map
queue: createQueueBuilder().deadLetterQueue(
  ref("dlq", (r: QueueBuilderResult) => ({ queue: r.queue, maxReceiveCount: 5 })),
),
// …
{ dlq: [], queue: ["dlq"] }
```

### A factory that takes the component's configuration (INLINE-2)

```ts
// Don't: timeout and grants move out of the declaration
processor: backendFunction("process", { timeout: PROCESS_TIMEOUT, grants: [write(data)] }),

// Do: the factory sets what every use shares; the call site chains the rest
export const handler = (name: string): IFunctionBuilder =>
  createFunctionBuilder()
    .runtime(Runtime.NODEJS_22_X)
    .handler("index.handler")
    .code(Code.fromAsset(`dist/handlers/${name}`));

processor: handler("process")
  .timeout(PROCESS_TIMEOUT)
  .grant(bucketGrants.write(ref("data", (r: BucketBuilderResult) => r.bucket))),
```

### A subsystem that knows another subsystem (DECL-4)

```ts
// Don't: ingest-edge.ts imports the data plane and uses its key
.grant(queueGrants.send(ref("dataPlane", (r: DataPlane) => r.queue.queue)))

// Do: ingest-edge.ts asks for a queue…
export function ingestEdge(settings: Settings, { queue }: { queue: Ref<IQueue> }) {
  // … .grant(queueGrants.send(queue))
}
// …and app.ts says which
ingestEdge: ingestEdge(config, { queue: ref("dataPlane", (r: DataPlane) => r.queue.queue) }),
```

### Peers built by one builder (INLINE-3)

```ts
// Don't: the DLQ has no builder, no edge, and only the settings this class passes on
class StreamConsumerBuilder implements Lifecycle<StreamConsumerResult> {
  build(scope: Construct, id: string) {
    const dlq = new Queue(scope, `${id}Dlq`);
    const processor = new Function(scope, `${id}Processor`, { ...this.props });
    processor.addEventSource(new DynamoEventSource(this.table, { onFailure: new SqsDlq(dlq) }));
    return { dlq, processor };
  }
}

// Do: compose the peers, so the map shows the edge and each keeps the library's defaults and alarms
class StreamConsumerBuilder implements Lifecycle<StreamConsumerResult> {
  build(scope: Construct, id: string, context?: Record<string, object>) {
    return scoped(
      compose(
        {
          dlq: createQueueBuilder("dlq"),
          processor: handler("process").addEventSource(
            "orders",
            dynamoEventSource(this.table, {
              onFailure: ref("dlq", (r: QueueBuilderResult) => r.queue),
            }),
          ),
        },
        { dlq: [], processor: ["dlq"] },
      ),
    ).build(scope, id, context);
  }
}
```

The [DynamoDB stream processor example](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/dynamo-stream-processor-app.ts) builds the same pair in an app.

### A construct created outside the graph (DECL-8)

```ts
// Don't: no dependency edge, no stack placement, a path outside the compose tree
const cluster = new SearchCluster(stack, "Search", { nodes: 3 });
compose({ api: handler("api").environment({ SEARCH_URL: cluster.url }) }, { api: [] });

// Do: wrap it in a builder of your own, and make it a component
compose(
  {
    search: createSearchClusterBuilder().nodes(3),
    api: handler("api").environment({
      SEARCH_URL: ref("search", (r: SearchClusterBuilderResult) => r.cluster.url),
    }),
  },
  { search: [], api: ["search"] },
);
```

### A wrapper around the builder chain (DECL-6, INLINE-1)

```ts
// Don't: the reader meets the wrapper before the builder
processor: withAlarms(handler("process").timeout(PROCESS_TIMEOUT), processorAlarms()),

// Do: one fluent expression, read top to bottom
processor: handler("process")
  .timeout(PROCESS_TIMEOUT)
  .addAlarm("rejected", processorAlarms.rejected),
```

## When the library falls short

When ComposureCDK lacks a builder, a grant or an option, [open a feature request](https://github.com/laazyj/composureCDK/issues/new?template=feature_request.md). To say one of these rules is wrong, missing or unclear, use the [Guide feedback template](https://github.com/laazyj/composureCDK/issues/new?template=guide_feedback.md).
