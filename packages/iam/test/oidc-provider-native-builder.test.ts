import { describe, expect, it } from "vitest";
import { RemovalPolicy } from "aws-cdk-lib";
import { Match } from "aws-cdk-lib/assertions";
import { buildFixture, newStack } from "@composurecdk/cdk-testing";
import {
  createOidcProviderNativeBuilder,
  oidcProviderNativeClass,
} from "../src/oidc-provider-native-builder.js";

const OIDC_RESOURCE = "AWS::IAM::OIDCProvider";
const URL = "https://token.actions.githubusercontent.com";

// OidcProviderNative postdates this package's aws-cdk-lib floor, so the tests
// that synthesise one run only where it exists. See the floor test for the
// error below it.
const hasNative = oidcProviderNativeClass() !== undefined;

const buildAndSynth = buildFixture(() => createOidcProviderNativeBuilder().url(URL), "Provider");

function buildWith(url: string | undefined) {
  const builder = createOidcProviderNativeBuilder();
  if (url !== undefined) builder.url(url);
  return () => builder.build(newStack(), "Provider");
}

describe("OidcProviderNativeBuilder", () => {
  describe.runIf(hasNative)("build", () => {
    it("declares the native resource, with no custom resource or Lambda", () => {
      const { template } = buildAndSynth();
      template.resourceCountIs(OIDC_RESOURCE, 1);
      template.resourceCountIs("Custom::AWSCDKOpenIdConnectProvider", 0);
      template.resourceCountIs("AWS::Lambda::Function", 0);
    });

    it("passes url, clientIds and thumbprints through", () => {
      const thumbprint = "a".repeat(40);
      const { template } = buildAndSynth((b) =>
        b.clientIds(["sts.amazonaws.com"]).thumbprints([thumbprint]),
      );
      template.hasResourceProperties(OIDC_RESOURCE, {
        Url: URL,
        ClientIdList: ["sts.amazonaws.com"],
        ThumbprintList: [thumbprint],
      });
    });

    it("leaves the thumbprint for IAM to fetch when none is given", () => {
      const { template } = buildAndSynth();
      template.hasResourceProperties(OIDC_RESOURCE, { ThumbprintList: Match.absent() });
    });

    it("retains the provider by default", () => {
      const { template } = buildAndSynth();
      template.hasResource(OIDC_RESOURCE, {
        DeletionPolicy: "Retain",
        UpdateReplacePolicy: "Retain",
      });
    });

    it("applies an overriding removal policy", () => {
      const { template } = buildAndSynth((b) => b.removalPolicy(RemovalPolicy.DESTROY));
      template.hasResource(OIDC_RESOURCE, {
        DeletionPolicy: "Delete",
        UpdateReplacePolicy: "Delete",
      });
    });

    it("tags the provider", () => {
      const { template } = buildAndSynth((b) => b.tag("team", "platform"));
      template.hasResourceProperties(OIDC_RESOURCE, {
        Tags: [{ Key: "team", Value: "platform" }],
      });
    });

    it("returns a provider whose ARN is the native resource's", () => {
      const { result, stack } = buildAndSynth();
      expect(stack.resolve(result.provider.oidcProviderArn)).toEqual({
        Ref: expect.stringMatching(/^Provider/) as unknown,
      });
      expect(result.provider.openIdConnectProviderArn).toBe(result.provider.oidcProviderArn);
    });
  });

  describe("validation", () => {
    it("throws when url is not configured", () => {
      expect(buildWith(undefined)).toThrow(/url\(\.\.\.\) must be called/);
    });

    it("throws when url does not begin with https://", () => {
      expect(buildWith("http://insecure.example.com")).toThrow(/must begin with "https:\/\/"/);
    });

    it("throws when url carries a port", () => {
      expect(buildWith("https://oidc.example.com:8443")).toThrow(/must not contain a port/);
    });
  });
});
