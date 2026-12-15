# `createNodejsFunctionBuilder`: `NodejsFunction` in the compose graph (revised plan, December 2026)

This replaces the plan written in May 2026. The use case is unchanged. Several of the plan's specifics have gone stale or turned out to be wrong, and they are listed under [What changed](#what-changed-since-the-original-plan).

## Why support `NodejsFunction` at all?

### It is the same resource

`NodejsFunction extends Function` and synthesises an identical `AWS::Lambda::Function`. The class itself gives you no difference in runtime behaviour, performance or price. What it adds is a **build step inside synth**: for each function, esbuild transpiles and bundles the entry file, tree-shakes its dependencies, and produces a zip asset whose hash is taken from the bundled output.

So the question is whether composureCDK should own that build step, or leave it to consumers' own tooling feeding `Code.fromAsset`.

### The benefits, from most to least significant

1. **Handlers become real code.** With `Code.fromInline` you get no types, no lint, no unit tests and no npm dependencies. Only the SDK that the runtime ships can be imported, and typos only show up at runtime. This repo has the same gap: every Lambda handler in `packages/examples/src` is an inline string, and the downstream case that raised this issue (`claude-rig-aws`) uses inline Python. `Code.fromAsset` fixes that, but it needs a separate build that has to run before `cdk synth`, and nothing in the graph enforces that order.
2. **Build integrity.** The bundle is built from the source at synth time, so the deployed code cannot drift from the code in the commit. A stale `dist/` that someone forgot to rebuild cannot ship.
3. **Performance and cost, which come from bundling rather than from the class.** A tree-shaken bundle is smaller, so the INIT phase is shorter. That has become a cost issue: since **1 August 2025**, Lambda bills the INIT phase for ZIP-packaged functions on managed runtimes. Before that it was free. AWS's own guidance says bundling and minifying can cut cold starts by up to 70%. Any bundler feeding `Code.fromAsset` gets the same result. `NodejsFunction` makes it the default rather than something each consumer has to set up.

### Caveats

- **esbuild strips TypeScript types; it does not check them.** Consumers still need `tsc --noEmit` (or similar) over their handlers.
- **Lambda still does not run `.ts` natively.** AWS's TypeScript guidance still requires a transpile step, and none of Node's type-stripping features are enabled on Lambda. A build step is unavoidable either way.
- **Bundling runs on every synth, including consumers' unit tests.** It needs esbuild installed locally. Without it, CDK quietly falls back to Docker bundling, which is slow and fails outright on CI runners that have no Docker.

### Is it still supported, or just being kept alive?

It is actively maintained. `aws-lambda-nodejs` is a stable module inside `aws-cdk-lib`, not an alpha package. AWS's Lambda documentation names `NodejsFunction` as the CDK way to deploy TypeScript.

The installed `aws-cdk-lib@2.278.0` shows recent work on it:

- `NODEJS_LATEST` tracks `nodejs24.x`, and `NODEJS_26_X` is present.
- It has a `code` prop for pre-built code.
- It has `bundleAwsSDK`.
- It has the `sdkV3ExcludeSmithyPackages` flag.

Two command-injection CVEs in its bundling pipeline were fixed in 2026:

- CVE-2026-11417 (local bundling), fixed in 2.245.0, or 2.246.0 on Windows.
- A second one in Docker bundling, reportedly fixed in 2.260.0.

### Verdict

Mostly ergonomics and build integrity. The performance and cost benefit is real and has grown since INIT billing started, but it comes from bundling, not from `NodejsFunction`. It is still worth shipping, because it puts the well-architected way of building handlers inside the compose graph by default.

## What changed since the original plan

