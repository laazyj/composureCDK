# Architecture

This document describes the core abstractions in ComposureCDK: the **Lifecycle** interface, the **Builder** pattern, **compose**, and **Ref** — the lazy reference mechanism that wires them together.

## Design Drivers

AWS CDK provides L2 constructs for individual resources, but leaves integration — wiring permissions, passing references between constructs, ordering creation — to the application developer. This produces procedural code where dependencies between components are implicit in execution order rather than declared as data.

ComposureCDK draws from Stuart Sierra's [Component](https://github.com/stuartsierra/component) library for Clojure. The central idea: a system is a collection of named components with declared dependencies. A framework resolves the dependency graph and manages the lifecycle. The developer defines components and their relationships; the framework handles the rest.

An additional problem shapes the design: **CDK construct configuration is verbose.** A Lambda function with VPC, IAM, logging, and tracing configuration requires dozens of lines of property assignments. The builder pattern reduces this to a fluent chain where only the non-default values need to be specified.

## Lifecycle

`Lifecycle` is the foundational interface. Every component in ComposureCDK implements it.

```typescript
interface Lifecycle<T, Context> {
  build(scope: Construct, id: string, context: Context): T;
}
```

- **`scope`** — The CDK construct scope, typed as the `Construct` class ([ADR-0025](adr/0025-build-scopes-are-construct.md)). Resources created during `build` are attached here.
- **`id`** — A unique identifier within the scope.
- **`context`** — The resolved outputs of this component's dependencies, keyed by component name.
- **`T`** — The type this component returns when built. Typically an object containing the CDK constructs and values the component produces (e.g., `{ function: lambda.Function }`).

A `Lifecycle` is deliberately minimal. It has one method. It does not manage its own dependencies or know where it sits in a larger system — that is the job of `compose`.

### Build results must be complete

A builder's result type (`T`) must include every significant resource the builder creates — not just the primary construct. If a builder creates auxiliary resources (such as a log group for access logging, or an IAM role), those resources must be exposed in the result so that consumers can reference, configure, or compose with them.

Resources that are created but not returned are invisible to the rest of the system. This breaks composability: a consuming component cannot declare a dependency on something it cannot see. It also makes testing harder, since there is no programmatic way to inspect or assert against the hidden resource.

The rule: **if a builder creates it, the result should expose it.**

### Why an interface, not a base class

Components are composed, not inherited. A component is any object with a `build` method that matches the signature. This keeps the coupling to ComposureCDK minimal — a component does not need to extend a framework class, call `super()`, or conform to a class hierarchy. It just implements a single method.

## compose

`compose` assembles components into a system.

```typescript
const system = compose(
  {
    database: databaseComponent,
    cache: cacheComponent,
    api: apiComponent,
  },
  {
    database: [],
    cache: [],
    api: ["database", "cache"],
  },
);
```

The first argument is a record of named components. The second declares each component's dependencies as an array of other component keys.

When `compose` is called, it:

1. Builds a directed acyclic graph from the dependency declarations.
2. Validates that the graph has no cycles. If a cycle is found, a `CyclicDependencyError` is thrown immediately — not deferred to build time.
3. Returns a new `Lifecycle` whose `build` method topologically sorts the graph and builds each component in dependency order, passing the resolved outputs of its dependencies as context.

