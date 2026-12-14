import { rule } from "../../src/rules/props-no-undefined-default.js";
import { ruleTester } from "../rule-tester.js";

ruleTester.run("props-no-undefined-default", rule, {
  valid: [
    {
      name: "a behaviour default",
      code: `
        export interface BucketBuilderProps {
          /** @default - an AWS managed key */
          readonly encryptionKey?: string;
        }
      `,
    },
    {
      name: "undefined mentioned inside a longer description",
      code: `
        export interface BucketBuilderProps {
          /** @default - undefined, so the service picks the key */
          readonly encryptionKey?: string;
        }
      `,
    },
    {
      name: "an I-prefixed interface is not a data type",
      code: `
        export interface IBucketRef {
          /** @default undefined */
          readonly bucketArn?: string;
        }
      `,
    },
    {
      name: "an interface with a method is not a data type",
      code: `
        export interface AlarmBuilder {
          /** @default undefined */
          readonly name?: string;
          build(): void;
        }
      `,
    },
    {
      name: "inherited members are not checked",
      code: `
        import type { BucketProps } from "aws-cdk-lib/aws-s3";
        export interface BucketBuilderProps extends BucketProps {}
      `,
    },
  ],
  invalid: [
    {
      name: "@default undefined on an optional property",
      code: `
        export interface BucketBuilderProps {
          /**
           * The KMS key to encrypt with.
           *
           * @default undefined
           */
          readonly encryptionKey?: string;
        }
      `,
      errors: [{ messageId: "undefinedDefault", data: { name: "encryptionKey" } }],
    },
    {
      name: "@default undefined followed by another tag",
      code: `
        export interface BucketBuilderProps {
          /** @default undefined @see BucketProps */
          readonly encryptionKey?: string;
        }
      `,
      errors: [{ messageId: "undefinedDefault", data: { name: "encryptionKey" } }],
    },
    {
      name: "a required property is checked too, as awslint does",
      code: `
        export interface TableBuilderResult {
          /** @default undefined */
          readonly stream: string | undefined;
        }
      `,
      errors: [{ messageId: "undefinedDefault", data: { name: "stream" } }],
    },
  ],
});