| Original plan                                                            | Now                                                                                                                                                                                                                                  | Change                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default runtime `NODEJS_20_X`                                            | `nodejs20.x` reached Lambda deprecation on 30 April 2026. A pinned library default had gone out of date within a year.                                                                                                               | Require `.runtime()`, as `createFunctionBuilder` effectively does. Do not fall back to CDK's default either: without the `useLatestRuntimeVersion` flag, that default is `NODEJS_16_X`. The runtime choice also changes how handlers behave (Node 24 dropped callback-style handlers), so the author should make it. |
| `.awsSdkConnectionReuse()` as a "Node perf knob"                         | CDK documents it as obsolete for Node ≥ 18.                                                                                                                                                                                          | Drop it from the documented surface. The prop is still reachable through the generated setters.                                                                                                                                                                                                                      |
| Exclude `@aws-sdk/*` by default                                          | Lambda best practice is to package your own dependencies so runtime SDK updates cannot break the function. Benchmarks, including one in an aws-cdk issue, show a _faster_ cold start with the SDK bundled.                           | Default `bundling.bundleAwsSDK: true`. Recommended, but it is a decision for the maintainer (see below).                                                                                                                                                                                                             |
| Inline source maps on by default                                         | They inflate the bundle, and INIT time is now billed. They also do nothing unless `NODE_OPTIONS=--enable-source-maps` is set, and CDK does not set it.                                                                               | Off by default, matching CDK. Document a recipe that sets both.                                                                                                                                                                                                                                                      |
| "CDK resolves `entry` relative to where `NodejsFunction` is constructed" | Wrong. An explicit `entry` is `path.resolve`d against the process CWD. Only the _implicit_ default comes from the call site, and inside a builder that call site is composureCDK's own module in `node_modules`.                     | `entry` is **required**; `build()` throws if it is missing. Document CWD-relative resolution and the `fileURLToPath(new URL("./h.ts", import.meta.url))` idiom.                                                                                                                                                      |
| Table of hand-written setters (`.entry()`, `.bundling()`, …)             | `IBuilder`'s mapped type already generates a setter for every prop.                                                                                                                                                                  | Nothing to hand-write. The real work is the props type.                                                                                                                                                                                                                                                              |
| Python, Go and Docker variants "follow the same pattern"                 | `PythonFunction` and `GoFunction` live in **alpha** packages, not in `aws-cdk-lib`. Adding them would put alpha peer dependencies on `@composurecdk/lambda`.                                                                         | Out of scope for this package. `DockerImageFunction` is in `aws-lambda` and would fit the shared core.                                                                                                                                                                                                               |
| Two builders rather than a toggle, argued from first principles          | [ADR-0014](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0014-role-parameterized-queue-builder.md) now exists. Its "When it does not" section says roles that emit different constructs are better as separate builders. | Cite ADR-0014 instead of re-arguing it. No new ADR: the change is confined to one package (AGENTS.md).                                                                                                                                                                                                               |
| #67 (EventBridge targets) referenced as future                           | Closed.                                                                                                                                                                                                                              | The `IFunction` compatibility point still holds.                                                                                                                                                                                                                                                                     |
| (not covered)                                                            | `cdk-flags.json` already lists `aws-lambda-nodejs` for `lambda`, but its two flags were judged `no-effect` against stacks that contain no `NodejsFunction`.                                                                          | Run `npx nx cdk-flags:audit` once an example uses the builder.                                                                                                                                                                                                                                                       |

## Proposed solution

```ts
import { fileURLToPath } from "node:url";
import { createNodejsFunctionBuilder } from "@composurecdk/lambda";

idleStopper: createNodejsFunctionBuilder()
  .entry(fileURLToPath(new URL("./handlers/idle-stopper.ts", import.meta.url)))
  .runtime(Runtime.NODEJS_24_X)
  .timeout(Duration.minutes(1))
  .environment({ IDLE_CPU_PERCENT: "5" })
  .grant(/* … */);
```

### Props and result

- `NodejsFunctionBuilderProps` extends `Omit<NodejsFunctionProps, "role" | "environmentEncryption" | "environment" | "code">`. It carries the same `Resolvable` widenings as `FunctionBuilderProps`, plus `recommendedAlarms`.
  - Share the widened members through one interface over `FunctionOptions`, the common CDK parent of both props types. Read each inner type inline from CDK's prop ([ADR-0018](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0018-re-declared-props-track-cdk-prop-types.md)), and check that `redeclared-prop-must-track-cdk-type` accepts the `FunctionOptions` index.
  - **Omit `code`.** Setting it makes CDK ignore `entry` and `bundling`, and the result is just a `Function`. Pre-built code is `createFunctionBuilder`'s job, so each builder keeps a single way to supply code.
- `NodejsFunctionBuilderResult` is an interface with `function: NodejsFunction`. The other members (`role`, `logGroup`, `alarms`, `eventSources`, `deploymentTrigger`) are shared with `FunctionBuilderResult`. It must be a named interface so the builder's emitted type stays nameable ([ADR-0001](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0001-builder-type-emission.md)).
- `entry` and `runtime` are checked in `build()`, with messages that say why: CWD resolution, and no stale default. `IBuilder` cannot make them required in the type.

### Implementation

- Extract `FunctionBuilder`'s `build()` into an **internal, unexported** core. Only two things vary:
  - the hook that constructs the function (`new LambdaFunction` or `new NodejsFunction`);
  - the name used in error messages.

  Everything else is shared unchanged: the log group, least-privilege role and `LogsWriter` guard, the three role seams, grants, event sources and their relationship guards, alarms, `invokeOnDeploy`, and `[COPY_STATE]`. Architecture's "interface, not base class" rule is about the public component contract, and an internal base class does not break it.

