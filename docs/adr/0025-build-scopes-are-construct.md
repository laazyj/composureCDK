# ADR 0025: A scope that is built into is the `Construct` class

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

`Lifecycle.build` has taken `scope: IConstruct` since the first commit, with no recorded reason. Every builder, `AfterBuildHook`, `StackStrategy.place` and `StackSource` followed it. CDK's constructors take `scope: Construct`. The two are interchangeable to TypeScript, because `Construct` adds no public members to `IConstruct`, so the difference never showed.

typescript-eslint 8.73.0 added [`no-unsafe-class-instance-assignment`](https://typescript-eslint.io/rules/no-unsafe-class-instance-assignment/) to `strict` and `strictTypeChecked`. It reports a value typed by an interface where a class instance is expected, so it reports every `new Bucket(scope, id)` whose `scope` is an `IConstruct`. In this repo that was 113 reports, all from `constructs` or `aws-cdk-lib` classes, and 106 of them traced back to our own `scope: IConstruct` declarations. The rule has no option to exempt a class, and typescript-eslint declined to add one ([typescript-eslint#13352](https://github.com/typescript-eslint/typescript-eslint/issues/13352)). [#957](https://github.com/laazyj/composureCDK/issues/957) turned it off.

Turning it off here does not turn it off for consumers. Which consumers are reported depends on the direction a scope travels:

- **A scope a consumer passes to us**, such as `compose(…).build(stack, id)`, a policy, `createAlarms(scope, …)` or `addDependencies(target, …)`, is never reported. `IConstruct` is the wider type.
- **A scope we hand to a consumer** is reported whenever they build in it. There are three such places: the `scope` a `Lifecycle.build` implementation receives, the `scope` and `componentScopes` of an `AfterBuildHook`, and the `scope` passed to `StackStrategy.place`. A builder author who calls a CDK constructor with that scope is reported once per construct. Our own README and agent rules taught them to declare it as `IConstruct`.

composurecdk-stream-dlq shows both cases. Its `src/` is not reported, because it only passes its scope back into composureCDK. Its two reports are in an Aspect that builds under a node CDK handed it.

What CDK documents is narrow. Its design guidelines require `scope` to be the construct class in two places: construct constructors (_[awslint:construct-ctor]_, "The signature (both argument names and types) of all construct initializers (constructors) must be as follows") and `from*` methods (_[awslint:from-signature]_, "First argument must be **scope** of type **Construct**"). awslint enforces exactly `constructs.Construct` for both, in AWS's own libraries ([DESIGN_GUIDELINES.md](https://github.com/aws/aws-cdk/blob/main/docs/DESIGN_GUIDELINES.md), [awslint `construct.ts`](https://github.com/aws/aws-cdk/blob/main/packages/awslint/lib/rules/construct.ts)). The guidelines give no reason, still name the v1 type `cdk.Construct`, and say nothing about any other function. The rest is convention visible in CDK's source. aws-cdk-lib 2.278.0 declares `scope: Construct` about 1,400 times and `scope: IConstruct` 58 times, and most of the 58 only read from the scope (`Tags.of`, `Annotations.of`, ARN helpers). The convention is not universal: `constructs`' own `Node` constructor takes `IConstruct`, and the CDK Developer Guide has a stack example typed `scope: App`.

CDK's tree APIs return `IConstruct`: the node an `IAspect` visits or an `IMixin` is applied to, `node.scope`, `node.children`, `findChild()` and `findAll()`. `Construct.isConstruct()` is typed `x is Construct`, but it cannot narrow an `IConstruct`, because TypeScript keeps the declared type when the two are mutually assignable. Only `instanceof Construct` narrows. `constructs` advises against it, because it fails across two copies of the library, and `no-realm-bound-instanceof` reports it.

## Decision

**A scope that something is built into is typed as the `Construct` class. A construct that is only read, tagged, annotated or given an Aspect stays `IConstruct`.**

- **`Construct`:** `Lifecycle.build`'s `scope`, an `AfterBuildHook`'s `scope` and `componentScopes`, `StackStrategy.place`'s `scope` and the scopes it returns, `StackSource`, every builder's `build`, and every helper that creates a construct in its scope.
- **`IConstruct`:** policies (`(scope: IConstruct, config?) => void`, [ADR-0002](0002-policies.md) unchanged), `addDependencies` and `dependsOn` targets, and helpers that only read a construct, such as ARN, name and annotation helpers.
- **`asConstruct(node)` in `@composurecdk/core` crosses from one to the other.** It checks the `Symbol.for("constructs.Construct")` brand that `Construct.isConstruct()` checks, so it holds across copies of `constructs`, returns the value typed as the class, and throws a `TypeError` for anything else. Use it where a CDK API hands you an `IConstruct` and you build under it. It needs only `constructs`, which `core` already depends on.

## Consequences

- **Nothing stops compiling and nothing changes at run time.** Old `build(scope: IConstruct, …)` implementations still satisfy `Lifecycle`, and an `IConstruct` passed where `Construct` is expected still compiles. With the change in `core` alone, every package in this repo built and typechecked without another edit.
- **The lint report moves.** It no longer lands on builder authors who create constructs. It lands on code that still declares `IConstruct` and passes it to a `build` (fixed by changing the declaration), and on code that builds under a node a CDK API returned (fixed with `asConstruct`). A consumer who keeps a stack in a variable typed `IConstruct`, or returns `node.scope` from a custom strategy, gets a new report there. Consumers not on typescript-eslint's strict configs see no difference.
- **The rule can run in this repo** once its builders follow this decision.
- **New helpers have a rule to follow:** a helper takes `Construct` if it creates a construct in its scope, and `IConstruct` if it only reads it.
- **`asConstruct` is public API**, and a third-party builder or Aspect is expected to use it rather than a cast.

## Alternatives considered

- **Keep `IConstruct` and turn the rule off**, the outcome of #957. It works for this repo, but leaves every consumer who writes a builder reported, with no fix short of changing the types we hand them.
- **An `allow` option for `Construct` in the rule.** Declined upstream (typescript-eslint#13352): the rule's options should not allow code it can prove unsafe.
- **Keep `IConstruct` on `Lifecycle` and let implementations declare `Construct`.** TypeScript allows an implementation to narrow a method parameter. But the interface would still promise callers that any `IConstruct` will do while implementations assume the class, and a consumer who implements the interface as declared is still reported.
- **Accept `IConstruct` at `compose(…).build` and narrow once inside**, so callers holding an `IConstruct` are never reported. It would make a system's `build` differ from every builder's and from CDK's constructors, for a case `asConstruct` already covers.
- **`instanceof Construct`, a cast, or a disable comment at each seam.** `instanceof` fails across copies of `constructs` and breaks `no-realm-bound-instanceof`. A cast or a disable comment checks nothing.
