import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { Duration, type Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { type Function as LambdaFunction, Runtime, Tracing } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction, type NodejsFunctionProps } from "aws-cdk-lib/aws-lambda-nodejs";
import { Queue } from "aws-cdk-lib/aws-sqs";
import { buildFixture, newStack, stagedBundles } from "@composurecdk/cdk-testing";
import { compose, ref } from "@composurecdk/core";
import { assertCopyPreservesState } from "@composurecdk/core/testing";
import { createServiceRoleBuilder } from "@composurecdk/iam";
import { sqsEventSource } from "../src/event-sources/sqs-event-source.js";
import { functionGrants } from "../src/grants.js";
import {
  createNodejsFunctionBuilder,
  type NodejsFunctionBuilderProps,
  type NodejsFunctionBuilderResult,
} from "../src/nodejs-function-builder.js";
import { MARKER } from "./fixtures/nodejs/handler.js";

const fixture = (file: string): string =>
  fileURLToPath(new URL(`./fixtures/nodejs/${file}`, import.meta.url));

const HANDLER_ENTRY = fixture("handler.ts");
const SDK_HANDLER_ENTRY = fixture("sdk-handler.mjs");
const SDK_STUB_TSCONFIG = fixture("tsconfig.sdk-stub.json");
/** The string `fixtures/nodejs/sdk-stub.mjs` exports — untyped, so not imported. */
const SDK_MARKER = "bundled-aws-sdk-stub";

/**
 * Turns bundling off for a stack, as `cdk deploy --exclusively` does for the
 * stacks it skips: CDK stages a placeholder asset instead of running esbuild.
 * For the tests that never read a bundle, which saves an esbuild run each.
 */
const skipBundling = (stack: Stack): void => {
  stack.node.setContext("aws:cdk:bundling-stacks", []);
};

const unbundledStack = (): Stack => {
  const stack = newStack();
  skipBundling(stack);
  return stack;
};

const nodejsHandler = () =>
  createNodejsFunctionBuilder().entry(HANDLER_ENTRY).runtime(Runtime.NODEJS_22_X);

const buildAndSynth = buildFixture(nodejsHandler, "TestFunction", {
  seed: (_builder, stack) => {
    skipBundling(stack);
  },
});

const buildAndBundle = buildFixture(nodejsHandler, "TestFunction");

const sdkHandler = () =>
  createNodejsFunctionBuilder()
    .entry(SDK_HANDLER_ENTRY)
    .runtime(Runtime.NODEJS_22_X)
    .bundling({ tsconfig: SDK_STUB_TSCONFIG });

const buildSdkHandler = buildFixture(sdkHandler, "SdkFunction");

