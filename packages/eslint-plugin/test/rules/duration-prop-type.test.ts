import { rule } from "../../src/rules/duration-prop-type.js";
import { ruleTester } from "../rule-tester.js";

const DURATION = 'import { Duration } from "aws-cdk-lib";\n';

ruleTester.run("duration-prop-type", rule, {
  valid: [
    {
      name: "a time-named prop typed Duration",
      code: `${DURATION}export interface P { timeout?: Duration; retentionPeriod: Duration }`,
    },
    {
      name: "Resolvable<Duration> is a Duration",
      code: `${DURATION}export interface P { timeout?: Resolvable<Duration> }`,
    },
    {
      name: "Duration | undefined is a Duration",
      code: `${DURATION}export interface P { ttl: Duration | undefined }`,
    },
    {
      name: "Duration through a namespace import",
      code: 'import * as cdk from "aws-cdk-lib";\nexport interface P { timeout?: cdk.Duration }',
    },
    {
      name: "Duration imported from aws-cdk-lib/core, under an alias",
      code: 'import { Duration as D } from "aws-cdk-lib/core";\nexport interface P { timeout?: D }',
    },
    {
      name: "an object-typed alarm key named after a metric is not a time (the deviation)",
      code: `
        export interface FunctionAlarmConfig {
          duration?: PercentageAlarmConfig | false;
        }
        export interface StreamAlarmConfig {
          getRecordsIteratorAgeMilliseconds?: AlarmConfig | false;
        }
      `,
    },
    {
      name: "a boolean or array cannot hold a time",
      code: "export interface P { enableTtl?: boolean; timeouts?: number[] }",
    },
    {
      name: "…PerSecond is a rate, not a time",
      code: "export interface P { requestsPerSecond?: number }",
    },
    {
      name: "awslint's suffix is case-sensitive and has no minutes or hours",
      code: "export interface P { retentionMinutes?: number; maxHours?: number; seconds?: number }",
    },
    {
      name: "an unexported interface is not public API",
      code: "interface P { timeoutSeconds?: number }",
    },
    {
      name: "L1 Cfn* types are exempt",
      code: `
        export interface CfnThingProps { timeoutSeconds?: number }
        export namespace CfnThing { export interface Config { ttl?: number } }
      `,
    },
    {
      name: "private, #private and _internal members are not public API",
      code: `
        export class C {
          private timeout = 5;
          #ttl = 5;
          _retentionPeriod = 5;
          constructor(private readonly delayDays: number) {}
        }
      `,
    },
    {
      name: "a Duration from somewhere other than aws-cdk-lib cannot hold a time",
      code: 'import { Duration } from "./local.js";\nexport interface P { timeout?: Duration }',
    },
    {
      name: "an unannotated prop with an initializer that is not a literal is not inferred",
      code: "export class C { timeout = compute(); }",
    },
  ],
  invalid: [
    {
      name: "a unit suffix on a number",
      code: "export interface P { timeoutSeconds?: number; retentionDays: number }",
      errors: [
        { messageId: "notDuration", data: { name: "timeoutSeconds" } },
        { messageId: "notDuration", data: { name: "retentionDays" } },
      ],
    },
    {
      name: "every suffix family",
      code: `
        export interface P {
          aMillis: number; aMilli: number; aMilliseconds: number; aMilliSeconds: number;
          aSec: number; aSecs: number; aSecond: number;
        }
      `,
      errors: 7,
    },
    {
      name: "every name ending, case-insensitively",
      code: `
        export interface P {
          duration: number; retentionPeriod: string; TIMEOUT: number; cacheTtl: number;
        }
      `,
      errors: ["duration", "retentionPeriod", "TIMEOUT", "cacheTtl"].map((name) => ({
        messageId: "notDuration" as const,
        data: { name },
      })),
    },
    {
      name: "Resolvable<number>, a literal type, and a union with a non-Duration arm",
      code: `
        ${DURATION}
        export interface P {
          timeout?: Resolvable<number>;
          ttl: 300;
          retentionPeriod: Duration | number;
        }
      `,
      errors: 3,
    },
    {
      name: "class fields, getters, statics and parameter properties",
      code: `
        export class C {
          readonly timeout: number = 5;
          static readonly DEFAULT_TIMEOUT = 30;
          protected ttl = "5m";
          get retentionPeriod(): number { return 1; }
          constructor(public readonly delayDays: number) {}
        }
      `,
      errors: ["timeout", "DEFAULT_TIMEOUT", "ttl", "retentionPeriod", "delayDays"].map((name) => ({
        messageId: "notDuration" as const,
        data: { name },
      })),
    },
    {
      name: "a class exported after its declaration",
      code: "class C { timeout = 5; }\nexport { C };",
      errors: [{ messageId: "notDuration", data: { name: "timeout" } }],
    },
    {
      name: "the message names the property and the fix",
      code: "export interface P { timeoutSeconds?: number }",
      errors: [
        {
          message:
            "`timeoutSeconds` is named like a time value, so type it `Duration` from " +
            "`aws-cdk-lib` (or `Resolvable<Duration>`), as CDK types its own time-valued " +
            "props. A bare number or string leaves every caller to get the unit right.",
        },
      ],
    },
  ],
});
