import { describe, expectTypeOf, it } from "vitest";
import { type Construct, type IConstruct } from "constructs";
import { type AfterBuildHook, type Lifecycle, type StackStrategy } from "../src/index.js";

// ADR-0025: a scope core hands a consumer to build into is the `Construct`
// class. Typed `IConstruct` it would still compile, and of these scopes
// `composurecdk/construct-ctor` checks only `Lifecycle.build`'s, so the first
// to notice would be the consumer's lint, on every construct they create in
// it. `tsc` checks these assertions, not the test run.
describe("the scopes core hands to consumers", () => {
  it("are told apart from IConstruct", () => {
    // The premise of the rest: were the two types equal here, every other
    // assertion would pass whichever one core used.
    expectTypeOf<Construct>().not.toEqualTypeOf<IConstruct>();
  });

  it("include Lifecycle.build's scope", () => {
    expectTypeOf<Parameters<Lifecycle["build"]>[0]>().toEqualTypeOf<Construct>();
  });

  it("include an AfterBuildHook's scope and component scopes", () => {
    type Hook = Parameters<AfterBuildHook<{ api: object }>>;

    expectTypeOf<Hook[0]>().toEqualTypeOf<Construct>();
    expectTypeOf<Hook[3]["api"]>().toEqualTypeOf<Construct>();
  });

  it("include the scopes StackStrategy.place receives and returns", () => {
    type Place = StackStrategy<"api">["place"];

    expectTypeOf<Parameters<Place>[0]>().toEqualTypeOf<Construct>();
    expectTypeOf<ReturnType<Place>["api"]>().toEqualTypeOf<Construct>();
  });
});
