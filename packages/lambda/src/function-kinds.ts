import {
  Function as LambdaFunction,
  type FunctionOptions,
  type FunctionProps,
} from "aws-cdk-lib/aws-lambda";
import { NodejsFunction, type NodejsFunctionProps } from "aws-cdk-lib/aws-lambda-nodejs";
import type { Construct } from "constructs";
import { FUNCTION_DEFAULTS, NODEJS_FUNCTION_DEFAULTS } from "./defaults.js";
import type { InternalFunctionBuilderProps } from "./function-builder.js";

/**
 * The kinds of Lambda function a function builder can build, one per factory:
 * `"function"` for `createFunctionBuilder`, `"nodejs"` for
 * `createNodejsFunctionBuilder`.
 */
export type FunctionKind = "function" | "nodejs";

/**
 * What one kind of function builder does differently from another. Everything
 * not here is shared, in the builder itself.
 */
export interface FunctionKindBehaviour {
  /** The builder's name, as its error messages give it. */
  name: string;
  /** The defaults applied under anything the caller sets. */
  defaults: Partial<FunctionOptions>;
  /**
   * Throws if the caller left out something the construct cannot do without.
   * `label` names the builder and the function, for the message.
   *
   * @default - no checks beyond the construct's own
   */
  validate?: (props: Readonly<Partial<InternalFunctionBuilderProps>>, label: string) => void;
  /** Creates the function from the merged props. */
  create: (scope: Construct, id: string, props: FunctionOptions) => LambdaFunction;
}

/**
 * Per-kind behaviour, keyed by kind, so a function builder looks its kind up
 * rather than branching on it (ADR-0014). Each `create` casts the merged props
 * to its construct's props, which is what the factory's prop surface makes them.
 */
export const FUNCTION_KINDS: Record<FunctionKind, FunctionKindBehaviour> = {
  function: {
    name: "FunctionBuilder",
    defaults: FUNCTION_DEFAULTS,
    create: (scope, id, props) => new LambdaFunction(scope, id, props as FunctionProps),
  },
  nodejs: {
    name: "NodejsFunctionBuilder",
    defaults: NODEJS_FUNCTION_DEFAULTS,
    validate: (props, label) => {
      // Why each is required, rather than left to CDK's default, is in
      // NodejsFunctionBuilderProps' documentation.
      if (props.entry === undefined) {
        throw new Error(
          `${label}: .entry() is required. Without it NodejsFunction looks for the handler ` +
            `beside this library's source, not yours.`,
        );
      }
      if (props.runtime === undefined) {
        throw new Error(
          `${label}: .runtime() is required. Choose the Node.js version (e.g. ` +
            `Runtime.NODEJS_22_X) rather than CDK's feature-flag-dependent default.`,
        );
      }
    },
    create: (scope, id, props) => {
      const nodejsProps = props as NodejsFunctionProps;
      return new NodejsFunction(scope, id, {
        ...nodejsProps,
        // Per key, as NODEJS_FUNCTION_DEFAULTS documents.
        bundling: { ...NODEJS_FUNCTION_DEFAULTS.bundling, ...nodejsProps.bundling },
      });
    },
  },
};
