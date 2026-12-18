import type { Scope } from "eslint";
import type {
  Expression,
  Identifier,
  ImportDeclaration,
  ImportSpecifier,
  MemberExpression,
} from "estree";

/**
 * Loose shape used to walk MemberExpression + TS-wrapper nodes uniformly.
 * estree's static types don't model the typescript-eslint-specific wrappers
 * (`TSAsExpression`, `TSNonNullExpression`, `TSSatisfiesExpression`,
 * `TSTypeAssertion`) or `ChainExpression`, so the walk checks `.type` at
 * runtime.
 */
interface WalkNode {
  type: string;
  object?: unknown;
  expression?: unknown;
  callee?: unknown;
}

/**
 * TS-only wrappers a developer might use to silence types. Peeled by
 * {@link unwrapWrappers} and {@link chainRoot} so they cannot smuggle an
 * expression past a rule.
 */
const TS_WRAPPERS = new Set([
  "ChainExpression",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
]);

/** Strip any TS-only wrappers from an expression, returning the node inside. */
export function unwrapWrappers<T>(expr: T): T {
  let current = expr as unknown as WalkNode;
  while (TS_WRAPPERS.has(current.type)) {
    current = current.expression as WalkNode;
  }
  return current as unknown as T;
}

/**
 * The leftmost identifier a member chain reads from — `CfnAlarm` in
 * `cdk.aws_cloudwatch.CfnAlarm`, unwrapping TS wrappers as it goes.
 *
 * Returns `undefined` when a call or other expression breaks the chain:
 * `f().CfnAlarm` reads a runtime value rather than the imported binding, so no
 * rule that reasons about imports should fire on it. `throughCalls` walks into
 * a call's callee instead, for a rule that wants the import an instance was
 * obtained from — `Annotations` in `Annotations.of(scope).addWarningV2`.
 */
export function chainRoot(
  expr: MemberExpression["object"],
  { throughCalls = false }: { throughCalls?: boolean } = {},
): Identifier | undefined {
  let current = unwrapWrappers(expr) as unknown as WalkNode;
  while (
    current.type === "MemberExpression" ||
    (throughCalls && current.type === "CallExpression")
  ) {
    const next = current.type === "CallExpression" ? current.callee : current.object;
    current = unwrapWrappers(next) as WalkNode;
  }
  return current.type === "Identifier" ? (current as unknown as Identifier) : undefined;
}

/** The import a name is bound by: its module specifier and the specifier node. */
export interface ImportBinding {
  source: string;
  specifier: ImportDeclaration["specifiers"][number];
}

/**
 * The import `name` is bound by, or `undefined` when it resolves to anything
 * else — a global, a local declaration, a parameter.
 *
 * Walks outward through the scope chain so a local that shadows an import name
 * wins, matching what the runtime would do.
 */
export function importBindingOf(scope: Scope.Scope, name: string): ImportBinding | undefined {
  // `.at(0)` (not `[0]`) — defs can be empty at runtime for predefined
  // globals (e.g. `console`), even though `Variable.defs: Definition[]` says
  // otherwise; `.at` gives us the honest `Definition | undefined`.
  const def = variableOf(scope, name)?.defs.at(0);
  if (def?.type !== "ImportBinding") return undefined;
  // `def.parent` is typed as `ImportDeclaration` but at runtime
  // typescript-eslint also reports `ImportBinding` for `import x =
  // require(...)`, whose parent is a `TSImportEqualsDeclaration` with no
  // `.source`. Widen and check the discriminator before reading `source`.
  const parent = def.parent as { type: string; source?: { value?: unknown } };
  if (parent.type !== "ImportDeclaration") return undefined;
  const source = parent.source?.value;
  return typeof source === "string" ? { source, specifier: def.node } : undefined;
}

/** The value a `const` binding was initialised with, and the scope it was declared in. */
export interface ConstBinding {
  init: Expression;
  scope: Scope.Scope;
}

/**
 * The initialiser of the `const` that `name` is bound by — `Stack.of(x)` for
 * `stack` in `const stack = Stack.of(x)` — or `undefined` when it resolves to
 * anything else: a `let` or `var` (which may be reassigned), a destructured
 * name, a parameter, an import.
 *
 * Resolves through the scope chain as {@link importBindingOf} does.
 */
