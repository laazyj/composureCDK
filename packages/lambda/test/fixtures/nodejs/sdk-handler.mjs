// Imports a stand-in AWS SDK client. tsconfig.sdk-stub.json maps the import to
// ./sdk-stub.mjs, so the bundle holds the stub's marker when the SDK is
// bundled. When the SDK is left external, esbuild never resolves the import
// and the bundle keeps the require instead.
import { SDK_MARKER } from "@aws-sdk/client-fixture";

export const handler = async () => SDK_MARKER;
