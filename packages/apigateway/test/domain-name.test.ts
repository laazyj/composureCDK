import { describe, it, expect } from "vitest";
import {
  ApiDefinition,
  type BasePathMapping,
  EndpointType,
  MockIntegration,
  type RestApiBase,
  SecurityPolicy,
} from "aws-cdk-lib/aws-apigateway";
import type { CfnApiMapping } from "aws-cdk-lib/aws-apigatewayv2";
import { Certificate, type ICertificate } from "aws-cdk-lib/aws-certificatemanager";
import { type CfnResource, type Stack } from "aws-cdk-lib";
import { type IConstruct } from "constructs";
import { buildFixture } from "@composurecdk/cdk-testing";
import { ref } from "@composurecdk/core";
import type { RestApiBuilderPropsBase } from "../src/builder-common.js";
import { createRestApiBuilder } from "../src/rest-api-builder.js";
import { createSpecRestApiBuilder } from "../src/spec-rest-api-builder.js";

const DOMAIN = "api.example.com";
const CERT_ARN = "arn:aws:acm:us-east-1:123456789012:certificate/abc-123";

function certificate(stack: Stack): ICertificate {
  return Certificate.fromCertificateArn(stack, "Cert", CERT_ARN);
}

/** The surface both REST API builders share that these tests drive. */
interface DomainBuilder {
  domainName(options: RestApiBuilderPropsBase["domainName"]): DomainBuilder;
  endpointTypes(types: EndpointType[]): DomainBuilder;
  /** Optional: `SpecRestApiProps` has no `endpointConfiguration` at the 2.93.0 floor. */
  endpointConfiguration?(configuration: { types: EndpointType[] }): DomainBuilder;
  build(
    scope: IConstruct,
    id: string,
    context?: Record<string, object>,
  ): { api: RestApiBase; basePathMapping?: BasePathMapping | CfnApiMapping };
}

const seeded: Record<string, () => DomainBuilder> = {
  RestApiBuilder: () => createRestApiBuilder().addMethod("GET", new MockIntegration()),
  SpecRestApiBuilder: () =>
    createSpecRestApiBuilder().apiDefinition(
      ApiDefinition.fromInline({
        openapi: "3.0.2",
        info: { title: "TestApi", version: "1.0" },
        paths: {},
      }),
    ),
};

