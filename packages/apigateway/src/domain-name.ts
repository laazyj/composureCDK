import { CfnResource } from "aws-cdk-lib";
import {
  type BasePathMapping,
  CfnBasePathMapping,
  type DomainNameOptions,
  type RestApiBase,
} from "aws-cdk-lib/aws-apigateway";
import { CfnApiMapping } from "aws-cdk-lib/aws-apigatewayv2";
import { resolve } from "@composurecdk/core";
import type { RestApiBuilderPropsBase } from "./builder-common.js";
import { DOMAIN_NAME_DEFAULTS } from "./defaults.js";

/**
 * Resolves a builder's `domainName` for CDK: the certificate against the
 * build context, with {@link DOMAIN_NAME_DEFAULTS} under the user's options.
 * The defaults are the same for both builders, so they are not a parameter.
 */
export function resolveDomainName(
  domainName: RestApiBuilderPropsBase["domainName"],
  context: Record<string, object> | undefined,
): DomainNameOptions | undefined {
  if (domainName === undefined) return undefined;
  return {
    ...DOMAIN_NAME_DEFAULTS,
    ...domainName,
    certificate: resolve(domainName.certificate, context),
  };
}

const MAPPING_TYPES = new Set([
  CfnBasePathMapping.CFN_RESOURCE_TYPE_NAME,
  CfnApiMapping.CFN_RESOURCE_TYPE_NAME,
]);

/**
 * The mapping CDK creates under the API's custom domain and does not return:
 * a `BasePathMapping`, or a bare `CfnApiMapping` for a multi-level `basePath`.
 * Matched by L1 type, not `instanceof`: see ADR-0007/ADR-0011.
 */
export function findBasePathMapping(api: RestApiBase): BasePathMapping | CfnApiMapping | undefined {
  return api.domainName?.node.children.find((child) => {
    const cfn = child.node.defaultChild ?? child;
    return CfnResource.isCfnResource(cfn) && MAPPING_TYPES.has(cfn.cfnResourceType);
  }) as BasePathMapping | CfnApiMapping | undefined;
}
