import { type RemovalPolicy, Token } from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import type { IOpenIdConnectProvider } from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";
import type { Lifecycle } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import { OIDC_PROVIDER_NATIVE_DEFAULTS } from "./oidc-provider-native-defaults.js";
import { requireIssuerUrl } from "./oidc-issuer-url.js";

/**
 * Configuration properties for the
 * {@link createOidcProviderNativeBuilder | native OIDC provider builder}.
 *
 * Declared here rather than aliased from CDK's `OidcProviderNativeProps`:
 * `OidcProviderNative` arrived in `aws-cdk-lib` 2.200.0, above this package's
 * floor, so its types cannot be named. The fields mirror the
 * `AWS::IAM::OIDCProvider` resource. CDK's `oidcProviderName` is left out: the
 * resource has no name, and the issuer URL alone identifies the provider.
 */
export interface OidcProviderNativeBuilderProps {
  /**
   * The issuer URL, the `iss` claim of the provider's ID tokens. It must
   * begin with `https://` and may not carry a port. Only one provider may
   * exist per URL in an account.
   *
   * @default - none; `build()` throws without one
   */
  url?: string;

  /**
   * The client IDs (audiences) the provider accepts, up to 100.
   *
   * @default - no client IDs
   */
  clientIds?: string[];

  /**
   * Server-certificate thumbprints for the issuer, up to five.
   *
   * @default - IAM retrieves the issuer's top intermediate CA thumbprint itself
   */
  thumbprints?: string[];

  /**
   * What happens to the provider when it is removed from the stack.
   *
   * @default RemovalPolicy.RETAIN - see {@link OIDC_PROVIDER_NATIVE_DEFAULTS}
   */
  removalPolicy?: RemovalPolicy;
}

/**
 * The build output of an {@link IOidcProviderNativeBuilder}.
 */
export interface OidcProviderNativeBuilderResult {
  /**
   * The `OidcProviderNative` construct created by the builder.
   *
   * Typed structurally, because the class postdates this package's
   * `aws-cdk-lib` floor. It is accepted wherever an
   * {@link IOpenIdConnectProvider} is, including {@link openIdConnectPrincipal}
   * and `githubActions.principal()`.
   */
  provider: IOpenIdConnectProvider & {
    /** The ARN of the provider. */
    readonly oidcProviderArn: string;
    /** The issuer of the provider: its URL without `https://`. */
    readonly oidcProviderIssuer: string;
  };
}

/**
 * A fluent builder for an IAM OIDC identity provider declared as the native
 * `AWS::IAM::OIDCProvider` resource.
 *
 * Wraps CDK's `OidcProviderNative`. Unlike
 * {@link createOpenIdConnectProviderBuilder}, which wraps the custom-resource
 * `OpenIdConnectProvider`, it puts no Lambda, role or log group in the stack,
 * needs no thumbprint, and takes tags. Prefer it for a new provider.
 *
 * Retained by default; see {@link OIDC_PROVIDER_NATIVE_DEFAULTS}.
 *
 * Requires `aws-cdk-lib` 2.200.0 or later; `build()` throws below that.
 *
 * @see https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_create_oidc.html
 *
 * @example
 * ```ts
 * compose(
 *   {
 *     oidc: createOidcProviderNativeBuilder()
 *       .url("https://oidc.example.com")
 *       .clientIds(["sts.amazonaws.com"]),
 *     // ...components that use it, through ref("oidc", ...)
 *   },
 *   { oidc: [] },
 * );
 * ```
 */
export type IOidcProviderNativeBuilder = ITaggedBuilder<
  OidcProviderNativeBuilderProps,
  OidcProviderNativeBuilder
>;

type NativeProviderConstructor = new (
  scope: Construct,
  id: string,
  props: Omit<OidcProviderNativeBuilderProps, "removalPolicy"> & { url: string },
) => OidcProviderNativeBuilderResult["provider"];

/** The `aws-iam` namespace, with the export that may be missing from it. */
interface IamNamespace {
  OidcProviderNative?: NativeProviderConstructor;
}

/**
 * CDK's `OidcProviderNative` class, or `undefined` on an `aws-cdk-lib` older
 * than 2.200.0. Read off the namespace, inside the guard that
 * `no-cdk-api-above-floor` looks for, rather than imported by name: a missing
 * named export fails ESM linking, which would break the whole package.
 *
 * @internal
 */
export function oidcProviderNativeClass(): NativeProviderConstructor | undefined {
  return typeof (iam as IamNamespace).OidcProviderNative === "function"
    ? (iam as IamNamespace).OidcProviderNative
    : undefined;
}

class OidcProviderNativeBuilder implements Lifecycle<OidcProviderNativeBuilderResult> {
  props: Partial<OidcProviderNativeBuilderProps> = {};

  build(scope: Construct, id: string): OidcProviderNativeBuilderResult {
    const {
      url: rawUrl,
      removalPolicy,
      ...rest
    } = { ...OIDC_PROVIDER_NATIVE_DEFAULTS, ...this.props };

    const url = requireIssuerUrl("OidcProviderNativeBuilder", id, rawUrl);

    const host = url.slice("https://".length).split(/[/?#]/, 1)[0];
    if (!Token.isUnresolved(url) && host.includes(":")) {
      throw new Error(
        `OidcProviderNativeBuilder "${id}": url must not contain a port (got "${url}"). ` +
          `IAM rejects an issuer URL with one.`,
      );
    }

    const OidcProviderNative = oidcProviderNativeClass();
    if (!OidcProviderNative) {
      throw new Error(
        `OidcProviderNativeBuilder "${id}": OidcProviderNative needs aws-cdk-lib 2.200.0 ` +
          `or later. Upgrade aws-cdk-lib, or use createOpenIdConnectProviderBuilder().`,
      );
    }

    const provider = new OidcProviderNative(scope, id, {
      ...rest,
      url,
    });
    // Applied to the construct, not passed as a prop: the prop arrived in
    // 2.237.0, and below that CDK ignores it without a warning.
    if (removalPolicy) provider.applyRemovalPolicy(removalPolicy);
    return { provider };
  }
}

/**
 * Creates a new {@link IOidcProviderNativeBuilder} for an IAM OIDC identity
 * provider declared as the native `AWS::IAM::OIDCProvider` resource.
 *
 * @returns A fluent builder for a native OIDC identity provider.
 */
export function createOidcProviderNativeBuilder(): IOidcProviderNativeBuilder {
  return taggedBuilder<OidcProviderNativeBuilderProps, OidcProviderNativeBuilder>(
    OidcProviderNativeBuilder,
  );
}
