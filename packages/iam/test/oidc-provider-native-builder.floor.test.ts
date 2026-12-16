import { describe, expect, it, vi } from "vitest";
import { newStack } from "@composurecdk/cdk-testing";
import { createOidcProviderNativeBuilder } from "../src/oidc-provider-native-builder.js";

// Stands in for an aws-cdk-lib release below 2.200.0, which has no
// OidcProviderNative: the package must still load, and the builder must say
// what is missing rather than fail with a TypeError. The export is set to
// undefined rather than dropped, because vitest throws on reading an export a
// mock lacks; the builder's typeof check treats the two alike.
vi.mock("aws-cdk-lib/aws-iam", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  OidcProviderNative: undefined,
}));

describe("OidcProviderNativeBuilder below aws-cdk-lib 2.200.0", () => {
  it("throws naming the release that introduced OidcProviderNative", () => {
    const builder = createOidcProviderNativeBuilder().url("https://oidc.example.com");
    expect(() => builder.build(newStack(), "Provider")).toThrow(
      /needs aws-cdk-lib 2\.200\.0 or later/,
    );
  });
});
