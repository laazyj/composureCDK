import type { Rule } from "eslint";
import type { Node } from "estree";

/**
 * Loose shapes for the typescript-eslint nodes and fields estree does not model.
 * Each selector guarantees the node type, so the rule reads only what it needs.
 */
interface TypeNode {
  type: string;
  typeName?: { type: string; name?: string; right?: { name: string } };
  typeArguments?: unknown;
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

/** `Construct`, or a qualified `constructs.Construct`, with no type arguments. */
function isConstruct(type: TypeNode): boolean {
  const name = type.typeName;
  if (type.type !== "TSTypeReference" || !name || type.typeArguments) return false;
  if (name.type === "Identifier") return name.name === "Construct";
  return name.type === "TSQualifiedName" && name.right?.name === "Construct";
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
        "`build()` declares its scope as `{{type}}`; declare it as `Construct`. That is what " +
        "`Lifecycle.build` receives, and what CDK requires of the scope a construct is created in.",
      ctorScope:
        "A construct's constructor takes its scope as `Construct`, as CDK requires of its own " +
        "constructs; this one declares `{{type}}`.",
      ctorId:
        "A construct's constructor takes its id as `string`, as CDK requires of its own " +
        "constructs; this one declares `{{type}}`.",
    },
  },
  create(ctx) {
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

      /** The constructor of a non-abstract class written `extends Construct`. */
      [":matches(ClassDeclaration, ClassExpression)[abstract!=true]:matches([superClass.name='Construct'], [superClass.property.name='Construct']) > ClassBody > MethodDefinition[kind='constructor'] > FunctionExpression"](
        node: Node,
      ) {
        const [scope, id] = (node as unknown as WithParams).params as (Node | undefined)[];
        check(scope, isConstruct, "ctorScope");
        check(id, isString, "ctorId");
      },
    };
  },
};
