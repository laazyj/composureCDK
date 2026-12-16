import { RemovalPolicy } from "aws-cdk-lib";
import type { OidcProviderNativeBuilderProps } from "./oidc-provider-native-builder.js";

/**
 * Defaults applied to every provider built with
 * {@link createOidcProviderNativeBuilder}. Each can be overridden through the
 * builder's fluent API.
 */
export const OIDC_PROVIDER_NATIVE_DEFAULTS: Partial<OidcProviderNativeBuilderProps> = {
  /**
   * Retain the provider when it leaves the stack. It is an account singleton
   * that every role federated with the issuer depends on, so deleting it with
   * the stack that happened to declare it locks out every such role. CDK's own
   * default is `DESTROY`.
   *
   * The cost: a retained provider keeps its URL, so redeploying a destroyed
   * stack fails with `EntityAlreadyExists` until the provider is imported or
   * deleted by hand. Set `RemovalPolicy.DESTROY` for a short-lived stack.
   *
   * @see https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_oidc.html
   */
  removalPolicy: RemovalPolicy.RETAIN,
};
