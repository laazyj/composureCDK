import { rule } from "../../src/rules/duration-prop-name.js";
import { ruleTester } from "../rule-tester.js";

const DURATION = 'import { Duration } from "aws-cdk-lib";\n';

ruleTester.run("duration-prop-name", rule, {
  valid: [
    {
      name: "a Duration named without a unit",
      code: `${DURATION}export interface P { timeout?: Duration; retention?: Resolvable<Duration> }`,
    },
    {
      name: "an ending such as Period or Timeout is not a unit suffix",
      code: "export interface P { retentionPeriod?: number; idleTimeout?: number }",
    },
    {
      name: "an object-typed alarm key named after a metric is not a time (the deviation)",
      code: "export interface StreamAlarmConfig { getRecordsIteratorAgeMilliseconds?: AlarmConfig | false }",
    },
    {
      name: "…PerSecond is a rate, not a time",
      code: "export interface P { requestsPerSecond?: number }",
    },
    {
      name: "L1 Cfn* types are exempt",
      code: "export interface CfnThingProps { timeoutSeconds?: number }",
    },
    {
      name: "an unexported interface is not public API",
      code: "interface P { retentionDays?: number }",
    },
  ],
  invalid: [
    {
      name: "suggests the name without the suffix",
      code: "export interface P { timeoutSeconds?: number }",
      errors: [
        {
          message:
            "`timeoutSeconds` ends in a time-unit suffix. Type it `Duration` from `aws-cdk-lib`, " +
            'which carries its own unit, and drop the suffix (suggested name: "timeout").',
        },
      ],
    },
    {
      name: "every suffix family",
      code: `
        export interface P {
          retentionDays: number; aMillis: number; aMilli: number; aMilliseconds: number;
          aMilliSeconds: number; aSec: number; aSecs: number; aSecond: number;
        }
      `,
      errors: [
        ["retentionDays", "retention"],
        ["aMillis", "a"],
        ["aMilli", "a"],
        ["aMilliseconds", "a"],
        ["aMilliSeconds", "a"],
        ["aSec", "a"],
        ["aSecs", "a"],
        ["aSecond", "a"],
      ].map(([name, suggested]) => ({
        messageId: "unitSuffix" as const,
        data: { name, suggested },
      })),
    },
    {
      name: "a suffix on a prop already typed Duration",
      code: `${DURATION}export interface P { retentionDays?: Duration }`,
      errors: [
        { messageId: "unitSuffix", data: { name: "retentionDays", suggested: "retention" } },
      ],
    },
    {
      name: "a Duration-typed …PerSecond still carries a unit suffix, as in awslint",
      code: `${DURATION}export interface P { delayPerSecond?: Duration }`,
      errors: [
        { messageId: "unitSuffix", data: { name: "delayPerSecond", suggested: "delayPer" } },
      ],
    },
    {
      name: "a class field inferred as Duration from its initializer",
      code: `${DURATION}export class C { static readonly defaultTimeoutSecs = Duration.seconds(5); }`,
      errors: [
        {
          messageId: "unitSuffix",
          data: { name: "defaultTimeoutSecs", suggested: "defaultTimeout" },
        },
      ],
    },
  ],
});
