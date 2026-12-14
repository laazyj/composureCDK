import type { Rule, Scope } from "eslint";
import type { Node } from "estree";
import { exportedName, importBindingOf } from "./imports.js";

/**
 * The selector shared by `duration-prop-type` and `duration-prop-name`, ported
 * from awslint's `durations` linter. The rules' pages say what is mirrored and
 * where it deviates.
 */

/** awslint's time-unit suffix, verbatim. */
export const DURATION_SUFFIX = /(Days|Milli(?:(?:S|s)econd)?s?|Sec(?:ond)?s?)$/;

/** awslint's case-insensitive name endings. */
const TIME_ENDINGS = ["duration", "period", "timeout", "ttl"];

/** The modules `Duration` is exported from. */
const DURATION_SOURCES = new Set(["aws-cdk-lib", "aws-cdk-lib/core"]);

/**
 * Loose shape for the typescript-eslint nodes this walks. estree's static types
 * don't model them, so the walk checks `.type` at runtime.
 */
interface TsNode {
  type: string;
  [key: string]: unknown;
}

/**
 * What a property's type says about holding a time: exactly `Duration`, some
 * other type that could hold one (a number or a string), or — `undefined` —
 * nothing that could.
 */
type TimeType = "duration" | "other" | undefined;

/** A property in the selector: named like a time, or typed `Duration`, and able to hold one. */
export interface DurationProp {
  name: string;
  key: Node;
  /** Typed `Duration` (or `Resolvable<Duration>`), so only its name can be wrong. */
  hasDurationType: boolean;
}

/** awslint's name test: a unit suffix other than `…PerSecond`, or a time-like ending. */
function namedLikeTime(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    (DURATION_SUFFIX.test(name) && !name.endsWith("PerSecond")) ||
    TIME_ENDINGS.some((ending) => lower.endsWith(ending))
  );
}

/**
 * Whether `local` (or `local.Duration`, given `member`) names `Duration` from
 * `aws-cdk-lib` — through a named import, or a namespace or default import of
 * the module.
 */
function namesCdkDuration(scope: Scope.Scope, local: string, member?: string): boolean {
  const binding = importBindingOf(scope, local);
  if (binding === undefined || !DURATION_SOURCES.has(binding.source)) return false;
  const { specifier } = binding;
  if (member === undefined) {
    return specifier.type === "ImportSpecifier" && exportedName(specifier) === "Duration";
  }
  return member === "Duration" && specifier.type !== "ImportSpecifier";
}

/** `Foo` or `ns.Foo`, as a type or an expression, as `[root, member]`; `undefined` for anything deeper. */
function splitName(name: TsNode): [string, string?] | undefined {
  if (name.type === "Identifier") return [name.name as string];
  const [left, right] = (
    name.type === "TSQualifiedName"
      ? [name.left, name.right]
      : name.type === "MemberExpression" && name.computed !== true
        ? [name.object, name.property]
        : []
  ) as (TsNode | undefined)[];
  if (left?.type !== "Identifier" || right?.type !== "Identifier") return undefined;
  return [left.name as string, right.name as string];
}

/** A number or string literal's value is a time a property could hold. */
function literalTimeType(value: unknown): TimeType {
  return typeof value === "number" || typeof value === "string" ? "other" : undefined;
}

