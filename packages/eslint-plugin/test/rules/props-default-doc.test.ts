import { rule } from "../../src/rules/props-default-doc.js";
import { ruleTester } from "../rule-tester.js";

ruleTester.run("props-default-doc", rule, {
  valid: [
    {
      name: "optional property with a behaviour default",
      code: `
        export interface BucketBuilderProps {
          /**
           * The KMS key to encrypt with.
           *
           * @default - an AWS managed key
           */
          readonly encryptionKey?: string;
        }
      `,
    },
    {
      name: "optional property with a literal default on the summary line",
      code: `
        export interface AlarmConfig {
          /** Datapoints required to alarm. @default 1 */
          readonly datapointsToAlarm?: number;
        }
      `,
    },
    {
      name: "a bare tag counts as present, as it does for awslint",
      code: `
        export interface AlarmConfig {
          /** @default */
          readonly period?: number;
        }
      `,
    },
    {
      name: "required properties need no default",
      code: `
        export interface QueueBuilderResult {
          /** The queue. */
          readonly queue: string;
        }
      `,
    },
    {
      name: "inherited members are documented where they are declared",
      code: `
        import type { BucketProps } from "aws-cdk-lib/aws-s3";
        export interface BucketBuilderProps extends Omit<BucketProps, "encryptionKey"> {}
      `,
    },
    {
      name: "an I-prefixed interface is behavioural, not a data type",
      code: `
        export interface IBucketRef {
          readonly bucketArn?: string;
        }
      `,
    },
    {
      name: "an interface with a method is behavioural, not a data type",
      code: `
        export interface AlarmBuilder {
          readonly name?: string;
          build(): void;
        }
      `,
    },
    {
      name: "an interface with a call signature is behavioural",
      code: `
        export interface Resolver {
          readonly cache?: boolean;
          (id: string): string;
        }
      `,
    },
    {
      name: "an interface that is not exported is not public API",
      code: `
        interface InternalOptions {
          readonly verbose?: boolean;
        }
      `,
    },
    {
      name: "a word starting with I is not the I-prefix convention",
      code: `
        export interface Ingress {
          /** @default - all traffic */
          readonly peer?: string;
        }
      `,
    },
    {
      name: "an object-literal type alias is not checked",
      code: `
        export type LogOptions = { readonly retention?: number };
      `,
    },
  ],
  invalid: [
    {
      name: "optional property with no TSDoc",
      code: `
        export interface BucketBuilderProps {
          readonly versioned?: boolean;
        }
      `,
      errors: [{ messageId: "missingDefault", data: { name: "versioned" } }],
    },
    {
      name: "a default given only in prose",
      code: `
        export interface VpcBuilderProps {
          /** Flow log configuration. Defaults to an auto-managed flow log. */
          readonly flowLogs?: object;
        }
      `,
      errors: [{ messageId: "missingDefault", data: { name: "flowLogs" } }],
    },
    {
      name: "a tag inside a code span is not a tag",
      code: `
        export interface VpcBuilderProps {
          /** Uses the \`@default\` from CDK. */
          readonly natGateways?: number;
        }
      `,
      errors: [{ messageId: "missingDefault", data: { name: "natGateways" } }],
    },
    {
      name: "a similarly named tag is not @default",
      code: `
        export interface VpcBuilderProps {
          /** @defaultValue 1 */
          readonly natGateways?: number;
        }
      `,
      errors: [{ messageId: "missingDefault", data: { name: "natGateways" } }],
    },
    {
      name: "a build-result interface is a data type too",
      code: `
        export interface TableBuilderResult {
          /** The table. */
          readonly table: string;
          /** The stream, when one is configured. */
          readonly stream?: string;
        }
      `,
      errors: [{ messageId: "missingDefault", data: { name: "stream" } }],
    },
    {
      name: "own members are checked alongside inherited ones",
      code: `
        import type { BucketProps } from "aws-cdk-lib/aws-s3";
        export interface BucketBuilderProps extends Omit<BucketProps, "encryptionKey"> {
          /** The key, or a ref to one. */
          readonly encryptionKey?: string;
        }
      `,
      errors: [{ messageId: "missingDefault", data: { name: "encryptionKey" } }],
    },
    {
      name: "a getter does not make an interface behavioural",
      code: `
        export interface Config {
          get id(): string;
          readonly label?: string;
        }
      `,
      errors: [{ messageId: "missingDefault", data: { name: "label" } }],
    },
    {
      name: "an interface exported by a later export list",
      code: `
        interface WidgetOptions {
          readonly size?: number;
        }
        export { WidgetOptions };
      `,
      errors: [{ messageId: "missingDefault", data: { name: "size" } }],
    },
    {
      name: "a string-literal key is named in the message",
      code: `
        export interface Tags {
          readonly "cost-centre"?: string;
        }
      `,
      errors: [{ messageId: "missingDefault", data: { name: "cost-centre" } }],
    },
    {
      name: "every undocumented property is reported",
      code: `
        export interface QueueBuilderProps {
          /** @default false */
          readonly fifo?: boolean;
          readonly retention?: number;
          readonly visibilityTimeout?: number;
        }
      `,
      errors: [
        { messageId: "missingDefault", data: { name: "retention" } },
        { messageId: "missingDefault", data: { name: "visibilityTimeout" } },
      ],
    },
  ],
});