describe("NodejsFunctionBuilder", () => {
  describe("props", () => {
    it("accept everything CDK's own NodejsFunctionProps accepts, but code (type-level guard)", () => {
      // A re-declared prop must accept everything CDK's own prop accepts
      // (ADR-0018). `code` is left out on purpose: it switches bundling off.
      // A `tsc`-only assertion — vitest does not typecheck.
      const _props: NodejsFunctionBuilderProps = undefined as unknown as Omit<
        NodejsFunctionProps,
        "code"
      >;
    });
  });

  describe("build", () => {
    it("builds a NodejsFunction", () => {
      const { result } = buildAndSynth();

      expect(result.function).toBeInstanceOf(NodejsFunction);
    });

    it("bundles the entry file into an asset", () => {
      const { stack, template } = buildAndBundle();

      template.hasResourceProperties("AWS::Lambda::Function", {
        Runtime: "nodejs22.x",
        Handler: "index.handler",
        Code: { S3Bucket: Match.anyValue(), S3Key: Match.anyValue() },
      });
      expect(stagedBundles(stack).some((code) => code.includes(MARKER))).toBe(true);
    });

    it("throws when .entry() is missing, rather than deriving it from this library", () => {
      expect(() =>
        createNodejsFunctionBuilder().runtime(Runtime.NODEJS_22_X).build(newStack(), "Fn"),
      ).toThrow(/NodejsFunctionBuilder "Fn": \.entry\(\) is required/);
    });

    it("throws when .runtime() is missing, rather than taking CDK's flag-dependent default", () => {
      expect(() =>
        createNodejsFunctionBuilder().entry(HANDLER_ENTRY).build(newStack(), "Fn"),
      ).toThrow(/NodejsFunctionBuilder "Fn": \.runtime\(\) is required/);
    });
  });

  describe("defaults", () => {
    it("applies the FunctionBuilder defaults: X-Ray tracing and JSON logs", () => {
      const { template } = buildAndSynth();

      template.hasResourceProperties("AWS::Lambda::Function", {
        TracingConfig: { Mode: "Active" },
        LoggingConfig: Match.objectLike({ LogFormat: "JSON" }),
      });
    });

    it("bundles the AWS SDK instead of taking the runtime's copy", () => {
      const { stack } = buildSdkHandler();

      const code = stagedBundles(stack).join("\n");
      expect(code).toContain(SDK_MARKER);
      expect(code).not.toContain("@aws-sdk/client-fixture");
    });

    it("leaves the AWS SDK to the runtime when bundleAwsSDK is turned off", () => {
      const { stack } = buildSdkHandler((b) =>
        b.bundling({ tsconfig: SDK_STUB_TSCONFIG, bundleAwsSDK: false }),
      );

      const code = stagedBundles(stack).join("\n");
      expect(code).toContain("@aws-sdk/client-fixture");
      expect(code).not.toContain(SDK_MARKER);
    });

    it("merges bundling per key, so setting one option keeps the defaults", () => {
      const { stack } = buildSdkHandler((b) =>
        b.bundling({ tsconfig: SDK_STUB_TSCONFIG, minify: true }),
      );

      expect(stagedBundles(stack).join("\n")).toContain(SDK_MARKER);
    });

    it("lets the user override a FunctionBuilder default", () => {
      const { template } = buildAndSynth((b) => b.tracing(Tracing.PASS_THROUGH));

      template.hasResourceProperties("AWS::Lambda::Function", {
        TracingConfig: { Mode: "PassThrough" },
      });
    });
  });

  // The rest of the builder is FunctionBuilder's, unchanged; its own suite
  // covers it in depth. These check that each part reaches a NodejsFunction.
  describe("shared FunctionBuilder behaviour", () => {
    it("creates the managed log group and a LogsWriter policy scoped to it", () => {
      const { result, template } = buildAndSynth();

      expect(result.logGroup).toBeDefined();
      template.resourceCountIs("AWS::Logs::LogGroup", 1);
      template.hasResourceProperties("AWS::IAM::Role", {
        Policies: [Match.objectLike({ PolicyName: "LogsWriter" })],
      });
    });

    it("creates the recommended alarms", () => {
      const { result } = buildAndSynth((b) => b.timeout(Duration.seconds(10)));

      expect(result.alarms.errors).toBeDefined();
      expect(result.alarms.duration).toBeDefined();
    });

    it("names itself in the role-seam error", () => {
      expect(() =>
        buildAndSynth((b, stack) =>
          b
            .role(new Role(stack, "R", { assumedBy: new ServicePrincipal("lambda.amazonaws.com") }))
            .useCdkAutoRole(),
        ),
      ).toThrow(/NodejsFunctionBuilder "TestFunction": \.role\(\), \.configureRole\(\)/);
    });

    it("names itself in the duplicate event-source error", () => {
      const queue = new Queue(newStack(), "Orders");
      const builder = nodejsHandler().addEventSource("orders", sqsEventSource(queue));

      expect(() => builder.addEventSource("orders", sqsEventSource(queue))).toThrow(
        /NodejsFunctionBuilder\.addEventSource: duplicate key "orders"/,
      );
    });

    it("attaches event sources", () => {
      const { result, template } = buildAndSynth((b, stack) =>
        b.addEventSource("orders", sqsEventSource(new Queue(stack, "Orders"))),
      );

      expect(Object.keys(result.eventSources)).toEqual(["orders"]);
      template.resourceCountIs("AWS::Lambda::EventSourceMapping", 1);
    });

    it("invokes the function on deploy", () => {
      const { result } = buildAndSynth((b) => b.invokeOnDeploy());

      expect(result.deploymentTrigger).toBeDefined();
    });

    it("goes wherever an IFunction does, through a ref in compose", () => {
      const stack = unbundledStack();
      compose(
        {
          handler: nodejsHandler(),
          caller: createServiceRoleBuilder("apigateway.amazonaws.com").grant(
            functionGrants.invoke(ref("handler", (r: NodejsFunctionBuilderResult) => r.function)),
          ),
        },
        { handler: [], caller: ["handler"] },
      ).build(stack, "System");

      Template.fromStack(stack).hasResourceProperties("AWS::IAM::Policy", {
        PolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([Match.objectLike({ Action: "lambda:InvokeFunction" })]),
        }),
      });
    });
  });

  describe("[COPY_STATE]", () => {
    it("keeps building a NodejsFunction after .copy()", () => {
      const copy = nodejsHandler().copy();

      expect(copy.build(unbundledStack(), "Fn").function).toBeInstanceOf(NodejsFunction);
    });

    it("preserves #customAlarms across .copy()", () => {
      const errorMetric = (fn: LambdaFunction) => fn.metricErrors({ period: Duration.minutes(5) });

      assertCopyPreservesState({
        factory: nodejsHandler,
        configure: (b) => {
          b.addAlarm("firstCustom", (a) => a.metric(errorMetric).threshold(1).greaterThanOrEqual());
        },
        mutate: (b) => {
          b.addAlarm("secondCustom", (a) =>
            a.metric(errorMetric).threshold(5).greaterThanOrEqual(),
          );
        },
        build: (b) => b.build(unbundledStack(), "Function"),
        inspect: (r) => Object.keys(r.alarms).sort(),
      });
    });
  });
});
