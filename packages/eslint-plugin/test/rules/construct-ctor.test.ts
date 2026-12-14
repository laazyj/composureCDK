import { rule } from "../../src/rules/construct-ctor.js";
import { ruleTester } from "../rule-tester.js";

ruleTester.run("construct-ctor", rule, {
  valid: [
    {
      name: "a builder's build takes Construct",
      code: `
        class TopicBuilder implements Lifecycle<Topic> {
          build(scope: Construct, id: string, context?: BuildContext): Topic {}
        }
      `,
    },
    {
      name: "a qualified constructs.Construct",
      code: `class B { build(scope: constructs.Construct, id: string) {} }`,
    },
    {
      name: "parameter names are not checked",
      code: `class B { build(_parent: Construct, _name: string) {} }`,
    },
    {
      name: "an object-literal build left to its contextual type",
      code: `const lifecycle: Lifecycle<T> = { build: (scope, id) => make(scope, id) };`,
    },
    {
      name: "a build() with no parameters, such as a statement builder's",
      code: `class StatementBuilder { build(): PolicyStatement {} }`,
    },
    {
      name: "a build taking one parameter that is not a scope",
      code: `function f(args: { build: (builder: B) => R }) {}`,
    },
    {
      name: "a build whose second parameter is not an id",
      code: `class Report { build(rows: Row[], options: Options) {} }`,
    },
    {
      name: "a build whose id is a rest parameter",
      code: `class B { build(scope: IConstruct, ...rest: string[]) {} }`,
    },
    {
      name: "a construct's constructor takes Construct and string",
      code: `
        class Capture extends Construct {
          constructor(scope: Construct, id: string, props?: CaptureProps) { super(scope, id); }
        }
      `,
    },
    {
      name: "an abstract construct is skipped, as awslint skips it",
      code: `
        abstract class Base extends Construct {
          constructor(scope: IConstruct, id: string) { super(scope, id); }
        }
      `,
    },
    {
      name: "a class that does not extend Construct directly",
      code: `
        class AppStack extends Stack {
          constructor(scope: App, id: string) { super(scope, id); }
        }
      `,
    },
  ],
  invalid: [
    {
      name: "a builder's build takes IConstruct",
      code: `class B { build(scope: IConstruct, id: string): T {} }`,
      errors: [{ messageId: "buildScope", data: { type: "IConstruct" } }],
    },
    {
      name: "a build narrowed to Stack",
      code: `class B { build(scope: Stack, id: string) {} }`,
      errors: [{ messageId: "buildScope", data: { type: "Stack" } }],
    },
    {
      name: "a build widened to unknown",
      code: `const l = { build: (_scope: unknown, _id: string) => ({}) };`,
      errors: [{ messageId: "buildScope", data: { type: "unknown" } }],
    },
    {
      name: "an object method build with an unannotated id",
      code: `const l = { build(scope: IConstruct, id) { return {}; } };`,
      errors: [{ messageId: "buildScope" }],
    },
    {
      name: "an overloaded build",
      code: `class B { build(scope: IConstruct, id: string): T; build(scope: Construct, id: string): T {} }`,
      errors: [{ messageId: "buildScope" }],
    },
    {
      name: "a build declared in an interface",
      code: `interface L { build(scope: IConstruct, id: string): T; }`,
      errors: [{ messageId: "buildScope" }],
    },
    {
      name: "a build declared as a function-typed property",
      code: `type L = { build: (scope: IConstruct, id: string) => T };`,
      errors: [{ messageId: "buildScope" }],
    },
    {
      name: "a build assigned to a class field",
      code: `class B { build = (scope: IConstruct, id: string) => ({}); }`,
      errors: [{ messageId: "buildScope" }],
    },
    {
      name: "an abstract build",
      code: `abstract class B { abstract build(scope: IConstruct, id: string): T; }`,
      errors: [{ messageId: "buildScope" }],
    },
    {
      name: "a construct's constructor takes IConstruct",
      code: `
        class Capture extends Construct {
          constructor(scope: IConstruct, id: string) { super(scope, id); }
        }
      `,
      errors: [{ messageId: "ctorScope", data: { type: "IConstruct" } }],
    },
    {
      name: "a constructs.Construct subclass takes a non-string id",
      code: `
        const C = class extends constructs.Construct {
          constructor(scope: Construct, id: number) { super(scope, String(id)); }
        };
      `,
      errors: [{ messageId: "ctorId", data: { type: "number" } }],
    },
  ],
});
