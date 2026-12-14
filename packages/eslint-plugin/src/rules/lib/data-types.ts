import type { Rule, SourceCode } from "eslint";
import type { Node, Program } from "estree";

/**
 * Loose shapes for the typescript-eslint nodes estree does not model. The
 * visitor in {@link dataTypeVisitor} selects `TSInterfaceDeclaration`, so each
 * shape holds only the fields these rules read.
 */
interface InterfaceMember {
  type: string;
  kind?: string;
  key?: Node;
  computed?: boolean;
  optional?: boolean;
}

interface InterfaceDeclarationLike {
  id: { name: string };
  body: { body: InterfaceMember[] };
}

/** An own property signature of a data-type interface. */
export interface DataTypeProperty {
  /** The property's key, which is where a violation is reported. */
  readonly key: Node;
  /** Its name, for the message. */
  readonly name: string;
  /** Whether it is declared with `?`. */
  readonly optional: boolean;
  /** The text of its `@default` tag (`""` for a bare tag), or `undefined` when it has none. */
  readonly defaultTag: string | undefined;
}

/**
 * jsii's behavioural-interface convention: `I` followed by a capital letter. An
 * interface named that way is never a data type, whatever its members.
 */
const BEHAVIOURAL_NAME = /^I[A-Z]/;

/** The member kinds that give an interface behaviour, so it is not a data type. */
function isMethodLike(member: InterfaceMember): boolean {
  return (
    (member.type === "TSMethodSignature" && member.kind === "method") ||
    member.type === "TSCallSignatureDeclaration" ||
    member.type === "TSConstructSignatureDeclaration"
  );
}

function propertyName(key: Node, computed: boolean): string {
  if (computed) return "[computed]";
  if (key.type === "Identifier") return key.name;
  if (key.type === "Literal") return String(key.value);
  return "[computed]";
}

/**
 * The names a module exports through `export { A, B as C }` with no `from`,
 * which declare their interface elsewhere in the file.
 */
function locallyExportedNames(program: Program): Set<string> {
  const names = new Set<string>();
  for (const statement of program.body) {
    if (statement.type !== "ExportNamedDeclaration" || statement.source) continue;
    for (const specifier of statement.specifiers) {
      if (specifier.local.type === "Identifier") names.add(specifier.local.name);
    }
  }
  return names;
}

/** Inline code spans, which can mention a tag without being one. */
const CODE_SPAN = /`[^`\n]*`/g;

/**
 * A block tag, as TypeScript's JSDoc parser reads one: `@` and a name, at the
 * start of the text or after whitespace. `{@link …}` is not one, because `{`
 * is not whitespace.
 */
const BLOCK_TAG = /(?<=^|\s)@(\w+)/g;

/**
 * The text of the `@default` tag in a member's TSDoc, or `undefined` when it
 * has none.
 *
 * Every `/**` comment between the previous token and the member counts, as it
 * does for TypeScript's `getJSDocTags`, which is what jsii reads. The tag's
 * text runs to the next block tag or the end of the comment.
 */
function readDefaultTag(sourceCode: SourceCode, member: Node): string | undefined {
  for (const comment of sourceCode.getCommentsBefore(member).reverse()) {
    if (comment.type !== "Block" || !comment.value.startsWith("*")) continue;
    const text = comment.value
      .slice(1)
      .split("\n")
      .map((line) => line.replace(/^\s*\*?/, ""))
      .join("\n")
      .replace(CODE_SPAN, (span) => " ".repeat(span.length));
    const tags = [...text.matchAll(BLOCK_TAG)];
    const index = tags.findIndex((tag) => tag[1] === "default");
    if (index === -1) continue;
    const start = tags[index].index + "@default".length;
    const end = tags[index + 1]?.index ?? text.length;
    return text.slice(start, end).trim();
  }
  return undefined;
}

/**
 * Visits every exported data-type interface in a file and hands each of its own
 * properties to `check`.
 *
 * A data type follows jsii's "struct": an exported interface whose name is not
 * `I` followed by a capital letter, and which declares no method, call or
 * construct signature. Only the interface's own members are visited. Members
 * it inherits through `extends` are documented where they are declared.
 */
export function dataTypeVisitor(
  ctx: Rule.RuleContext,
  check: (property: DataTypeProperty) => void,
): Rule.RuleListener {
  const sourceCode = ctx.sourceCode;
  let exportedNames: Set<string> | undefined;

  function isExported(node: Rule.Node, name: string): boolean {
    const { parent } = node;
    if (parent?.type === "ExportNamedDeclaration" || parent?.type === "ExportDefaultDeclaration") {
      return true;
    }
    if (parent?.type !== "Program") return false;
    exportedNames ??= locallyExportedNames(sourceCode.ast);
    return exportedNames.has(name);
  }

  return {
    TSInterfaceDeclaration(node: Rule.Node) {
      const { id, body } = node as unknown as InterfaceDeclarationLike;
      if (BEHAVIOURAL_NAME.test(id.name) || !isExported(node, id.name)) return;
      if (body.body.some(isMethodLike)) return;

      for (const member of body.body) {
        if (member.type !== "TSPropertySignature" || !member.key) continue;
        check({
          key: member.key,
          name: propertyName(member.key, member.computed ?? false),
          optional: member.optional ?? false,
          defaultTag: readDefaultTag(sourceCode, member as unknown as Node),
        });
      }
    },
  };
}
