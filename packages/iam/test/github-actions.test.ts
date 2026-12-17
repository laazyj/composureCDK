import { describe, expect, it } from "vitest";
import { compose, ref } from "@composurecdk/core";

import { Match, Template } from "aws-cdk-lib/assertions";
import { TEST_ACCOUNT, newStack, testEnv } from "@composurecdk/cdk-testing";
import { createRoleBuilder } from "../src/role-builder.js";
import * as githubActions from "../src/github-actions.js";
import { oidcClaim } from "../src/open-id-connect-principal.js";
import {
  oidcProviderNativeClass,
  type OidcProviderNativeBuilderResult,
} from "../src/oidc-provider-native-builder.js";

const OIDC_RESOURCE = "Custom::AWSCDKOpenIdConnectProvider";
const ISSUER_HOST = "token.actions.githubusercontent.com";

describe("githubActions.Subject", () => {
  const forRepo = "acme/app";

  it("formats every workflow-scoping shape", () => {
    expect(githubActions.Subject.branch("main")(forRepo)).toBe("repo:acme/app:ref:refs/heads/main");
    expect(githubActions.Subject.tag("v*")(forRepo)).toBe("repo:acme/app:ref:refs/tags/v*");
    expect(githubActions.Subject.pullRequest()(forRepo)).toBe("repo:acme/app:pull_request");
    expect(githubActions.Subject.environment("prod")(forRepo)).toBe(
      "repo:acme/app:environment:prod",
    );
    expect(githubActions.Subject.custom("ref:refs/heads/*")(forRepo)).toBe(
      "repo:acme/app:ref:refs/heads/*",
    );
  });
});

describe("githubActions.provider", () => {
  it("presets the GitHub issuer URL and audience", () => {
    const stack = newStack();
    githubActions.provider().build(stack, "GithubOidcProvider");

    Template.fromStack(stack).hasResourceProperties(
      OIDC_RESOURCE,
      Match.objectLike({
        Url: "https://token.actions.githubusercontent.com",
        ClientIDList: ["sts.amazonaws.com"],
      }),
    );
  });

  it("keeps preset values overridable", () => {
    const stack = newStack();
    githubActions.provider().clientIds(["sts.amazonaws.com", "other"]).build(stack, "P");

    Template.fromStack(stack).hasResourceProperties(
      OIDC_RESOURCE,
      Match.objectLike({ ClientIDList: ["sts.amazonaws.com", "other"] }),
    );
  });
});

describe("githubActions.nativeProvider presets", () => {
  it("sets the GitHub issuer URL and audience on the native builder", () => {
    const builder = githubActions.nativeProvider();
    expect(builder.url()).toBe("https://token.actions.githubusercontent.com");
    expect(builder.clientIds()).toEqual(["sts.amazonaws.com"]);
  });
});

describe.runIf(oidcProviderNativeClass() !== undefined)("githubActions.nativeProvider", () => {
  it("presets the GitHub issuer URL and audience on the native resource", () => {
    const stack = newStack();
    githubActions.nativeProvider().build(stack, "GithubOidcProvider");

    const template = Template.fromStack(stack);
    template.resourceCountIs(OIDC_RESOURCE, 0);
    template.hasResource("AWS::IAM::OIDCProvider", {
      Properties: {
        Url: "https://token.actions.githubusercontent.com",
        ClientIdList: ["sts.amazonaws.com"],
      },
      DeletionPolicy: "Retain",
    });
  });

  it("federates a role composed against it", () => {
    const stack = newStack();
    compose(
      {
        provider: githubActions.nativeProvider(),
        deployRole: createRoleBuilder().assumedBy(
          ref("provider", (r: OidcProviderNativeBuilderResult) =>
            githubActions.principal({
              owner: "acme",
              repo: "app",
              provider: r.provider,
              subjects: [githubActions.Subject.branch("main")],
            }),
          ),
        ),
      },
      { provider: [], deployRole: ["provider"] },
    ).build(stack, "Ci");

    Template.fromStack(stack).hasResourceProperties("AWS::IAM::Role", {
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: [
          Match.objectLike({
            Action: "sts:AssumeRoleWithWebIdentity",
            Principal: { Federated: { Ref: Match.anyValue() } },
            Condition: {
              StringEquals: { [`${ISSUER_HOST}:aud`]: "sts.amazonaws.com" },
              StringLike: { [`${ISSUER_HOST}:sub`]: ["repo:acme/app:ref:refs/heads/main"] },
            },
          }),
        ],
      }),
    });
  });
});

