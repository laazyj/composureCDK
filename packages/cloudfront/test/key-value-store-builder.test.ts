import { describe, expect, it } from "vitest";
import { Stack, TagManager } from "aws-cdk-lib";
import { Match } from "aws-cdk-lib/assertions";
import { ImportSource, KeyValueStore } from "aws-cdk-lib/aws-cloudfront";
import { Bucket, type IBucket } from "aws-cdk-lib/aws-s3";
import { buildFixture, tagsPerResource } from "@composurecdk/cdk-testing";
import { ref } from "@composurecdk/core";
import { createKeyValueStoreBuilder } from "../src/key-value-store-builder.js";

const buildAndSynth = buildFixture(createKeyValueStoreBuilder, "Store");

describe("createKeyValueStoreBuilder", () => {
  it("creates one store with the configured name and comment", () => {
    const { result, template } = buildAndSynth((b) =>
      b.keyValueStoreName("redirects").comment("Path redirects"),
    );

    template.resourceCountIs("AWS::CloudFront::KeyValueStore", 1);
    template.hasResourceProperties("AWS::CloudFront::KeyValueStore", {
      Name: "redirects",
      Comment: "Path redirects",
    });
    expect(result.keyValueStore).toBeInstanceOf(KeyValueStore);
  });

  it("creates a store with no import source by default", () => {
    const { template } = buildAndSynth(() => undefined);

    template.hasResourceProperties("AWS::CloudFront::KeyValueStore", {
      ImportSource: Match.absent(),
    });
  });

  it("resolves the import source from the build context", () => {
    const { template } = buildAndSynth(
      (b) =>
        b.source(
          ref("data", (r: { bucket: IBucket }) =>
            ImportSource.fromBucket(r.bucket, "redirects.json"),
          ),
        ),
      {
        context: {
          data: { bucket: Bucket.fromBucketArn(new Stack(), "Data", "arn:aws:s3:::kvs-data") },
        },
      },
    );

    template.hasResourceProperties("AWS::CloudFront::KeyValueStore", {
      ImportSource: {
        SourceType: "S3",
        SourceArn: "arn:aws:s3:::kvs-data/redirects.json",
      },
    });
  });

  it("tags the store where CDK can tag it", () => {
    const { result, template } = buildAndSynth((b) => b.tag("Project", "site"));

    // Below the aws-cdk-lib release that made the L1 taggable, CDK's tag
    // aspect skips the store rather than failing synth.
    if (TagManager.isTaggableV2(result.keyValueStore.node.defaultChild)) {
      expect(tagsPerResource(template, "AWS::CloudFront::KeyValueStore")).toEqual([
        [{ Key: "Project", Value: "site" }],
      ]);
    } else {
      template.allResourcesProperties("AWS::CloudFront::KeyValueStore", { Tags: Match.absent() });
    }
  });
});
