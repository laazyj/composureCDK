import type { Rule, Scope } from "eslint";
import type { Node } from "estree";
import { namesExport, splitName } from "./lib/imports.js";

/**
 * Loose shapes for the typescript-eslint nodes and fields estree does not model.
 * Each selector guarantees the node type, so the rule reads only what it needs.
 */
interface TypeNode {
  type: string;
  typeName?: Reference;
  typeArguments?: unknown;
}

/** A name as written in a type or an `extends` clause. */
interface Reference {
  type: string;
  [key: string]: unknown;
}

/** A constructor's function, which sits under its method and the class body. */
interface Constructor {
  parent: { parent: { parent: { superClass: Reference } } };
}

interface WithParams {
  params: Node[];
}

/**
 * The type a parameter is annotated with. `undefined` for an unannotated
 * parameter, which takes its type from context, and for a rest parameter or a
 * destructured one, which is not a `scope` or an `id`.
 */
function annotationOf(param: Node): TypeNode | undefined {
  if (param.type !== "Identifier") return undefined;
  return (param as { typeAnnotation?: { typeAnnotation: TypeNode } }).typeAnnotation
    ?.typeAnnotation;
}

/** The modules `Construct` is exported from. */
const CONSTRUCTS_SOURCES = new Set(["constructs"]);

/**
 * True when `ref` is the `Construct` class `constructs` exports: imported under
 * any alias, or read off a namespace or default import. Anything else named
 * `Construct` is some other type.
 */
function isConstructsConstruct(scope: Scope.Scope, ref: Reference): boolean {
  const parts = splitName(ref);
  return parts !== undefined && namesExport(scope, parts, CONSTRUCTS_SOURCES, "Construct");
}

const isString = (type: TypeNode): boolean => type.type === "TSStringKeyword";

/**
 * A port of awslint's `construct-ctor`: a construct's constructor, and
 * `Lifecycle.build`, take their scope as `Construct`. Types only, not names.
 *
 * See {@link https://github.com/laazyj/composureCDK/blob/main/packages/eslint-plugin/docs/rules/construct-ctor.md | the rule documentation}.
 */
export const rule: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A construct's constructor and `Lifecycle.build()` take their scope as `Construct`",
    },
    schema: [],
    messages: {
      buildScope:
        "`build()` declares its scope as `{{type}}`; declare it as `Construct` from `constructs`. That is what " +
        "`Lifecycle.build` receives, and what CDK requires of the scope a construct is created in.",
      ctorScope:
        "A construct's constructor takes its scope as `Construct` from `constructs`, as CDK requires of its own " +
        "constructs; this one declares `{{type}}`.",
      ctorId:
        "A construct's constructor takes its id as `string`, as CDK requires of its own " +
        "constructs; this one declares `{{type}}`.",
    },
  },
  create(ctx) {
    const scopeOf = (node: unknown): Scope.Scope => ctx.sourceCode.getScope(node as Node);

    /** `Construct`, imported from `constructs`, with no type arguments. */
    const isConstruct = (type: TypeNode): boolean =>
      type.type === "TSTypeReference" &&
      type.typeName !== undefined &&
      !type.typeArguments &&
      isConstructsConstruct(scopeOf(type), type.typeName);

    /** Reports `param`'s annotation, when it has one that `accepts` rejects. */
    function check(
      param: Node | undefined,
      accepts: (type: TypeNode) => boolean,
      messageId: string,
    ): void {
      const type = param && annotationOf(param);
      if (!type || accepts(type)) return;
      const node = type as unknown as Node;
      ctx.report({ node, messageId, data: { type: ctx.sourceCode.getText(node) } });
    }

    const buildKey = "[computed=false][key.name='build']";

    return {
      /**
       * A `build` with a `scope` and an `id`: at least two parameters, the
       * second a `string` or left to context. That keeps a `build()` with no
       * parameters, or one taking a builder or options, out of it. Covers class
       * and object methods (abstract and overloads included), `build: (…) => …`
       * as an object property or class field, and interface and type members.
       */
      [[
        `:matches(MethodDefinition, TSAbstractMethodDefinition, Property, PropertyDefinition)${buildKey} > :matches(:function, TSEmptyBodyFunctionExpression).value`,
        `TSMethodSignature${buildKey}`,
        `TSPropertySignature${buildKey} > TSTypeAnnotation > TSFunctionType`,
      ].join(", ")](node: Node) {
        const { params } = node as unknown as WithParams;
        if (params.length < 2) return;
        const [scope, id] = params;
        if (id.type === "RestElement") return;
        const idType = annotationOf(id);
        if (idType && !isString(idType)) return;
        check(scope, isConstruct, "buildScope");
      },

      /** The constructor of a non-abstract class that directly extends `Construct`. */
      [":matches(ClassDeclaration, ClassExpression)[abstract!=true][superClass] > ClassBody > MethodDefinition[kind='constructor'] > FunctionExpression"](
        node: Node,
      ) {
        const { superClass } = (node as unknown as Constructor).parent.parent.parent;
        if (!isConstructsConstruct(scopeOf(superClass), superClass)) return;
        const [scope, id] = (node as unknown as WithParams).params as (Node | undefined)[];
        check(scope, isConstruct, "ctorScope");
        check(id, isString, "ctorId");
      },
    };
  },
};