/** The time type of one union arm. */
function armTimeType(arm: TsNode, scope: Scope.Scope): TimeType {
  switch (arm.type) {
    case "TSNumberKeyword":
    case "TSStringKeyword":
    case "TSTemplateLiteralType":
      return "other";
    case "TSLiteralType":
      return literalTimeType((arm.literal as { value?: unknown }).value);
    case "TSTypeReference": {
      const parts = splitName(arm.typeName as TsNode);
      if (parts === undefined) return undefined;
      const [root, member] = parts;
      if ((member ?? root) === "Resolvable") {
        const args = (arm.typeArguments ?? arm.typeParameters) as TsNode | undefined;
        const inner = (args?.params as TsNode[] | undefined)?.at(0);
        return inner === undefined ? undefined : typeTimeType(inner, scope);
      }
      return namesCdkDuration(scope, root, member) ? "duration" : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * The time type of a type annotation. `undefined` and `null` arms are dropped —
 * an optional prop is still the type it is optional of — and a union is
 * `Duration` only if every remaining arm is.
 */
function typeTimeType(type: TsNode, scope: Scope.Scope): TimeType {
  const arms = (type.type === "TSUnionType" ? (type.types as TsNode[]) : [type]).filter(
    (arm) => arm.type !== "TSUndefinedKeyword" && arm.type !== "TSNullKeyword",
  );
  const types = arms.map((arm) => armTimeType(arm, scope));
  if (types.length > 0 && types.every((t) => t === "duration")) return "duration";
  return types.some((t) => t !== undefined) ? "other" : undefined;
}

/**
 * The time type of an unannotated property, inferred from its initializer: a
 * number or string literal, or a `Duration.*(…)` call. Anything else is not
 * inferred, and leaves the property out.
 */
function initializerTimeType(value: TsNode, scope: Scope.Scope): TimeType {
  if (value.type === "TemplateLiteral") return "other";
  if (value.type === "Literal") return literalTimeType(value.value);
  if (value.type !== "CallExpression") return undefined;
  const callee = value.callee as TsNode;
  if (callee.type !== "MemberExpression") return undefined;
  const parts = splitName(callee.object as TsNode);
  return parts !== undefined && namesCdkDuration(scope, ...parts) ? "duration" : undefined;
}

/** A member's public name, or `undefined` for one jsii would not expose. */
function publicName(member: TsNode, key: TsNode): string | undefined {
  if (member.accessibility === "private" || member.computed === true) return undefined;
  const name =
    key.type === "Identifier"
      ? (key.name as string)
      : key.type === "Literal" && typeof key.value === "string"
        ? key.value
        : undefined;
  // jsii hides `_`-prefixed members, as `@internal`.
  return name?.startsWith("_") === false ? name : undefined;
}

/** A property-like member: its key, its annotation if any, and its initializer if any. */
interface PropertyLike {
  key: TsNode;
  annotation: TsNode | undefined;
  value: TsNode | undefined;
  member: TsNode;
}

function annotationOf(holder: TsNode | undefined): TsNode | undefined {
  return (holder?.typeAnnotation as TsNode | undefined)?.typeAnnotation as TsNode | undefined;
}

/**
 * The properties a class or interface body declares, as jsii sees them: fields,
 * accessors and getters, and a class's parameter properties.
 */
function propertiesOf(members: TsNode[]): PropertyLike[] {
  return members.flatMap((member): PropertyLike[] => {
    switch (member.type) {
      case "TSPropertySignature":
      case "PropertyDefinition":
      case "TSAbstractPropertyDefinition":
      case "AccessorProperty":
      case "TSAbstractAccessorProperty":
        return [
          {
            key: member.key as TsNode,
            annotation: annotationOf(member),
            value: (member.value as TsNode | null | undefined) ?? undefined,
            member,
          },
        ];
      case "TSMethodSignature":
      case "MethodDefinition":
      case "TSAbstractMethodDefinition": {
        if (member.kind === "constructor") return parameterProperties(member);
        if (member.kind !== "get") return [];
        const fn = (member.value as TsNode | undefined) ?? member;
        const returnType = (fn.returnType as TsNode | undefined)?.typeAnnotation as
          TsNode | undefined;
        return [{ key: member.key as TsNode, annotation: returnType, value: undefined, member }];
      }
      default:
        return [];
    }
  });
}

/** A constructor's parameter properties, which declare fields as well as parameters. */
function parameterProperties(ctor: TsNode): PropertyLike[] {
  const params = ((ctor.value as TsNode).params as TsNode[] | undefined) ?? [];
  return params.flatMap((param): PropertyLike[] => {
    if (param.type !== "TSParameterProperty") return [];
    const inner = param.parameter as TsNode;
    const id = (inner.type === "AssignmentPattern" ? inner.left : inner) as TsNode;
    if (id.type !== "Identifier") return [];
    return [
      {
        key: id,
        annotation: annotationOf(id),
        value: inner.type === "AssignmentPattern" ? (inner.right as TsNode) : undefined,
        member: param,
      },
    ];
  });
}

/**
 * Calls `check` for every property of an exported class or interface that
 * falls in awslint's selector — named like a time or typed `Duration` — and
 * whose type could hold a time. L1 `Cfn*` types are skipped, as awslint does.
 */
export function durationPropListener(
  ctx: Rule.RuleContext,
  check: (prop: DurationProp) => void,
): Rule.RuleListener {
  /** Names exported by a later `export { … }` or `export default Name`. */
  const exportedLater = new Set<string>();

  function visit(node: Node): void {
    const decl = node as unknown as TsNode;
    const name = (decl.id as TsNode | null | undefined)?.name as string | undefined;
    const parent = decl.parent as TsNode;
    const exported =
      parent.type === "ExportNamedDeclaration" ||
      parent.type === "ExportDefaultDeclaration" ||
      (name !== undefined && exportedLater.has(name));
    if (!exported) return;

    // awslint skips every type whose name starts `Cfn`, including types nested
    // in an L1's namespace.
    const enclosing = ctx.sourceCode.getAncestors(node).map((a) => a as unknown as TsNode);
    const names = [name, ...enclosing.map((a) => (a.id as TsNode | undefined)?.name)];
    if (names.some((n) => typeof n === "string" && n.startsWith("Cfn"))) return;

    const scope = ctx.sourceCode.getScope(node);
    const members = ((decl.body as TsNode).body as TsNode[] | undefined) ?? [];
    for (const { key, annotation, value, member } of propertiesOf(members)) {
      const propName = publicName(member, key);
      if (propName === undefined) continue;
      const timeType =
        annotation !== undefined
          ? typeTimeType(annotation, scope)
          : value !== undefined
            ? initializerTimeType(value, scope)
            : undefined;
      if (timeType === undefined) continue;
      if (timeType !== "duration" && !namedLikeTime(propName)) continue;
      check({
        name: propName,
        key: key as unknown as Node,
        hasDurationType: timeType === "duration",
      });
    }
  }

  return {
    Program(node) {
      for (const statement of node.body) {
        if (statement.type === "ExportNamedDeclaration" && statement.source == null) {
          for (const spec of statement.specifiers) {
            if (spec.local.type === "Identifier") exportedLater.add(spec.local.name);
          }
        } else if (
          statement.type === "ExportDefaultDeclaration" &&
          statement.declaration.type === "Identifier"
        ) {
          exportedLater.add(statement.declaration.name);
        }
      }
    },
    ClassDeclaration: visit,
    TSInterfaceDeclaration: visit,
  };
}
