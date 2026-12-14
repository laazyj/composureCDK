# @composurecdk/eslint-plugin

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

Internal ESLint plugin encoding ComposureCDK architectural invariants — tagged builders, lifecycle context, builder copy state.

```sh
npm install --save-dev @composurecdk/eslint-plugin
```

Ships a dual ESM/CommonJS build, so it loads from either kind of flat config. Rule names, messages, preset names and option names are public API — see [Versioning](#versioning).

## Usage

### Presets

Rules are grouped by **what must be true of you** for the rule to be correct, so you enable the tiers that describe your package ([ADR-0019](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0019-lint-rules-as-public-contract.md)):

| Preset           | Enable it if                                                                  |
| ---------------- | ----------------------------------------------------------------------------- |
| `recommended`    | You write a `Lifecycle` or a builder — whatever shape your project is.        |
| `libraryAuthor`  | You also publish a package other people compile against.                      |
| `dualPublishing` | You also ship both an ESM and a CommonJS build from one source.               |
| `internal`       | You are composureCDK. Published for reproducibility, not as a recommendation. |

They are additive, so extend every tier that describes you. A CDK **application** takes `recommended` alone: the `libraryAuthor` rules guard hazards that exist only once you emit a `.d.ts` someone else compiles against, and one of them (`lifecycle-build-must-forward-context`) reports on the root-level builds an application does as a matter of course.

Each is a self-contained flat config entry that registers the plugin, so extending it is all that is needed:

```js
import composurecdk from "@composurecdk/eslint-plugin";

export default [
  {
    files: ["src/**/*.ts"],
    extends: [composurecdk.configs.recommended, composurecdk.configs.libraryAuthor],
  },
];
```

From a CommonJS flat config the `require()` result is itself the plugin — `rules` and `configs` are own properties of it, so no `.default` unwrapping is needed:

```js
const composurecdk = require("@composurecdk/eslint-plugin");

module.exports = [
  {
    files: ["src/**/*.ts"],
    extends: [composurecdk.configs.recommended],
  },
];
```

### Scoping is yours

No preset declares `files`. The rules are written for **library source** — applying them unscoped will flag test, fixture and config code — but only you know where your source lives, so pick the glob as above. (This repo uses `packages/*/src/**/*.ts`.)

File-level overrides (e.g. disabling a rule on a specific file) likewise belong in your config, not in the preset.

### Picking rules individually

`configs.recommended.rules` is still a plain severity map, so you can register the plugin yourself and take a subset:

```js
import composurecdk from "@composurecdk/eslint-plugin";

export default [
  {
    files: ["src/**/*.ts"],
    plugins: { composurecdk },
    rules: { "composurecdk/lifecycle-build-context-required": "error" },
  },
];
```

Mixing the two forms is safe: the preset registers the same plugin object this `plugins` entry does, so ESLint sees one plugin rather than a conflicting redefinition.

### Alongside typescript-eslint's `strict` configs

typescript-eslint's `strict` and `strictTypeChecked` configs include [`@typescript-eslint/no-unsafe-class-instance-assignment`](https://typescript-eslint.io/rules/no-unsafe-class-instance-assignment/) from 8.73.0. It reports a value typed by an interface where a class instance is expected. In CDK code that is mostly an `IConstruct` passed as a CDK constructor's `scope: Construct`. Keep it on:

- **Type the scope you build into as `Construct`**, in your `build` methods, helpers and `afterBuild` hooks, as `Lifecycle.build` does. A `build(scope: IConstruct, …)` still compiles, but each construct it creates and each sub-builder it builds is reported. Enable [`composurecdk/construct-ctor`](docs/rules/construct-ctor.md) to have a `build` that declares otherwise reported, rather than its uses.
- **Where a CDK API hands you a construct as an `IConstruct` and you build under it**, such as the node an Aspect visits, pass it through `asConstruct()` from `@composurecdk/core`. It checks the construct brand at run time, which a cast or `instanceof Construct` does not do safely.

```ts
class FunctionLogGroups implements IAspect {
  visit(node: IConstruct): void {
    if (!CfnResource.isCfnResource(node) || !node.node.scope) return;
    new LogGroup(asConstruct(node.node.scope), "Logs");
  }
}
```

[ADR-0025](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0025-build-scopes-are-construct.md) has the reasoning.

## Rules

Each rule has a documentation page with its rationale, examples, deliberate exclusions and known gaps. `meta.docs.url` points at it, so an editor can open it straight from a reported violation.

| Rule                                                                                                      | Preset           | What it flags                                                                                                                             |
| --------------------------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [`composurecdk/add-alarm-requires-add-alarms`](docs/rules/add-alarm-requires-add-alarms.md)               | `internal`       | A class declaring `addAlarm` without the batch `addAlarms` beside it.                                                                     |
| [`composurecdk/builder-must-be-tagged`](docs/rules/builder-must-be-tagged.md)                             | `internal`       | `Builder` / `IBuilder` from `@composurecdk/core` in a library builder — use the tagged equivalents.                                       |
| [`composurecdk/builder-must-implement-copy-state`](docs/rules/builder-must-implement-copy-state.md)       | `recommended`    | A builder class holding private state with no `[COPY_STATE]` hook, so `.copy()` silently drops it.                                        |
| [`composurecdk/constraint-metadata-required`](docs/rules/constraint-metadata-required.md)                 | `recommended`    | A `stringConstraint({ … })` call with an empty `name`, `allowed` or `source`, degrading every error it produces.                          |
| [`composurecdk/construct-ctor`](docs/rules/construct-ctor.md)                                             | `internal`       | A `build()` or a construct's constructor whose scope is not typed `Construct`. Ported from awslint.                                       |
| [`composurecdk/duration-prop-name`](docs/rules/duration-prop-name.md)                                     | `internal`       | A time-valued property named with a unit suffix (`timeoutSeconds`). Ported from awslint.                                                  |
| [`composurecdk/duration-prop-type`](docs/rules/duration-prop-type.md)                                     | `internal`       | A property named like a time (`…Timeout`, `…Ttl`, `…Days`) that is not typed `Duration`. Ported from awslint.                             |
| [`composurecdk/error-name-matches-class`](docs/rules/error-name-matches-class.md)                         | `internal`       | An `Error` subclass not setting `name` to its class name, or an exported one whose TSDoc does not say to catch it by `name`.              |
| [`composurecdk/lifecycle-build-context-required`](docs/rules/lifecycle-build-context-required.md)         | `recommended`    | `Lifecycle.build()` missing the `context` param when the class uses `Resolvable<…>`.                                                      |
| [`composurecdk/lifecycle-build-must-forward-context`](docs/rules/lifecycle-build-must-forward-context.md) | `libraryAuthor`  | A two-argument `builder.build(scope, id)` — the sub-builder gets no context, so refs cannot resolve.                                      |
| [`composurecdk/no-cdk-api-above-floor`](docs/rules/no-cdk-api-above-floor.md)                             | `internal`       | `aws-cdk-lib` APIs newer than the supported peer floor — they throw on older versions in the range. **Takes an option.**                  |
| [`composurecdk/no-cjs-incompatible-syntax`](docs/rules/no-cjs-incompatible-syntax.md)                     | `dualPublishing` | `import.meta` / top-level `await` in library `src/` — neither emits to CommonJS.                                                          |
| [`composurecdk/no-realm-bound-instanceof`](docs/rules/no-realm-bound-instanceof.md)                       | `recommended`    | `instanceof` against an imported class — realm-bound, so it silently returns false across the dual-package boundary. **Takes an option.** |
| [`composurecdk/no-typescript-private-modifier`](docs/rules/no-typescript-private-modifier.md)             | `libraryAuthor`  | The TypeScript `private` modifier — it stays in `keyof T` and leaks through mapped types into the emitted `.d.ts`.                        |
| [`composurecdk/props-default-doc`](docs/rules/props-default-doc.md)                                       | `internal`       | An optional property of an exported data-type interface with no `@default` tag, as awslint's `props-default-doc` requires in aws-cdk-lib. |
| [`composurecdk/props-no-undefined-default`](docs/rules/props-no-undefined-default.md)                     | `internal`       | `@default undefined` on a data-type property: it states the value, not the behaviour. Ported from awslint.                                |
| [`composurecdk/redeclared-prop-must-track-cdk-type`](docs/rules/redeclared-prop-must-track-cdk-type.md)   | `libraryAuthor`  | A prop re-declared out of an `Omit<CdkProps, …>` that pins a CDK interface instead of reading CDK's own prop type.                        |

## Versioning

Rule names, messages and default severities are public API ([ADR-0019](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0019-lint-rules-as-public-contract.md)):

- **A new rule ships registered but in no preset**, so you can enable it the day it lands. It **joins a preset in a major**: a caret range — what `npm install` writes — picks up minors automatically, so a new rule in a preset turns green CI red on unchanged code.
- **`internal` is the exception**: it describes composureCDK itself and has no outside consumers, so a new house rule joins it as it lands.
- **Tightening an existing rule is breaking**, including a widened selector or a narrowed exemption. New code failing an unchanged rule is not.
- **Loosening a rule, removing one, or renaming one is breaking.** A removed or renamed rule id in your own `rules:` block is a hard config error, not a silent gap.
- **Moving a rule between presets, or renaming a preset, is breaking.** Adding a new preset is not.
- **Option names and their defaults are API too.** Adding an option is minor when its default preserves behaviour, and breaking otherwise. Renaming one is breaking — the schemas reject unknown keys, so an old name becomes a hard config error rather than a silent no-op.

## Adding a new rule

1. Create `src/rules/<kebab-name>.ts`:

   ```ts
   import type { Rule } from "eslint";

   export const rule: Rule.RuleModule = {
     meta: {
       type: "problem",
       docs: { description: "..." },
       schema: [],
       messages: { someId: "..." },
     },
     create(ctx) {
       return {/* visitor */};
     },
   };
   ```

2. Register it in `src/rules/index.ts`.
3. Decide its tier in `src/configs/presets.ts` — the preset whose truth condition it matches, or none if it is landing ahead of the next major. A test asserts no rule lands in two tiers, and that a rule in none is listed as deliberate — see [ADR-0019](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0019-lint-rules-as-public-contract.md).
4. Write `docs/rules/<kebab-name>.md`, leading with `# composurecdk/<kebab-name>`. This is where rationale, examples, deliberate exclusions and known gaps live — the rule's own source comment stays a summary plus a link. `meta.docs.url` is derived from the name you registered, so there is nothing to wire up.
5. Add a row to the table above, linking the page. A rule in no preset names `none` there and on its page.
6. Write `test/rules/<kebab-name>.test.ts` using `RuleTester` (see existing tests). Cover at least one valid and one invalid case per `messageId`.
7. If the rule takes options, give each schema property a `description` (it is what `--print-config` and config inspectors show), keep `additionalProperties: false` so a typo fails loudly, and cover both settings in the tests. Option names are API — see Versioning above.

Steps 3–5 are each asserted by `test/docs.test.ts` and `test/configs/presets.test.ts` — skip one and the suite fails rather than the omission going unnoticed.

## Running tests

```sh
npx nx test eslint-plugin
```

Tests use Vitest as the runner with ESLint's `RuleTester` driving fixtures. The shared `RuleTester` instance (configured with the typescript-eslint parser) lives in `test/rule-tester.ts`.
