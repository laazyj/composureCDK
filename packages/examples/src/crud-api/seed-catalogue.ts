import { CLIENT_ID_HEADER } from "./client-id-header.js";

/** The reference gadgets every deployment puts in the catalogue. */
export const SEED = [
  { name: "widget", description: "reference gadget seeded at deploy time" },
  { name: "sprocket", description: "reference gadget seeded at deploy time" },
];

/**
 * Seeds the catalogue through the API the stack just deployed, as part of
 * shipping it. `API_URL` is the stage's invoke URL, ending in `/`.
 *
 * It **throws** on a non-2xx. That is the whole contract of
 * `.invokeOnDeploy()`: returning an error object here would be a successful
 * invocation as far as Lambda is concerned, and the deployment would go green
 * with an unseeded catalogue.
 */
export async function handler(): Promise<void> {
  const apiUrl = process.env.API_URL;
  if (!apiUrl) {
    throw new Error("API_URL is not set");
  }
  for (const gadget of SEED) {
    const response = await fetch(`${apiUrl}gadgets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", [CLIENT_ID_HEADER]: "catalogue-seed" },
      body: JSON.stringify(gadget),
    });
    if (!response.ok) {
      throw new Error(
        `Seeding ${gadget.name} failed: ${String(response.status)} ${await response.text()}`,
      );
    }
  }
}
