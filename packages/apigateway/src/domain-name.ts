import { CfnResource } from "aws-cdk-lib";
import {
  type BasePathMapping,
  CfnBasePathMapping,
  type DomainNameOptions,
  EndpointType,
  type RestApiBase,
  type RestApiProps,
} from "aws-cdk-lib/aws-apigateway";
import { CfnApiMapping } from "aws-cdk-lib/aws-apigatewayv2";
import { resolve } from "@composurecdk/core";
import type { RestApiBuilderPropsBase } from "./builder-common.js";
import { DOMAIN_NAME_DEFAULTS } from "./defaults.js";

/**
 * The props a REST API's endpoint type is read from. Picked from
 * `RestApiProps`: `RestApiBaseProps` only gained `endpointConfiguration` after
 * this package's aws-cdk-lib floor, and an older `SpecRestApiProps` lacks it.
 */
type ApiEndpointProps = Pick<RestApiProps, "endpointTypes" | "endpointConfiguration">;

/**
 * Resolves a builder's `domainName` for CDK: the certificate against the
 * build context, and {@link DOMAIN_NAME_DEFAULTS} and the API's endpoint type
 * under the user's options. The defaults are the same for both builders, so
 * they are not a parameter.
 *
 * @param owner - Names the builder in an error, as `RestApiBuilder "id"`.
 */
export function resolveDomainName(
  domainName: RestApiBuilderPropsBase["domainName"],
  api: ApiEndpointProps,
  context: Record<string, object> | undefined,
  owner: string,
): DomainNameOptions | undefined {
  if (domainName === undefined) return undefined;
  return {
    ...DOMAIN_NAME_DEFAULTS,
    ...domainName,
    endpointType: domainEndpointType(domainName.endpointType, api, owner),
    certificate: resolve(domainName.certificate, context),
  };
}

/**
 * The custom domain's endpoint type: the user's, or else the API's own, read
 * as CDK reads it, `EDGE` when neither prop is set. CDK would default the
 * domain to `REGIONAL` whatever the API is.
 */
function domainEndpointType(
  explicit: EndpointType | undefined,
  api: ApiEndpointProps,
  owner: string,
): EndpointType {
  const apiTypes = api.endpointConfiguration?.types ?? api.endpointTypes ?? [EndpointType.EDGE];
  if (apiTypes.length === 1 && apiTypes[0] === EndpointType.PRIVATE) {
    throw new Error(
      `${owner} is a private API, and API Gateway does not map a private API to the ` +
        `public custom domain domainName() creates. Remove domainName, and create a ` +
        `private custom domain name for the API yourself.`,
    );
  }
  if (explicit !== undefined) return explicit;
  if (apiTypes.length !== 1) {
    throw new Error(
      `${owner} has endpoint types [${apiTypes.join(", ")}], so its custom domain's ` +
        `cannot default to the API's. Set domainName.endpointType.`,
    );
  }
  return apiTypes[0];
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
