/** Brands a {@link DeclarativePolicyContent}; `Symbol.for` so the ESM and CJS copies agree (ADR-0007). */
const DECLARATIVE_POLICY_CONTENT = Symbol.for(
  "composurecdk.organizations.declarativePolicyContent",
);

/**
 * What a declarative policy says, and the policy type it is for. Make one
 * with a `declarative.*` function and pass it to the declarative policy
 * builder's `content(...)`. The brand stops a hand-written object being
 * passed instead, which could pair a type with another type's document.
 */
export interface DeclarativePolicyContent {
  /** @internal */
  readonly [DECLARATIVE_POLICY_CONTENT]: true;
  /** The policy's `Type`, e.g. `"S3_POLICY"`. */
  readonly type: string;
  /** The policy's `Content`, in AWS's policy syntax. */
  readonly document: Readonly<Record<string, unknown>>;
}

/** Makes a {@link DeclarativePolicyContent}. Only the `declarative.*` functions call it. */
export function declarativePolicyContent(
  type: string,
  document: Readonly<Record<string, unknown>>,
): DeclarativePolicyContent {
  return { [DECLARATIVE_POLICY_CONTENT]: true, type, document };
}

/** Whether `value` came from a `declarative.*` function, in either copy of this package. */
export function isDeclarativePolicyContent(value: unknown): value is DeclarativePolicyContent {
  return typeof value === "object" && value !== null && DECLARATIVE_POLICY_CONTENT in value;
}
