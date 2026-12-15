// A handler for the NodejsFunctionBuilder suite to bundle. The marker string
// lets a test find this code in the bundled output.
export const MARKER = "nodejs-builder-fixture";

export const handler = (): Promise<string> => Promise.resolve(MARKER);