describe.each(Object.entries(seeded))("%s domainName", (_, factory) => {
  const buildAndSynth = buildFixture(factory, "TestApi");

  it("creates no domain name by default", () => {
    const { result, template } = buildAndSynth();

    template.resourceCountIs("AWS::ApiGateway::DomainName", 0);
    expect(result.api.domainName).toBeUndefined();
    expect(result.basePathMapping).toBeUndefined();
  });

  it("creates a TLS 1.2 domain with a concrete certificate, mapped to the API root", () => {
    const { result, stack, template } = buildAndSynth((b, stack) =>
      b.domainName({ domainName: DOMAIN, certificate: certificate(stack) }),
    );

    template.hasResourceProperties("AWS::ApiGateway::DomainName", {
      DomainName: DOMAIN,
      CertificateArn: CERT_ARN,
      EndpointConfiguration: { Types: ["EDGE"] },
      SecurityPolicy: "TLS_1_2",
    });
    expect(result.api.domainName).toBeDefined();
    const mapping = result.basePathMapping?.node.defaultChild as CfnResource;
    expect(Object.keys(template.findResources("AWS::ApiGateway::BasePathMapping"))).toEqual([
      stack.getLogicalId(mapping),
    ]);
  });

  it("returns the ApiGatewayV2 mapping CDK uses for a multi-level base path", () => {
    const { result, stack, template } = buildAndSynth((b, stack) =>
      b
        .endpointTypes([EndpointType.REGIONAL])
        .domainName({ domainName: DOMAIN, certificate: certificate(stack), basePath: "v1/orders" }),
    );

    expect(Object.keys(template.findResources("AWS::ApiGatewayV2::ApiMapping"))).toEqual([
      stack.getLogicalId(result.basePathMapping as CfnApiMapping),
    ]);
  });

  it("lets the user override the security policy", () => {
    const { template } = buildAndSynth((b, stack) =>
      b.domainName({
        domainName: DOMAIN,
        certificate: certificate(stack),
        securityPolicy: SecurityPolicy.TLS_1_0,
      }),
    );

    template.hasResourceProperties("AWS::ApiGateway::DomainName", {
      SecurityPolicy: "TLS_1_0",
    });
  });

  it.each([
    ["endpointTypes", (b: DomainBuilder) => b.endpointTypes([EndpointType.REGIONAL])],
    [
      "endpointConfiguration.types",
      (b: DomainBuilder) => b.endpointConfiguration?.({ types: [EndpointType.REGIONAL] }) ?? b,
    ],
  ])("defaults the endpoint type to the API's %s", (_, setApiType) => {
    const { template } = buildAndSynth((b, stack) =>
      setApiType(b).domainName({ domainName: DOMAIN, certificate: certificate(stack) }),
    );

    template.hasResourceProperties("AWS::ApiGateway::DomainName", {
      RegionalCertificateArn: CERT_ARN,
      EndpointConfiguration: { Types: ["REGIONAL"] },
    });
  });

  it.each([
    ["the default", undefined],
    ["several", [EndpointType.EDGE, EndpointType.REGIONAL]],
  ])("takes an explicit endpoint type over the API's, for %s", (_, apiTypes) => {
    const { template } = buildAndSynth((b, stack) =>
      (apiTypes ? b.endpointTypes(apiTypes) : b).domainName({
        domainName: DOMAIN,
        certificate: certificate(stack),
        endpointType: EndpointType.REGIONAL,
      }),
    );

    template.hasResourceProperties("AWS::ApiGateway::DomainName", {
      EndpointConfiguration: { Types: ["REGIONAL"] },
    });
  });

  it("throws for an API with several endpoint types and no domain endpoint type", () => {
    expect(() =>
      buildAndSynth((b, stack) =>
        b
          .endpointTypes([EndpointType.EDGE, EndpointType.REGIONAL])
          .domainName({ domainName: DOMAIN, certificate: certificate(stack) }),
      ),
    ).toThrow(/"TestApi" has endpoint types \[EDGE, REGIONAL\].*Set domainName\.endpointType/);
  });

  it.each([
    ["defaulted", undefined],
    ["set", EndpointType.REGIONAL],
  ])("throws for a private API, with the domain endpoint type %s", (_, endpointType) => {
    expect(() =>
      buildAndSynth((b, stack) =>
        b
          .endpointTypes([EndpointType.PRIVATE])
          .domainName({ domainName: DOMAIN, certificate: certificate(stack), endpointType }),
      ),
    ).toThrow(/"TestApi" is a private API/);
  });

  it("resolves a certificate ref against the build context", () => {
    // Filled in once the stack exists; read when the builder resolves the ref.
    const dns: { certificate?: ICertificate } = {};
    const { template } = buildAndSynth(
      (b, stack) => {
        dns.certificate = certificate(stack);
        b.domainName({
          domainName: DOMAIN,
          certificate: ref("dns", (r: { certificate?: ICertificate }) => {
            if (r.certificate === undefined) throw new Error("no certificate");
            return r.certificate;
          }),
        });
      },
      { context: { dns } },
    );

    template.hasResourceProperties("AWS::ApiGateway::DomainName", {
      DomainName: DOMAIN,
      CertificateArn: CERT_ARN,
    });
  });

  it("throws when the certificate ref's component is missing from the context", () => {
    expect(() =>
      buildAndSynth((b) =>
        b.domainName({
          domainName: DOMAIN,
          certificate: ref("dns", (r: { certificate: ICertificate }) => r.certificate),
        }),
      ),
    ).toThrow(/dns/);
  });
});