describe("githubActions.principal", () => {
  type Options = Parameters<typeof githubActions.principal>[0];

  function roleTrustPolicy(opts: Partial<Options>): Template {
    const stack = newStack({ env: testEnv("us-east-1") });
    const provider = githubActions.importProvider(stack, "Provider");
    createRoleBuilder()
      .assumedBy(
        githubActions.principal({
          owner: "acme",
          repo: "app",
          provider,
          subjects: [githubActions.Subject.branch("main")],
          ...opts,
        }),
      )
      .build(stack, "Role");
    return Template.fromStack(stack);
  }

  it("pins aud with StringEquals and scopes sub with StringLike", () => {
    const template = roleTrustPolicy({
      subjects: [githubActions.Subject.branch("main"), githubActions.Subject.pullRequest()],
    });

    template.hasResourceProperties("AWS::IAM::Role", {
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: "sts:AssumeRoleWithWebIdentity",
            Condition: {
              StringEquals: { [`${ISSUER_HOST}:aud`]: "sts.amazonaws.com" },
              StringLike: {
                [`${ISSUER_HOST}:sub`]: [
                  "repo:acme/app:ref:refs/heads/main",
                  "repo:acme/app:pull_request",
                ],
              },
            },
          }),
        ]),
      }),
    });
  });

  it("merges extra conditions, qualified with the GitHub issuer host", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    const provider = githubActions.importProvider(stack, "Provider");
    createRoleBuilder()
      .assumedBy(
        githubActions.principal({
          owner: "acme",
          repo: "app",
          provider,
          subjects: [githubActions.Subject.branch("main")],
          conditions: { StringEquals: { repository_owner: "acme" } },
        }),
      )
      .build(stack, "Role");

    Template.fromStack(stack).hasResourceProperties("AWS::IAM::Role", {
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Condition: Match.objectLike({
              StringEquals: {
                [`${ISSUER_HOST}:aud`]: "sts.amazonaws.com",
                [`${ISSUER_HOST}:repository_owner`]: "acme",
              },
            }),
          }),
        ]),
      }),
    });
  });

  it("renders oidcClaim values with the GitHub issuer host", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    const provider = githubActions.importProvider(stack, "Provider");
    createRoleBuilder()
      .assumedBy(
        githubActions.principal({
          owner: "acme",
          repo: "app",
          provider,
          subjects: [githubActions.Subject.branch("main")],
          conditions: { StringEquals: { "sts:RoleSessionName": oidcClaim("actor") } },
        }),
      )
      .build(stack, "Role");

    Template.fromStack(stack).hasResourceProperties("AWS::IAM::Role", {
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Condition: Match.objectLike({
              StringEquals: {
                [`${ISSUER_HOST}:aud`]: "sts.amazonaws.com",
                "sts:RoleSessionName": `\${${ISSUER_HOST}:actor}`,
              },
            }),
          }),
        ]),
      }),
    });
  });

  describe("with ownerId and repoId", () => {
    const ids = { ownerId: "123456", repoId: "789012" } as const;
    interface RoleResource {
      Properties: { AssumeRolePolicyDocument: { Statement: { Condition: unknown }[] } };
    }

    function trustConditions(opts: Partial<Options> = {}): unknown {
      const roles = roleTrustPolicy({
        ...ids,
        subjects: [githubActions.Subject.branch("main"), githubActions.Subject.pullRequest()],
        ...opts,
      }).findResources("AWS::IAM::Role");
      const statements = (Object.values(roles) as RoleResource[]).flatMap(
        (role) => role.Properties.AssumeRolePolicyDocument.Statement,
      );
      expect(statements).toHaveLength(1);
      return statements[0].Condition;
    }

    it("pins both IDs and accepts the legacy and immutable sub forms", () => {
      expect(trustConditions()).toEqual({
        StringEquals: {
          [`${ISSUER_HOST}:aud`]: "sts.amazonaws.com",
          [`${ISSUER_HOST}:repository_owner_id`]: "123456",
          [`${ISSUER_HOST}:repository_id`]: "789012",
        },
        StringLike: {
          [`${ISSUER_HOST}:sub`]: [
            "repo:acme/app:ref:refs/heads/main",
            "repo:*@123456/*@789012:ref:refs/heads/main",
            "repo:acme/app:pull_request",
            "repo:*@123456/*@789012:pull_request",
          ],
        },
      });
    });

    it("leaves the trust unchanged without them", () => {
      expect(trustConditions({ ownerId: undefined, repoId: undefined })).toEqual({
        StringEquals: { [`${ISSUER_HOST}:aud`]: "sts.amazonaws.com" },
        StringLike: {
          [`${ISSUER_HOST}:sub`]: [
            "repo:acme/app:ref:refs/heads/main",
            "repo:acme/app:pull_request",
          ],
        },
      });
    });

    it("matches a renamed repository's claim, and no other scope or repository", () => {
      // As IAM's StringLike reads the pattern principal() emits for pullRequest().
      const glob = new RegExp(`^${"repo:*@123456/*@789012:pull_request".replaceAll("*", ".*")}$`);

      expect(glob.test("repo:acme@123456/app@789012:pull_request")).toBe(true);
      expect(glob.test("repo:new-org@123456/new-name@789012:pull_request")).toBe(true);
      // GitHub encodes ":" in a context value, so an environment name can't fake the scope.
      expect(glob.test("repo:acme@123456/app@789012:environment:x@789012%3Apull_request")).toBe(
        false,
      );
      expect(glob.test("repo:acme@123456/app@789012:ref:refs/heads/main")).toBe(false);
      expect(glob.test("repo:acme@1/app@789012:pull_request")).toBe(false);
    });

    it("gives a custom factory the immutable form too", () => {
      const conditions = trustConditions({
        subjects: [githubActions.Subject.custom("environment:prod"), (r) => `repo:${r}:*`],
      });
      expect(conditions).toMatchObject({
        StringLike: {
          [`${ISSUER_HOST}:sub`]: [
            "repo:acme/app:environment:prod",
            "repo:*@123456/*@789012:environment:prod",
            "repo:acme/app:*",
            "repo:*@123456/*@789012:*",
          ],
        },
      });
    });

    it("lists a claim once when a factory ignores its argument", () => {
      const conditions = trustConditions({
        subjects: [() => "repo:acme@123456/app@789012:pull_request"],
      });
      expect(conditions).toMatchObject({
        StringLike: { [`${ISSUER_HOST}:sub`]: ["repo:acme@123456/app@789012:pull_request"] },
      });
    });

    it("throws when conditions restate an ID with a different value", () => {
      expect(() =>
        trustConditions({ conditions: { StringEquals: { repository_id: "1" } } }),
      ).toThrow(/repository_id" is given two different values/);
    });

    it("throws when only one ID is given", () => {
      expect(() => trustConditions({ repoId: undefined })).toThrow(
        /give ownerId and repoId together, or neither/,
      );
      expect(() => trustConditions({ ownerId: undefined })).toThrow(
        /give ownerId and repoId together, or neither/,
      );
    });

    it.each(["", "12a", "-1", "0123", " 123", "1*"])("throws when an ID is %j", (repoId) => {
      expect(() => trustConditions({ repoId })).toThrow(/principal repoId .* is invalid/);
    });

    it("throws when an ID is a number", () => {
      expect(() => trustConditions({ ownerId: 123456 as unknown as string })).toThrow(
        /ownerId must be a string/,
      );
    });
  });

  it("throws when the subject list is empty", () => {
    expect(() => roleTrustPolicy({ subjects: [] })).toThrow(/at least one subject is required/);
  });

  it("throws when owner or repo is empty or contains a slash", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    const provider = githubActions.importProvider(stack, "Provider");

    expect(() =>
      githubActions.principal({
        owner: "",
        repo: "app",
        provider,
        subjects: [githubActions.Subject.branch("main")],
      }),
    ).toThrow(/owner must be a non-empty value without "\/"/);

    expect(() =>
      githubActions.principal({
        owner: "acme",
        repo: "group/app",
        provider,
        subjects: [githubActions.Subject.branch("main")],
      }),
    ).toThrow(/repo must be a non-empty value without "\/"/);
  });
});

describe("githubActions.importProvider", () => {
  it("references the account-singleton provider by its conventional ARN", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    const provider = githubActions.importProvider(stack, "Provider");

    createRoleBuilder()
      .assumedBy(
        githubActions.principal({
          owner: "acme",
          repo: "app",
          provider,
          subjects: [githubActions.Subject.branch("main")],
        }),
      )
      .build(stack, "Role");

    Template.fromStack(stack).hasResourceProperties("AWS::IAM::Role", {
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Principal: {
              Federated: `arn:aws:iam::${TEST_ACCOUNT}:oidc-provider/${ISSUER_HOST}`,
            },
          }),
        ]),
      }),
    });
  });
});
