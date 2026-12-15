/**
 * The header each client integration identifies itself with. The web ACL
 * rejects a request without it and rate-limits each value separately. It
 * identifies a caller, it does not authenticate one: a client could send
 * another's ID. An API with IAM auth would limit on `x-amz-security-token`
 * instead, one limit per STS session; see the `@composurecdk/wafv2` README.
 *
 * In a module of its own so the seed handler can import it without bundling
 * the stack definition, and aws-cdk-lib with it, into the Lambda.
 */
export const CLIENT_ID_HEADER = "x-client-id";
