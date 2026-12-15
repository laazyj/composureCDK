# composurecdk/construct-ctor

Flags a `Lifecycle.build` or a construct's constructor that declares its scope as anything but the `Construct` class, or a construct's constructor that declares its id as anything but `string`.

- **Preset:** `internal` (`error`)
- **Decision:** [ADR-0025](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0025-build-scopes-are-construct.md)
- **Origin:** awslint's [`construct-ctor`](https://github.com/aws/aws-cdk/blob/main/packages/awslint/lib/rules/construct.ts), which the [CDK design guidelines](https://github.com/aws/aws-cdk/blob/main/docs/DESIGN_GUIDELINES.md) apply to every construct in AWS's own libraries.

## Why

CDK requires a construct's constructor to take `scope: Construct, id: string`, and awslint enforces it in aws-cdk-lib. composureCDK applies the same signature to `Lifecycle.build`: building a component is how its constructs get created, and `build` receives the scope they are created in.

The type matters because `IConstruct` and `Construct` are not interchangeable for typescript-eslint. A `build(scope: IConstruct, …)` compiles, but [`@typescript-eslint/no-unsafe-class-instance-assignment`](https://typescript-eslint.io/rules/no-unsafe-class-instance-assignment/), in its `strict` configs, then reports every construct created in that scope and every sub-builder built in it. It reports those uses, not the declaration that causes them. This rule reports the declaration, whether or not the scope has been used yet.

A narrower type, such as `Stack`, is flagged too. `Lifecycle.build` can be called with any `Construct`, so a `build` that assumes a `Stack` breaks when composed under a nested construct.

## ❌ Incorrect

```ts
import { Construct, type IConstruct } from "constructs";

class CaptureBuilder implements Lifecycle<CaptureResult> {
  build(scope: IConstruct, id: string, context?: BuildContext): CaptureResult {
    // …
  }
}

class Capture extends Construct {
  constructor(scope: IConstruct, id: string, props: CaptureProps) {
    super(scope, id);
  }
}
```

## ✅ Correct

```ts
import { Construct } from "constructs";

class CaptureBuilder implements Lifecycle<CaptureResult> {
  build(scope: Construct, id: string, context?: BuildContext): CaptureResult {
    // …
  }
}

class Capture extends Construct {
  constructor(scope: Construct, id: string, props: CaptureProps) {
    super(scope, id);
  }
}
```

Where a CDK API hands you an `IConstruct` to build under, such as the node an Aspect visits, pass it through `asConstruct()` from `@composurecdk/core` before you build there.

## How it differs from awslint

- **Names are not checked.** awslint also requires the parameters to be named `scope`, `id` and `props`, because jsii exposes parameter names to callers in Python, Java and .NET. A TypeScript parameter name reaches no caller, and unused parameters are conventionally `_scope`.
- **It covers `Lifecycle.build`,** which awslint has no notion of.
- **It reads syntax, not types.** awslint works from compiled type information. This rule works from annotations alone, so it needs no type-aware lint setup.

## How it works

- **A `build`** is checked when it has at least two parameters, not rest parameters, and the second is a `string` or unannotated. That leaves out a `build()` with no parameters, such as an IAM statement builder's, and one taking a builder or options. Class and object methods, interface members, abstract methods, and `build: (…) => …` properties and function types are all covered. Within that shape, an annotated scope that is not `Construct` is reported.
- **A constructor** is checked when its class is non-abstract and directly extends `Construct`. awslint skips abstract classes too. An annotated scope that is not `Construct`, or id that is not `string`, is reported.
- **`Construct`** means the class the `constructs` package exports, without type arguments. The rule follows the name to its import, so `import { Construct as Scope }` and `import * as constructs` with `constructs.Construct` are both recognised. A `Construct` that a local type or type parameter shadows is some other type, and is reported.

An unannotated parameter is not checked. In an object literal or arrow function, it takes its type from the `Lifecycle` it is assigned to. In a class method, the compiler's `noImplicitAny` reports it.

## Known gaps

- **An unrelated method named `build`** with the same shape is reported: `build(base: URL, path: string)` looks like a scope and an id. This is why it sits in `internal`, not `recommended`, which promises to be true in any project.
- **Subclasses of other constructs,** such as `extends Stack` or `extends Resource`, are not recognised. Without type information, a class cannot be identified as a construct unless it extends `Construct` itself. A stack typed `constructor(scope: App, …)` is not reported.
- **A `Construct` re-exported through another module,** such as `import { Construct } from "./types"`, is not followed there and is reported. Import it from `constructs`.
