import { describe, it, expect } from "vitest";
import { Construct, RootConstruct, type IConstruct } from "constructs";
import { at } from "../src/build-id.js";
import { compose } from "../src/compose.js";
import { type Lifecycle } from "../src/lifecycle.js";
import { scoped } from "../src/scoped.js";
import { wrap } from "../src/wrap.js";

interface Result {
  construct: IConstruct;
  wrapped?: true;
}

function resource(): Lifecycle<Result> {
  return { build: (scope, id) => ({ construct: new Construct(scope, id) }) };
}

/** A combinator built on wrap(), marking the result it returns. */
function marked(inner: Lifecycle<Result>): Lifecycle<Result> {
  return wrap(inner, (scope, id, context) => ({
    ...inner.build(scope, id, context),
    wrapped: true,
  }));
}

function buildInSystem(component: Lifecycle<Result>): Result {
  return compose({ zone: component }, { zone: [] }).build(new RootConstruct(), "App").zone;
}

describe("wrap", () => {
  it("runs the wrapper's build under the id compose derives", () => {
    const result = buildInSystem(marked(resource()));

    expect(result.construct.node.path).toBe("App--zone");
    expect(result.wrapped).toBe(true);
  });

  it.each([
    ["wrap(at(...))", () => marked(at("Zone", resource()))],
    ["at(wrap(...))", () => at("Zone", marked(resource()))],
  ])("keeps the at() pin for %s", (_, component) => {
    const result = buildInSystem(component());

    expect(result.construct.node.path).toBe("Zone");
    expect(result.wrapped).toBe(true);
  });

  it.each([
    ["wrap(at.relative(...))", () => marked(at.relative("Zone", resource()))],
    ["at.relative(wrap(...))", () => at.relative("Zone", marked(resource()))],
  ])("keeps the at.relative() pin for %s", (_, component) => {
    const result = buildInSystem(component());

    expect(result.construct.node.path).toBe("App--Zone");
    expect(result.wrapped).toBe(true);
  });

  it("still throws when the pinned component is built under another id", () => {
    expect(() => marked(at("Zone", resource())).build(new RootConstruct(), "Other")).toThrow(
      expect.objectContaining({ name: "BuildIdMismatchError", pinnedId: "Zone", buildId: "Other" }),
    );
  });

  it("does not let scoped() build past the wrapper", () => {
    const system = compose({ zone: resource() }, { zone: [] });
    const wrapped = wrap(system, (scope, id, context) => system.build(scope, id, context));

    expect(() => scoped(wrapped as typeof system)).toThrow(TypeError);
  });
});