export function constBindingOf(scope: Scope.Scope, name: string): ConstBinding | undefined {
  const variable = variableOf(scope, name);
  if (variable === undefined) return undefined;
  const def = variable.defs.at(0);
  if (def?.type !== "Variable" || def.parent.kind !== "const") return undefined;
  const { id, init } = def.node;
  return id.type === "Identifier" && init != null ? { init, scope: variable.scope } : undefined;
}

/**
 * The modules the type annotation on `name`'s declaration names, one per type
 * reference in it — `["aws-cdk-lib"]` for `stack` in `function f(stack: Stack)`
 * or `let s: cdk.Stack | undefined`. Empty when `name` is not a parameter or
 * variable, has no annotation, or its annotation names nothing imported.
 *
 * Resolves through the scope chain as {@link importBindingOf} does.
 */
export function annotationSourcesOf(scope: Scope.Scope, name: string): string[] {
  const variable = variableOf(scope, name);
  if (variable === undefined) return [];
  const def = variable.defs.at(0);
  if (def?.type !== "Parameter" && def?.type !== "Variable") return [];
  // typescript-eslint hangs the annotation off the declared identifier, a
  // parameter property's and a defaulted parameter's included.
  const annotation = (def.name as { typeAnnotation?: { typeAnnotation: LooseNode } }).typeAnnotation
    ?.typeAnnotation;
  if (annotation === undefined) return [];
  const types =
    annotation.type === "TSUnionType" ? (annotation.types as LooseNode[]) : [annotation];
  return types.flatMap((type) => {
    const root =
      type.type === "TSTypeReference" ? splitName(type.typeName as LooseNode)?.[0] : undefined;
    return (root && importSourceOf(variable.scope, root)) ?? [];
  });
}

/** The variable `name` resolves to from `scope`, walking outward so a shadowing local wins. */
function variableOf(scope: Scope.Scope, name: string): Scope.Variable | undefined {
  for (let current: Scope.Scope | null = scope; current !== null; current = current.upper) {
    const variable = current.set.get(name);
    if (variable !== undefined) return variable;
  }
  return undefined;
}

/**
 * The module specifier `name` was imported from, or `undefined` when it
 * resolves to anything else — see {@link importBindingOf}.
 */
export function importSourceOf(scope: Scope.Scope, name: string): string | undefined {
  return importBindingOf(scope, name)?.source;
}

/** True for `aws-cdk-lib` and any submodule of it. */
export function isCdkSource(source: string): boolean {
  return source === "aws-cdk-lib" || source.startsWith("aws-cdk-lib/");
}

/** The name an import specifier imports, whether written as an identifier or a string. */
export function exportedName({ imported }: ImportSpecifier): string {
  return imported.type === "Identifier" ? imported.name : String(imported.value);
}

/** A typescript-eslint node estree does not model, read loosely. */
export interface LooseNode {
  type: string;
  [key: string]: unknown;
}

/**
 * `Foo` or `ns.Foo`, as a type or an expression, as `[root, member]`;
 * `undefined` for anything deeper.
 */
export function splitName(name: LooseNode): [string, string?] | undefined {
  if (name.type === "Identifier") return [name.name as string];
  const [left, right] = (
    name.type === "TSQualifiedName"
      ? [name.left, name.right]
      : name.type === "MemberExpression" && name.computed !== true
        ? [name.object, name.property]
        : []
  ) as (LooseNode | undefined)[];
  if (left?.type !== "Identifier" || right?.type !== "Identifier") return undefined;
  return [left.name as string, right.name as string];
}

/**
 * Whether a name split by {@link splitName} names the export `exported` of a
 * module in `sources`: `root` imported as it, under any alias, or `exported`
 * read off a namespace or default import of the module.
 */
export function namesExport(
  scope: Scope.Scope,
  [root, member]: [string, string?],
  sources: ReadonlySet<string>,
  exported: string,
): boolean {
  const binding = importBindingOf(scope, root);
  if (binding === undefined || !sources.has(binding.source)) return false;
  const { specifier } = binding;
  if (member === undefined) {
    return specifier.type === "ImportSpecifier" && exportedName(specifier) === exported;
  }
  return member === exported && specifier.type !== "ImportSpecifier";
}