- `createFunctionBuilder` must synthesise byte-for-byte the same output after the refactor. Its **existing tests pass unmodified** as the proof.
- `NODEJS_FUNCTION_DEFAULTS` = `FUNCTION_DEFAULTS` + `bundling: { bundleAwsSDK: true }`. Each value is cited. `bundling` is merged per key, so `.bundling({ minify: true })` keeps the default (architecture.md, nested defaults).
- No new peer dependency. `aws-lambda-nodejs` ships in `aws-cdk-lib`, and esbuild is the consumer's to install (CDK does not declare it either). Remeasure `lambda`'s floor with the floors tooling, since `bundleAwsSDK` may raise it ([ADR-0008](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0008-aws-cdk-lib-version-floors.md)). The CVE versions above go in the README as advice and do not change the floor.

### Tests

- Add `esbuild` (`^0`, the major CDK checks for) to `@composurecdk/lambda`'s devDependencies. Add a tiny `.ts` fixture under `test/fixtures/`. Assert on template shape, never on asset hashes.
- Run the behaviours both builders share as one suite parameterised over both factories (`describe.each`): role seams, log group, alarms, event sources, grants, `invokeOnDeploy`, copy.
- Nodejs-specific tests:
  - `build()` throws when `entry` or `runtime` is missing;
  - the `bundling` defaults merge;
  - the `IFunction` consumers accept the result (an SNS subscription, an EventBridge target).

### Docs and example

Add a README section covering:

- the esbuild requirement and the Docker fallback;
- how `entry` paths resolve;
- `tsc --noEmit` for type checking;
- an ESM output recipe (`format: OutputFormat.ESM` plus a `createRequire` banner);
- a source-map recipe that sets both the map and `NODE_OPTIONS`;
- the CVE versions.

Convert **one existing example's** inline handler to a real `.ts` file rather than adding a stack (packages/examples/README.md: prefer extending an existing example). Candidates are `telemetry-pipeline-app.ts` (Node 24, two handlers) or `crud-api-app.ts`'s seed handler. Add `esbuild` to `examples`' devDependencies so `deploy-test` bundles locally. Then run `npx nx cdk-flags:audit`. The smoke-test IAM does not change unless the handler's behaviour does.

### Delivery

Two stacked PRs:

1. `refactor(lambda): extract the shared function-builder core`. It has no release-notes entry, and since it changes no tests it is easy to review.
2. `feat(lambda): add createNodejsFunctionBuilder`, with the example conversion. Its commit footer carries `Closes #68`.

## Decisions for the maintainer

1. **Runtime:** required (recommended), or default to an explicit `Runtime.NODEJS_LATEST`? Latest moves only when the consumer upgrades `aws-cdk-lib`, but it can silently flip handler semantics, as Node 24's callback removal did.
2. **`bundleAwsSDK: true` by default** (recommended), or keep CDK's default of excluding the SDK? It trades a larger bundle for a pinned SDK, and measured cold starts were no worse.
3. **Omit `code`** from the props (recommended), or keep it as an escape hatch?
4. **Which example** to convert.

## Out of scope

`PythonFunction` and `GoFunction` (alpha packages), `DockerImageFunction` until someone needs it, and type-checking handlers inside synth.

## Sources

- [AWS Lambda standardizes billing for the INIT phase](https://aws.amazon.com/blogs/compute/aws-lambda-standardizes-billing-for-init-phase)
- [Optimizing Node.js dependencies in AWS Lambda](https://aws.amazon.com/blogs/compute/optimizing-node-js-dependencies-in-aws-lambda)
- [Reduce Lambda cold start times: migrate to AWS SDK for JavaScript v3](https://aws.amazon.com/blogs/developer/reduce-lambda-cold-start-times-migrate-to-aws-sdk-for-javascript-v3)
- [aws/aws-cdk#25492 (bundled vs provided SDK cold starts)](https://github.com/aws/aws-cdk/issues/25492)
- [Lambda runtimes and deprecation dates](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html)
- [Node.js 24 runtime now available in AWS Lambda](https://aws.amazon.com/blogs/compute/node-js-24-runtime-now-available-in-aws-lambda)
- [Building Lambda functions with TypeScript](https://docs.aws.amazon.com/lambda/latest/dg/lambda-typescript.html)
- [Deploy transpiled TypeScript code in Lambda with .zip file archives](https://docs.aws.amazon.com/lambda/latest/dg/typescript-package.html)
- [Best practices for working with AWS Lambda functions](https://docs.aws.amazon.com/lambda/latest/dg/best-practices.html)
- [aws-cdk-lib.aws_lambda_nodejs README](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_lambda_nodejs-readme.html)
- [AWS security bulletin 2026-041 (CVE-2026-11417)](https://aws.amazon.com/security/security-bulletins/2026-041-aws/)
- Local source: `node_modules/aws-cdk-lib/aws-lambda-nodejs/lib/function.{d.ts,js}` at 2.278.0 (`entry` resolution, `findDefiningFile`, `awsSdkConnectionReuse` docs, `code` prop)
