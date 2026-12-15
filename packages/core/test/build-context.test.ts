import { describe, it, expect, vi } from "vitest";
import { Construct, RootConstruct } from "constructs";
import { resolveFrom } from "../src/build-context.js";
import { compose } from "../src/compose.js";
import { type Lifecycle } from "../src/lifecycle.js";
import { ref } from "../src/ref.js";
import { scoped } from "../src/scoped.js";

interface Built {
  readonly construct: Construct;
}

/** A component that creates one construct, as every real builder does. */
function resource(): Lifecycle<Built> {
  return { build: (scope, id) => ({ construct: new Construct(scope, id) }) };
}

const constructOf = (key: string) => ref(key, (r: Built) => r.construct);

describe("resolveFrom", () => {
  it("returns a concrete value as it is, with no system built", () => {
    const root = new RootConstruct();
    const value = { name: "concrete" };

    expect(resolveFrom(root, value)).toBe(value);
  });

  it("resolves a ref against the system built into the construct or a construct above it", () => {
    const root = new RootConstruct();
    const stack = new Construct(root, "Stack");
    const built = compose({ alerts: resource() }, { alerts: [] }).build(stack, "App");
    const alarm = new Construct(new Construct(stack, "Service"), "Alarm");

    expect(resolveFrom(alarm, constructOf("alerts"))).toBe(built.alerts.construct);
    expect(resolveFrom(stack, constructOf("alerts"))).toBe(built.alerts.construct);
  });

  it("resolves from a scope a component was routed to, outside the scope the system built into", () => {
    const root = new RootConstruct();
    const system = new Construct(root, "System");
    const elsewhere = new Construct(root, "Elsewhere");
    const built = scoped(
      compose({ alerts: resource(), api: resource() }, { alerts: [], api: [] }).withStacks({
        alerts: system,
        api: elsewhere,
      }),
    ).build(system, "Sys");
    const alarm = new Construct(built.api.construct, "Alarm");

    expect(resolveFrom(alarm, constructOf("alerts"))).toBe(built.alerts.construct);
    expect(() => resolveFrom(root, constructOf("alerts"))).toThrow(/no composed system/);
  });

  it("lets a nearer system's component shadow a farther one's with the same key", () => {
    const root = new RootConstruct();
    const built = compose(
      {
        alerts: resource(),
        inner: scoped(compose({ alerts: resource() }, { alerts: [] })),
      },
      { alerts: [], inner: [] },
    ).build(root, "App");
    const innerAlarm = new Construct(built.inner.alerts.construct, "Alarm");
    const outerAlarm = new Construct(built.alerts.construct, "Alarm");

    expect(resolveFrom(innerAlarm, constructOf("alerts"))).toBe(built.inner.alerts.construct);
    expect(resolveFrom(outerAlarm, constructOf("alerts"))).toBe(built.alerts.construct);
  });

  it("throws for a key two systems built into the same construct, and resolves the others", () => {
    const root = new RootConstruct();
    const first = compose({ alerts: resource(), site: resource() }, { alerts: [], site: [] }).build(
      root,
      "First",
    );
    compose({ alerts: resource() }, { alerts: [] }).build(root, "Second");

    expect(() => resolveFrom(root, constructOf("alerts"))).toThrow(
      /Component "alerts" is ambiguous at the root: 2 composed systems/,
    );
    expect(resolveFrom(root, constructOf("site"))).toBe(first.site.construct);
  });

  it("throws when no system was built into the construct or above it", () => {
    const root = new RootConstruct();
    const orphan = new Construct(root, "Orphan");

    expect(() => resolveFrom(orphan, constructOf("alerts"))).toThrow(
      "Cannot resolve a ref from Orphan: no composed system was built into it or into a construct above it.",
    );
  });

  it("names the components it can see when the ref's component is not among them", () => {
    const root = new RootConstruct();
    compose({ site: resource(), queue: resource() }, { site: [], queue: [] }).build(root, "App");

    expect(() => resolveFrom(root, constructOf("alerts"))).toThrow(
      'Cannot resolve a ref from the root: no system built into it or above it has a component "alerts". ' +
        "From here, a ref can name: site, queue.",
    );
  });

  it("lets an error from the ref's own transform through unchanged", () => {
    const root = new RootConstruct();
    compose({ alerts: resource() }, { alerts: [] }).build(root, "App");
    const failing = ref("alerts", (): Built => {
      throw new Error("transform failed");
    });

    expect(() => resolveFrom(root, failing)).toThrow(/^transform failed$/);
  });

  it("throws for a key a nested system shares with its parent, when it is not scoped()", () => {
    const root = new RootConstruct();
    compose(
      { alerts: resource(), inner: compose({ alerts: resource() }, { alerts: [] }) },
      { alerts: [], inner: [] },
    ).build(root, "App");

    expect(() => resolveFrom(root, constructOf("alerts"))).toThrow(
      /Component "alerts" is ambiguous at the root.*Build one of them with scoped\(\)/,
    );
  });

  it("sees a system built after an earlier resolve", () => {
    const root = new RootConstruct();
    const stack = new Construct(root, "Stack");
    const outer = compose({ alerts: resource() }, { alerts: [] }).build(root, "App");
    expect(resolveFrom(stack, constructOf("alerts"))).toBe(outer.alerts.construct);

    const inner = compose({ alerts: resource() }, { alerts: [] }).build(stack, "Inner");

    expect(resolveFrom(stack, constructOf("alerts"))).toBe(inner.alerts.construct);
  });

  it("resolves a ref once for every construct that sees the same results", () => {
    const root = new RootConstruct();
    compose({ alerts: resource() }, { alerts: [] }).build(root, "App");
    const transform = vi.fn((r: Built) => ({ target: r.construct }));
    const action = ref("alerts", transform);

    const first = resolveFrom(new Construct(root, "One"), action);
    const second = resolveFrom(new Construct(new Construct(root, "Two"), "Alarm"), action);

    expect(second).toBe(first);
    expect(transform).toHaveBeenCalledOnce();
  });

  it("finds a system built by another copy of the module", async () => {
    const root = new RootConstruct();
    const built = compose({ alerts: resource() }, { alerts: [] }).build(root, "App");
    vi.resetModules();
    const copy = await import("../src/build-context.js");

    expect(copy.resolveFrom).not.toBe(resolveFrom);
    expect(copy.resolveFrom(root, constructOf("alerts"))).toBe(built.alerts.construct);
  });
});
