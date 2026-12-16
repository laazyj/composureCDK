import { describe, expect, it, vi } from "vitest";
import { Lazy, RemovalPolicy } from "aws-cdk-lib";
import { newStack } from "@composurecdk/cdk-testing";
import { createOidcProviderNativeBuilder } from "../src/oidc-provider-native-builder.js";

// Stands OidcProviderNative in with a stub, so the builder's own wiring is
// tested on every aws-cdk-lib the package supports, including those below
// 2.200.0 that lack the class. The tests against the real construct are in
// oidc-provider-native-builder.test.ts.
const stub = vi.hoisted(() => ({
  instances: [] as { props: unknown; applyRemovalPolicy: ReturnType<typeof vi.fn> }[],
}));

vi.mock("aws-cdk-lib/aws-iam", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  OidcProviderNative: class {
    readonly applyRemovalPolicy = vi.fn();
    constructor(
      _scope: unknown,
      _id: string,
      readonly props: unknown,
    ) {
      stub.instances.push(this);
    }
  },
}));

function build(configure: (b: ReturnType<typeof createOidcProviderNativeBuilder>) => void) {
  stub.instances.length = 0;
  const builder = createOidcProviderNativeBuilder();
  configure(builder);
  const { provider } = builder.build(newStack(), "Provider");
  expect(stub.instances).toEqual([provider]);
  return stub.instances[0];
}

describe("OidcProviderNativeBuilder, against a stand-in OidcProviderNative", () => {
  it("passes every prop but removalPolicy to the construct", () => {
    const { props } = build((b) =>
      b.url("https://oidc.example.com").clientIds(["sts.amazonaws.com"]).thumbprints(["a"]),
    );
    expect(props).toEqual({
      url: "https://oidc.example.com",
      clientIds: ["sts.amazonaws.com"],
      thumbprints: ["a"],
    });
  });

  it("applies the retain default to the construct", () => {
    const { applyRemovalPolicy } = build((b) => b.url("https://oidc.example.com"));
    expect(applyRemovalPolicy).toHaveBeenCalledExactlyOnceWith(RemovalPolicy.RETAIN);
  });

  it("applies an overriding removal policy to the construct", () => {
    const { applyRemovalPolicy } = build((b) =>
      b.url("https://oidc.example.com").removalPolicy(RemovalPolicy.DESTROY),
    );
    expect(applyRemovalPolicy).toHaveBeenCalledExactlyOnceWith(RemovalPolicy.DESTROY);
  });

  it("applies no removal policy when the default is cleared", () => {
    const { applyRemovalPolicy } = build((b) =>
      b.url("https://oidc.example.com").removalPolicy(undefined as unknown as RemovalPolicy),
    );
    expect(applyRemovalPolicy).not.toHaveBeenCalled();
  });

  it("accepts a URL that is a token, without checking it for a port", () => {
    const url = `https://${Lazy.string({ produce: () => "oidc.example.com:8443" })}`;
    const { props } = build((b) => b.url(url));
    expect(props).toEqual({ url });
  });
});
