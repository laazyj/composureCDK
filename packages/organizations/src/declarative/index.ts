/**
 * Content for the declarative policy builder. Each function writes one
 * policy type's document in AWS's policy syntax, so callers never write its
 * `@@` operators, except in {@link raw}.
 *
 * @module
 */
export { raw } from "./raw.js";
export { s3, type S3PolicyOptions } from "./s3.js";