The dependency record is the only build order `compose` promises: components with no path between them in the graph have no defined order relative to each other. When one must be built after another, declare that dependency ([DECL-9](guide/principles.md#decl-9-when-the-order-of-side-effects-on-a-shared-parent-matters-make-it-an-edge)).

### Eager validation

Cycle detection happens at composition time, not build time. This means structural errors in the system are caught as early as possible — when the system is defined, not when it is deployed. This follows from the project tenet that dependencies are data, and data can be validated.

### The result is a Lifecycle

`compose` returns a `Lifecycle`. This means a composed system can itself be used as a component in a larger system. Composition is recursive — systems can be nested without special handling. When a composed system is nested, the parent context flows through: components inside the nested system can `ref("outerKey")` to reach siblings of the nested system, provided the outer `compose` declares the corresponding dependency. Inner dependency values shadow the parent context on key collision, matching lexical scoping ([ADR-0003](adr/0003-nested-compose-context-propagation.md)).

### Pinning a component's construct id with `at`

By default a component's construct id is derived from its key as `` `${parentId}/${key}` ``. Nesting an already-deployed system under a new key therefore lengthens every construct path and rotates every CloudFormation logical id — a destructive replacement. `at(id, component)` decouples the construct id from the wiring key: `compose` builds the tagged component under `id` verbatim, so a nested system preserves the logical ids it had standalone. Give it the component's full build id, such as `System/ingest/reporter` for a component nested in a subsystem, not its key: a bare key moves it. `compose()` reads the pin only on a component's outermost object. To write a combinator that wraps a component, build the wrapper with `wrap(inner, build)`, as `dependsOn` does: it carries `inner`'s pin, so `at()` can go inside the combinator or outside it. A hand-written wrapper hides the pin and is built under its derived id. `at()` then throws at synth, naming both ids, rather than rotate the component's logical ids ([#853](https://github.com/laazyj/composureCDK/issues/853)); two different pins on one component throw the same way.

```typescript
compose(
  { existing: at("MySystem", deployedSystem), addition },
  { existing: [], addition: [] },
).build(app, "MySystem");
// deployedSystem's components build at `MySystem/<key>`, not
// `MySystem/existing/<key>` — logical ids preserved.
```

`at.relative(segment, component)` pins only the last segment: `compose` builds the component as though its key were `segment`, keeping the prefix it would add (or at `segment` alone under `scoped()`). A subsystem uses it to pin its own components without spelling out where the app places it, which a full build id would ([DECL-4](guide/principles.md#decl-4-wire-subsystems-together-in-the-app-layer-with-typed-reft-parameters)), and the app pins the subsystem's key the same way, so renaming either key moves nothing. It follows `at()`'s rules for collisions, wrappers and `wrap()`; the [core README](../packages/core/README.md#pinning-a-components-id-at-and-atrelative) has an example.

The id rides on a `Symbol.for` brand that only `compose` reads; the wiring key (used in the dependency map and in `ref()`) is unaffected. A pinned id shares the sibling namespace of the scope it builds into, so `compose` throws if it collides with another component's id. See [ADR-0012](adr/0012-explicit-build-id-decoupled-from-compose-key.md).

### Pinning a resource's logical id with `overrideLogicalIds`

`at()` keeps where a component sits, not which construct creates a resource inside it. When a deployed resource moves to another creator, such as a builder option that replaces a workaround, `overrideLogicalIds(component, select)` from [`@composurecdk/cloudformation`](../packages/cloudformation/README.md#overridelogicalids) pins the logical ids of the resources `select` picks from the component's result. Pin only a resource whose replacement would fail, lose data or break something that depends on it ([PATH-3](guide/principles.md#path-3-when-a-resource-has-to-move-keep-its-id-or-plan-its-replacement)). Prefer `at()` when a whole component moved: it keeps everything derived from the path, not only logical ids. See [ADR-0024](adr/0024-pin-logical-ids-at-composition.md).

### Encapsulating a system with `scoped`

The derived `` `${parentId}/${key}` `` is not real nesting: `constructs` rewrites the `/` to `--`, so a nested system's components land beside the parent's as siblings. `scoped(system)` creates `new Construct(scope, id)` and builds the system into it with each component at its key, so `App--failures--bucket` becomes `App--failures/bucket`. A composite builder uses it to keep what it creates under one node, which `Tags.of()` and Aspects can then target alone: its `build` returns `scoped(compose(...)).build(scope, id, context)`. Unwrapped systems derive ids as before. See [ADR-0020](adr/0020-scoped-system-construct.md).

### Deploy-time dependencies with `dependsOn`

The dependency record orders builds, not deploys. When nothing in a component's template references what it must deploy after, `dependsOn(component, { target, sources })` declares the dependency. See [ADR-0022](adr/0022-deploy-dependencies-at-composition.md).

### Dependency declarations are exhaustive

Every component must appear as a key in the dependencies record, even if it has no dependencies (in which case the value is `[]`). This is enforced by the type system. The alternative — making the dependencies record partial and defaulting missing keys to no dependencies — was rejected because it makes it too easy to forget a component and mask a missing dependency declaration.

## Builder

The builder pattern provides a fluent API for configuring components. It is a separate concern from `Lifecycle` — a component does not need a builder to work, and the builder does not need to know about composition.

### The problem it solves

CDK construct props are TypeScript interfaces with many optional properties. Configuring a Lambda function looks like:

```typescript
new lambda.Function(scope, "Handler", {
  runtime: lambda.Runtime.NODEJS_20_X,
  handler: "index.handler",
  code: lambda.Code.fromAsset("lambda"),
  timeout: Duration.seconds(30),
  memorySize: 256,
  tracing: lambda.Tracing.ACTIVE,
  // ... more properties
});
```

This is a single expression with no intermediate state. We cannot conditionally set properties, apply defaults in layers, or inspect the configuration before building.

The builder pattern converts this to:

```typescript
createFunctionBuilder()
  .runtime(Runtime.NODEJS_20_X)
  .handler("index.handler")
  .code(Code.fromAsset("lambda"))
  .timeout(Duration.seconds(30))
  .memorySize(256)
  .tracing(Tracing.ACTIVE);
```

Each method either sets a property (when called with an argument) or reads the current value (when called with no arguments). The builder returns itself on set, enabling chaining.

### How it works

`Builder<Props, T>(constructor)` creates a new instance of `T` and wraps it in a `Proxy`.

The proxy intercepts property access and routes it based on a set of method names cached at construction time:

- **Props** — any property not in the method set becomes a getter/setter. Called with a value: sets the prop, returns the builder. Called with no arguments: returns the current value.
- **Methods returning `this`** — wrapped to return the proxy instead of the raw instance, preserving the builder chain.
- **Other methods** — delegated directly to the instance. This is how `build()` works: it is a method on the underlying class, and its return value passes through unwrapped.

### IBuilder type

`IBuilder<Props, T>` is a mapped type that generates the builder's type signature from the props interface and the target class:

```typescript
type IBuilder<Props, T> = {
  // Each prop becomes a getter/setter
  [K in keyof Props]-?: ((arg: Props[K]) => IBuilder<Props, T>) & (() => Props[K]);
} & {
  // Methods from T that return T get their return type replaced
  [K in keyof T]: T[K] extends (...args) => T ? (...args) => IBuilder<Props, T> : T[K];
};
```

This means the builder API is fully typed and discoverable via IDE autocompletion — no manual interface authoring required for each component.

### Implementing a component with a builder

A component that uses the builder pattern follows this structure:

```typescript
// 1. Define the props type (often an alias for the CDK props)
type FunctionBuilderProps = FunctionProps;

// 2. Define the build result
interface FunctionBuilderResult {
  function: lambda.Function;
}

// 3. Implement the class with Lifecycle and a props field
class FunctionBuilder implements Lifecycle<FunctionBuilderResult> {
  props: Partial<FunctionBuilderProps> = {};

  build(scope: Construct, id: string): FunctionBuilderResult {
    return {
      function: new lambda.Function(scope, id, this.props as FunctionBuilderProps),
    };
  }
}

// 4. Export a factory function
function createFunctionBuilder(): IFunctionBuilder {
  return Builder<FunctionBuilderProps, FunctionBuilder>(FunctionBuilder);
}
```

The class must have a `props: Partial<Props>` field (this is how the builder proxy reads and writes configuration) and a no-argument constructor (the `Builder` function calls `new constructor()`).

Builder authors: see [ADR-0001](adr/0001-builder-type-emission.md) for type-emission rules.

### Copying a builder

Every builder exposes `.copy()`, returning an independent builder with the same configured state. Mutations to either side do not affect the other. This unlocks two patterns:

```typescript
// Variant authoring: derive specialized builders from a shared base
const baseStack = createStackBuilder().tag("project", "shared");

const us = baseStack.copy().description("US region stack");
const eu = baseStack.copy().description("EU region stack");

// Strategy hand-off snapshot: pass an isolated builder to a strategy
compose(...).withStackStrategy(singleStack(baseStack.copy())).build(app, "MySystem");
```

`.copy()` shallow-clones `props`. Top-level keys are independent; nested object references (CDK constructs, IRoles, IVpcs) are shared by design — these are construct identities, not configuration data.

State stored outside `props` (private fields, internal accumulators) is invisible to the default `.copy()`. A class that holds such state implements a `[COPY_STATE]` hook to copy it onto the cloned instance. Decorators that wrap `Builder()` and hold their own state on an outer proxy must override `.copy()` in that proxy rather than rely on the hook. See [ADR-0005](adr/0005-builder-copy.md) for the full design rationale.

## Defaults

Builders apply secure, AWS-recommended defaults to every resource they create. Each builder package exports a `defaults.ts` module containing a constant of type `Partial<Props>` — the set of properties that are applied unless the user explicitly overrides them.

### How it works

Defaults are merged in the builder's `build()` method using a single spread: `{ ...DEFAULTS, ...this.props }`. Because the `Builder` proxy writes user-provided values to `this.props`, any value the user sets takes precedence over the default. There is no opt-out flag — every default is individually overridable through the existing fluent API, making deviations intentional and visible.

```typescript
// defaults.ts — each property documents the AWS recommendation it implements
export const FUNCTION_DEFAULTS: Partial<FunctionProps> = {
  /** @see https://docs.aws.amazon.com/.../opex-distributed-tracing.html */
  tracing: Tracing.ACTIVE,
  /** @see https://docs.aws.amazon.com/.../opex-logging.html */
  loggingFormat: LoggingFormat.JSON,
};

// function-builder.ts — one-line merge in build()
build(scope, id) {
  const mergedProps = { ...FUNCTION_DEFAULTS, ...this.props };
  return { function: new LambdaFunction(scope, id, mergedProps) };
}
```

For nested properties like `deployOptions`, the builder performs a targeted deep merge to avoid clobbering user-provided values within the nested object.

### Design rationale

- **Defaults live in each builder package**, not in core. The core `Builder` proxy and `Lifecycle` interface are generic — defaults are domain-specific (Lambda defaults differ from API Gateway defaults).
- **Every default property has a JSDoc annotation** linking to the specific AWS recommendation it implements, preferring the [AWS Well-Architected Framework](https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html) and its lenses (e.g. Serverless Applications Lens, Security Pillar) as the primary source. This keeps each default traceable and auditable.
- **Defaults are exported** so consumers can inspect them, reference them in documentation, or use them in tests.
- **Each optional prop states its default in a `@default` tag**, as `aws-cdk-lib`'s do: a value (`@default true`) or `@default - <behaviour>`, describing what the builder, CDK or the service does when the prop is left out. On a result type it says when the member is absent. The `composurecdk/props-default-doc` and `composurecdk/props-no-undefined-default` rules, ported from awslint, enforce it.
- **Build-time resources** (such as the `LogGroup` auto-created for API Gateway access logging) are only created when the user has not provided their own. This avoids creating unused resources when the user has a custom setup.
- **A default yields to a mutually-exclusive sibling.** Same-key override falls out of the spread, but when a default is mutually exclusive with a _different_ prop the user sets (e.g. a VPC's `maxAzs` default vs. user-set `availabilityZones`), `build()` drops the conflicting default so user intent still wins; setting both keys explicitly throws. See [ADR-0009](adr/0009-defaults-yield-to-mutually-exclusive-siblings.md).

## Ref

Lifecycle, Builder, and compose each solve a distinct problem. But there is a gap between them: **builders are configured before their dependencies are built.** When we set up a REST API builder and need to pass it a Lambda integration, the Lambda function does not exist yet — it will only be created when `compose` builds the system in dependency order. We need a way to say "the value that will come from _this_ component" at configuration time.

`Ref` is that mechanism. It is a lazy reference to a value that another component will produce at build time.

### The problem

Consider an API that needs a Lambda integration. Without `Ref`, we would have to wire things up imperatively after building:

```typescript
// Without Ref — imperative post-build wiring
const handler = createFunctionBuilder()
  .runtime(Runtime.NODEJS_20_X)
  .handler("index.handler")
  .code(Code.fromAsset("lambda"));

const handlerResult = handler.build(scope, "Handler");

const api = createRestApiBuilder()
  .restApiName("MyApi")
  .addMethod("GET", new LambdaIntegration(handlerResult.function))
  .build(scope, "Api");
```

This defeats the purpose of `compose`. The dependency order is managed manually. The configuration is split across two phases — builder setup and post-build wiring — and the relationship between the API and the handler is implicit in procedural sequencing rather than declared as data.

### The solution

`Ref` lets us capture a reference at configuration time that resolves at build time:

```typescript
// With Ref — declarative cross-component wiring
compose(
  {
    handler: createFunctionBuilder()
      .runtime(Runtime.NODEJS_20_X)
      .handler("index.handler")
      .code(Code.fromAsset("lambda")),

    api: createRestApiBuilder()
      .restApiName("MyApi")
      .addMethod(
        "GET",
        ref("handler", (r: FunctionBuilderResult) => new LambdaIntegration(r.function)),
      ),
  },
  { handler: [], api: ["handler"] },
);
```

All configuration lives in one place. The dependency is declared in the `compose` call. The `ref` tells the API builder "when building, resolve the handler's output and transform it into an integration."

### How it works

A `Ref<T>` wraps a resolver function that takes the build context (a record of component outputs keyed by name) and returns a value of type `T`. It is created with the `ref` factory and can be narrowed or transformed:

```typescript
// Reference a component's full build output
ref<FunctionBuilderResult>("handler");

// Narrow to a specific property
ref<FunctionBuilderResult>("handler").get("function");

// Transform the referenced value
ref<FunctionBuilderResult>("handler")
  .get("function")
  .map((fn) => new LambdaIntegration(fn));

// Shorthand: ref with inline transform
ref("handler", (r: FunctionBuilderResult) => new LambdaIntegration(r.function));
```

- **`ref<T>(component)`** — creates a `Ref` to the named component's build output.
- **`.get(key)`** — narrows to a property of the resolved value. Type-safe: the key must exist on `T`.
- **`.map(fn)`** — transforms the resolved value into a new type. This is the primary way to adapt a dependency's output into the shape a consumer needs.

Resolution happens during the build phase. When `compose` builds a component, it passes the accumulated outputs of already-built dependencies as context. The component's `build` method (or the builder internals) calls `resolve()` on any `Ref` values, which evaluates the resolver chain against that context. If a referenced component is not in the context, a descriptive error is thrown indicating the missing dependency.

### Resolvable

Builders do not accept `Ref<T>` directly — they accept `Resolvable<T>`, which is the union `T | Ref<T>`. This means concrete values and refs are interchangeable at the call site:

```typescript
// Concrete value — works
api.addMethod("GET", new LambdaIntegration(myFunction));

// Ref — also works, same call site
api.addMethod(
  "GET",
  ref("handler", (r) => new LambdaIntegration(r.function)),
);
```

Internally, the builder stores the `Resolvable<T>` as-is. At build time, it calls `resolve(value, context)`, which either returns the concrete value unchanged or evaluates the `Ref`.

A `.map()` transform receives only the build context — not the scope the component builds into — so `Stack.of(scope)` is not available inside one. Where a transform needs the account, region or partition, use the scope-free pseudo-parameter tokens (`Aws.ACCOUNT_ID`, `Aws.REGION`, `Aws.PARTITION`), which resolve at synth wherever they end up.

`resolve` distinguishes a `Ref` from a concrete value via the `isRef` guard. `isRef` recognises a `Ref` by a `Symbol.for("composurecdk.ref")` brand rather than `instanceof` — because packages are published dual ESM/CJS ([ADR-0007](adr/0007-dual-esm-cjs-publishing.md)), the ESM and CommonJS copies of `@composurecdk/core` can both load in one process, and `instanceof` is realm-bound. The `Symbol.for(...)` brand is shared across realms, so a `Ref` minted by either copy is still recognised.

### Combining refs — one consumer, many dependencies

A `ref` reaches exactly one component. Most wiring needs only that: a consumer adapts one dependency's output into the shape it needs. But some constructs are assembled from **more than one** sibling at once. A direct API Gateway → AWS-service `AwsIntegration`, for example, needs both the target's identifier (a table's `tableName`, for the VTL request template) **and** a credentials role — two separate siblings, and a single `ref` cannot carry both.

`combine` closes that gap. It takes a record of `Resolvable` values, resolves each against the build context, and returns a **single `Ref`** to the merged record — optionally transformed:

```typescript
compose(
  {
    table: createTableBuilder(),
    apiRole: createServiceRoleBuilder("apigateway.amazonaws.com").grant(
      tableGrants.read(ref("table", (r) => r.table)),
    ),
    api: createRestApiBuilder().addResource("gadgets", (g) =>
      g.addMethod(
        "GET",
        combine(
          { table: ref<TableV2BuilderResult>("table"), role: ref<RoleBuilderResult>("apiRole") },
          ({ table, role }) =>
            new AwsIntegration({
              service: "dynamodb",
              action: "Scan",
              options: {
                credentialsRole: role.role,
                requestTemplates: { "application/json": scanTemplate(table.table.tableName) },
              },
            }),
        ),
      ),
    ),
  },
  { table: [], apiRole: ["table"], api: ["table", "apiRole"] },
);
```

Because `combine` returns a `Ref`, it drops into any place a `Resolvable<T>` is already accepted — here `addMethod` — with **no change to the consuming builder**. The merged record's keys and types are inferred from the input, so `({ table, role })` is fully typed. Entries may mix concrete values and refs, and the result composes with `.get()`/`.map()` like any other `Ref`.

`combine` is for **assembling one construct from several siblings** — nothing more. It is deliberately not an ownership mechanism: the credentials role above is an ordinary sibling the system declares and grants against with [consumer-side grants](adr/0013-consumer-side-grants.md), visible in the `compose` graph, exactly as CDK would have you write it. Reach for it only when a single `ref` genuinely cannot express the dependency:

- **One sibling, reshaped?** Use `ref(component, transform)` or `.get()`/`.map()`. `combine` of a single entry adds a needless wrapper.
- **Wiring a permission?** Use a consumer-side grant on the grantee, not a `combine` that hand-rolls a role into a construct.

See [ADR-0015](adr/0015-combine-multi-ref-combinator.md) for the full rationale, including the fake-`Lifecycle` merge anti-pattern it replaces.

### Implementing Ref support in a builder

A builder that accepts cross-component references follows this pattern:

1. Accept `Resolvable<T>` instead of `T` in any method that might receive a dependency's output.
2. Store the `Resolvable<T>` during configuration.
3. Call `resolve(value, context)` during `build` to obtain the concrete value.

```typescript
import { resolve, type Resolvable } from "@composurecdk/core";

class MyBuilder implements Lifecycle<MyResult> {
  private integration?: Resolvable<Integration>;

  addIntegration(integration: Resolvable<Integration>): this {
    this.integration = integration;
    return this;
  }

  build(scope: Construct, id: string, context: Record<string, object>): MyResult {
    const concreteIntegration = this.integration ? resolve(this.integration, context) : undefined;
    // ... use concreteIntegration to create CDK constructs
  }
}
```

The builder does not need to know whether it received a concrete value or a `Ref` — `resolve` handles both uniformly.

#### Builders that delegate to a sub-builder

A builder can also be a _conduit_ for someone else's refs: it holds no `Resolvable` of its own, but builds a sub-builder that does — typically one exposed to the caller through a `configure` callback. Such a builder must still accept `context` and **pass it on**:

```typescript
// The sub-builder resolves its own Resolvables against whatever context it is
// given. Omit the third argument and it resolves against `{}`, so any ref the
// caller supplied through `configure` throws "component not found in context".
const logGroup = subBuilder.build(scope, `${id}Logs`, context).logGroup;
```

Thread `context` through any helper function in between — that is where the call usually lives, and where it is easiest to forget. The `composurecdk/lifecycle-build-must-forward-context` lint rule enforces this at the call site; its sibling `lifecycle-build-context-required` only checks the declaration, and cannot see a resolvable that lives one delegation away.

A builder that neither holds a `Resolvable` nor builds a sub-builder needs none of this — `build(scope, id)` stays correct and is the right signature for it.

## Policies

Some concerns are not builder-local: they apply to whatever matching constructs happen to exist under a scope, not to any one component. Examples: attaching CloudWatch alarm actions to every `Alarm` in a stack, overriding `removalPolicy` on every stateful resource for a throwaway environment, or enforcing a tagging convention across services.

A **Policy** is a free function `(scope: IConstruct, config?) => void` that applies a cross-cutting rule to every matching construct in the subtree under `scope`. It returns nothing and is installed once at setup — distinct from a builder (which produces one component) and a `Ref` (which wires two).

### How it works

Policies are backed by CDK `Aspects` or `PropertyInjectors`, never manual `node.findAll()` walks (which miss late-added constructs) or `afterBuild` hooks (which would couple them to `compose`):

- **`Aspects`** for post-construction mutation — e.g. `alarmActionsPolicy` calls `addAlarmAction` on already-built alarms. Aspects fire during synth, after the tree is final, so the policy sees constructs added after it was installed and call ordering does not matter.
- **`PropertyInjectors`** for props that cannot be changed after construction — e.g. `removalPolicy`, rewritten as the construct is instantiated.
- **Construct validation** only for a policy that must reach constructs CDK creates after Aspects run, while it resolves references in `prepareApp`, such as the roles behind `crossRegionReferences`. Validation runs after that, so a walk of the tree there sees every construct the template will hold — e.g. `permissionsBoundaryPolicy`. It costs two things an Aspect does not: synthesising with validation skipped skips the policy, and a nested `Stage` has synthesised by then, as has a `NestedStack`'s template hash, so the policy can only report on them.

Matching constructs are detected with version-portable jsii guards (`CfnResource.isCfnResource(x) && x.cfnResourceType === Cfn*.CFN_RESOURCE_TYPE_NAME`), not `instanceof` — which fails across the bundled ESM/CJS copies of CDK. A Policy takes no `compose` dependency, so it works in any CDK app; a composed system can still install one from an `afterBuild` hook.

A Policy can take a `Resolvable` where its configuration names something a composed system builds, such as an alarm topic. `compose()` records each system's results on the scopes it builds into, and the policy's Aspect resolves the `ref` with `resolveFrom(node, value)` from each construct it visits, so the policy is still installed before the system builds ([ADR-0026](adr/0026-policies-resolve-refs-from-the-tree.md)).

```typescript
// Install once on any scope — an App, a Stack, or the scope passed to build().
alarmActionsPolicy(app, {
  defaults: { alarmActions: [new SnsAction(standardTopic)] },
  rules: [
    { match: "Errors", alarmActions: [new SnsAction(pagerTopic)] },
    // A topic the system builds, named before it exists.
    {
      match: "Latency",
      alarmActions: ref("alerts", (r: TopicBuilderResult) => [new SnsAction(r.topic)]),
    },
  ],
});
```

### Design rationale

- **Single-domain policies live in their package** under `src/policies/`, co-located with the detection logic and types they rely on (e.g. `alarmActionsPolicy` in `@composurecdk/cloudwatch`). Pan-domain policies that span services stay in `packages/examples/` until ≥ 2 of them justify a dedicated `@composurecdk/policies` package — unless the policy is keyed by CloudFormation resource-type _string_ and so imports no service package at all, in which case it lives in `@composurecdk/cloudformation` (e.g. `templateTextPolicy`). See [ADR-0017](adr/0017-template-text-policy.md).
- **Named with a `<noun>Policy` suffix** to signal a scope-wide side effect applied at setup, distinct from builders and factories.
- **Found from the [policy index](../packages/core/docs/policies.md), not the guides.** `npx nx catalogue` generates it from each package's exported `*Policy` functions, the first sentence of their TSDoc and their README sections, so adding a policy changes no guide or rule. It ships in `@composurecdk/core`, released with every other package, so a consumer's installed copy matches their version.

See [ADR-0002](adr/0002-policies.md) and [ADR-0026](adr/0026-policies-resolve-refs-from-the-tree.md).

## Public API

Each package is published to npm on its own. Its public API is what it intentionally offers its consumers: app authors, who define infrastructure with ComposureCDK, and builder authors, who write their own builders on it. A package's exports are its public API made concrete.

Something belongs in the public API when consumers need it or will benefit from it. Something only ComposureCDK's own packages need does not, however many share it: copy it into each package that needs it, with a comment naming its source. Test code is the exception; see [Test helpers](#test-helpers).

Adding to the public API is not a light decision. Once published, it must be documented, tested and supported, and removing it or changing it incompatibly is a major version bump.

A package's public API commonly includes: builders, with their props and result types; the types their emitted declarations name ([ADR-0001](adr/0001-builder-type-emission.md)); `*_DEFAULTS`; the [`constraints`](constraints.md) namespace; warning ids a consumer may acknowledge ([ADR-0011](adr/0011-cross-component-relationship-guards.md)); predicates such as `isRef`, and protocol symbols such as `COPY_STATE` ([ADR-0005](adr/0005-builder-copy.md)), but never the `Symbol.for` brand behind them; and mechanism for builder authors, such as `@composurecdk/cloudwatch`'s `createAlarms`.

### Errors

An exported error class is public API. The ESM and CommonJS copies of a package can both load in one process, so `instanceof` can miss an error thrown by the other copy, and consumers catch errors by `name` instead ([ADR-0007](adr/0007-dual-esm-cjs-publishing.md)). Each exported error sets `name` to its class name, and its TSDoc says to catch it by `name`.

### Dependencies

A dependency on another package is part of the public API too, because every consumer installs it. It needs a reason of its own, such as composing that package's builders or naming its types; removing duplication is not enough.

### Test helpers

Test helpers are shared through two packages: [`@composurecdk/core/testing`](../packages/core/docs/testing.md), which is public API, and `@composurecdk/cdk-testing`, which is private to this repository. [`cdk-testing`'s README](../packages/cdk-testing/README.md#why-this-package-exists) says which helper goes where.

## How the pieces fit together

```
createFunctionBuilder()          ← Builder wraps a FunctionBuilder in a Proxy
  .runtime(Runtime.NODEJS_20_X)  ← Proxy sets props.runtime, returns builder
  .handler("index.handler")      ← Proxy sets props.handler, returns builder
  .build(scope, id, context)     ← Proxy delegates to FunctionBuilder.build()
                                    which reads this.props and creates the CDK construct
```

At the system level, with `Ref` wiring the components together:

```
compose(
  {
    handler: createFunctionBuilder().runtime(...).handler(...).code(...),
    api: createRestApiBuilder()
           .restApiName("MyApi")
           .addMethod("GET", ref("handler", r => new LambdaIntegration(r.function))),
  },                                  ↑
  { handler: [], api: ["handler"] },  ref captures a lazy reference during configuration
)
```

This produces a `Lifecycle` that, when built:

1. Topologically sorts: `handler`, then `api`.
2. Builds `handler` with an empty context → returns `{ function: lambda.Function }`.
3. Builds `api` with context `{ handler: { function: lambda.Function } }`.
   - During build, the `Ref` passed to `addMethod` is resolved: the resolver reads `context["handler"]`, applies the transform, and produces a concrete `LambdaIntegration`.
4. Returns the combined result: `{ handler: { ... }, api: { ... } }`.

The composed system is itself a `Lifecycle`, so it can be nested into a larger system with the same mechanism.

The four concepts — Lifecycle, compose, Builder, and Ref — form a closed loop:

- **Lifecycle** defines the build contract.
- **compose** manages dependency order and passes context.
- **Builder** provides fluent configuration.
- **Ref** bridges configuration time and build time, keeping all wiring declarative.
