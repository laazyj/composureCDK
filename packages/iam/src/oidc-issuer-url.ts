/**
 * Checks an OIDC provider builder's issuer URL is set and uses `https://`,
 * as IAM requires, and returns it.
 *
 * @param builder - The builder's class name, for the error message.
 * @param id - The construct id being built, for the error message.
 * @param url - The configured issuer URL.
 * @throws Error if `url` is unset or does not begin with `https://`.
 */
export function requireIssuerUrl(builder: string, id: string, url: string | undefined): string {
  if (!url) {
    throw new Error(
      `${builder} "${id}": url(...) must be called before build(). ` +
        `An OIDC provider requires the issuer URL (the \`iss\` claim of its tokens).`,
    );
  }

  if (!url.startsWith("https://")) {
    throw new Error(
      `${builder} "${id}": url must begin with "https://" (got "${url}"). ` +
        `See https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_create_oidc.html`,
    );
  }

  return url;
}
