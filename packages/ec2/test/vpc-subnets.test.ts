import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ISubnet,
  PublicSubnet,
  PrivateSubnet,
  Subnet,
  SubnetType,
  Vpc,
} from "aws-cdk-lib/aws-ec2";
import { assertAssignable, buildFixture, newStack } from "@composurecdk/cdk-testing";
import { overrideLogicalIds } from "@composurecdk/cloudformation";
import { compose, ref } from "@composurecdk/core";
import { createVpcBuilder, type VpcBuilderResult } from "../src/vpc-builder.js";
import type { BuiltSubnetGroup, WithSubnetGroups } from "../src/vpc-subnets.js";

const buildAndSynth = buildFixture(createVpcBuilder, "Network");

// Every subnet, in group order, then AZ order.
const allSubnets = (result: WithSubnetGroups<VpcBuilderResult, string>) =>
  Object.values(result.subnetGroups).flatMap((g) => g.subnets);

const summary = (group: BuiltSubnetGroup) => ({
  subnetType: group.subnetType,
  reserved: group.reserved,
  subnets: group.subnets.map((s) => s.subnet.node.id),
});

describe("VpcBuilder subnets", () => {
  describe("subnetGroups", () => {
    it("holds CDK's default groups, Public and Private", () => {
      const { result } = buildAndSynth();

      expect(Object.keys(result.subnetGroups)).toEqual(["Public", "Private"]);
      expect(summary(result.subnetGroups.Public)).toEqual({
        subnetType: SubnetType.PUBLIC,
        reserved: false,
        subnets: ["PublicSubnet1", "PublicSubnet2"],
      });
      expect(summary(result.subnetGroups.Private)).toEqual({
        subnetType: SubnetType.PRIVATE_WITH_EGRESS,
        reserved: false,
        subnets: ["PrivateSubnet1", "PrivateSubnet2"],
      });
    });

    it("holds Public and Isolated when natGateways is 0, as CDK's default does", () => {
      const { result } = buildAndSynth((b) => {
        b.natGateways(0);
      });

      expect(Object.keys(result.subnetGroups)).toEqual(["Public", "Isolated"]);
      expect(result.subnetGroups.Isolated.subnetType).toBe(SubnetType.PRIVATE_ISOLATED);
      expect(allSubnets(result).map((s) => s.subnet)).toEqual([
        ...result.vpc.publicSubnets,
        ...result.vpc.isolatedSubnets,
      ]);
    });

    it("keeps groups of the same type apart, and includes a reserved group with no subnets", () => {
      const { result } = buildAndSynth((b) => {
        b.subnetConfiguration([
          { name: "ingress", subnetType: SubnetType.PUBLIC },
          { name: "app", subnetType: SubnetType.PRIVATE_WITH_EGRESS },
          { name: "db", subnetType: SubnetType.PRIVATE_ISOLATED },
          { name: "cache", subnetType: SubnetType.PRIVATE_ISOLATED },
          { name: "future", subnetType: SubnetType.PRIVATE_ISOLATED, reserved: true },
        ]);
      });

      expect(summary(result.subnetGroups.db).subnets).toEqual(["dbSubnet1", "dbSubnet2"]);
      expect(summary(result.subnetGroups.cache).subnets).toEqual(["cacheSubnet1", "cacheSubnet2"]);
      expect(summary(result.subnetGroups.future)).toEqual({
        subnetType: SubnetType.PRIVATE_ISOLATED,
        reserved: true,
        subnets: [],
      });
      expect(allSubnets(result).map((s) => s.groupName)).toEqual([
        ...["ingress", "ingress", "app", "app"],
        ...["db", "db", "cache", "cache"],
      ]);
    });

    it("reads the deprecated PRIVATE_WITH_NAT as PRIVATE_WITH_EGRESS", () => {
      const { result } = buildAndSynth((b) => {
        b.subnetConfiguration([
          { name: "Public", subnetType: SubnetType.PUBLIC },
          // eslint-disable-next-line @typescript-eslint/no-deprecated -- the case under test
          { name: "legacy", subnetType: SubnetType.PRIVATE_WITH_NAT },
        ]);
      });

      expect(result.subnetGroups.legacy.subnetType).toBe(SubnetType.PRIVATE_WITH_EGRESS);
      expect(result.subnetGroups.legacy.subnets.map((s) => s.subnetType)).toEqual([
        SubnetType.PRIVATE_WITH_EGRESS,
        SubnetType.PRIVATE_WITH_EGRESS,
      ]);
    });

    it("has no subnet in an AZ added by reservedAzs", () => {
      const { result } = buildAndSynth((b) => {
        b.reservedAzs(1);
      });

      expect(result.vpc.availabilityZones).toHaveLength(3);
      expect(result.subnetGroups.Public.subnets).toHaveLength(2);
      expect(allSubnets(result).map((s) => s.availabilityZone)).toEqual([
        ...result.vpc.availabilityZones.slice(0, 2),
        ...result.vpc.availabilityZones.slice(0, 2),
      ]);
    });
  });

  describe("each subnet", () => {
    it("carries its L2, its L1, its group, type and AZ", () => {
      const { result } = buildAndSynth();
      const [publicSubnet] = result.subnetGroups.Public.subnets;
      const [privateSubnet] = result.subnetGroups.Private.subnets;

      expect(publicSubnet.subnet).toBeInstanceOf(PublicSubnet);
      expect(privateSubnet.subnet).toBeInstanceOf(PrivateSubnet);
      expect(privateSubnet.cfnSubnet).toBe(privateSubnet.subnet.node.defaultChild);
      expect(privateSubnet).toMatchObject({
        groupName: "Private",
        subnetType: SubnetType.PRIVATE_WITH_EGRESS,
        availabilityZone: result.vpc.availabilityZones[0],
      });
    });

    it("returns the logical id the template uses", () => {
      const { result, template } = buildAndSynth();
      const subnetIds = Object.keys(template.findResources("AWS::EC2::Subnet"));

      const logicalIds = allSubnets(result).map((s) => s.logicalId());

      expect(logicalIds.sort()).toEqual(subnetIds.sort());
    });

    it("returns the pinned logical id under overrideLogicalIds", () => {
      const stack = newStack();
      const system = compose(
        {
          network: overrideLogicalIds(createVpcBuilder(), (r) => ({
            PinnedPrivateSubnet: r.subnetGroups.Private.subnets[0].cfnSubnet,
          })),
          runner: {
            build: (_scope: unknown, _id: string, context: Record<string, object>) => ({
              subnetIds: ref("network", (r: WithSubnetGroups<VpcBuilderResult, "Private">) =>
                r.subnetGroups.Private.subnets.map((s) => s.logicalId()),
              ).resolve(context),
            }),
          },
        },
        { network: [], runner: ["network"] },
      );

      const built = system.build(stack, "System");

      expect(built.runner.subnetIds[0]).toBe("PinnedPrivateSubnet");
    });
  });
});

describe("if aws-cdk-lib changes how it builds a VPC's subnets", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Rewrites what selectSubnets returns for the "Private" group, as a CDK
  // that matched or built subnets differently would.
  const selectPrivate = (replace: (vpc: Vpc) => ISubnet[]) => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called below with the VPC as `this`
    const original = Vpc.prototype.selectSubnets;
    vi.spyOn(Vpc.prototype, "selectSubnets").mockImplementation(function (this: Vpc, selection) {
      const selected = original.call(this, selection);
      return selection?.subnetGroupName === "Private"
        ? { ...selected, subnets: replace(this) }
        : selected;
    });
  };

  it("throws when a subnet is in no group", () => {
    selectPrivate(() => []);

    expect(() => buildAndSynth()).toThrow(
      /subnets "TestStack\/Network\/PrivateSubnet1", "TestStack\/Network\/PrivateSubnet2" are in no subnet group/,
    );
  });

  it("throws when a subnet is not backed by an AWS::EC2::Subnet", () => {
    selectPrivate((vpc) => [Subnet.fromSubnetId(vpc, "Imported", "subnet-1")]);

    expect(() => buildAndSynth()).toThrow(
      /expected "TestStack\/Network\/Imported" to be a Subnet backed by an AWS::EC2::Subnet/,
    );
  });
});

// The `@ts-expect-error` lines are the assertions: tsc (the `typecheck`
// target, run before `test`) fails if any of them stops being an error.
describe("subnet group names (type-level)", () => {
  it("types an unnamed group as optional and a named one as present", () => {
    type Named = WithSubnetGroups<VpcBuilderResult, "Private">;
    type Built = ReturnType<ReturnType<typeof createVpcBuilder>["build"]>;

    assertAssignable<BuiltSubnetGroup | undefined, VpcBuilderResult["subnetGroups"]["Private"]>();
    // @ts-expect-error -- a group not named with WithSubnetGroups may not exist
    assertAssignable<BuiltSubnetGroup, VpcBuilderResult["subnetGroups"]["Private"]>();
    assertAssignable<BuiltSubnetGroup, Named["subnetGroups"]["Private"]>();
    // The builder's own build() accepts any group name, as WithCustomAlarms does.
    assertAssignable<BuiltSubnetGroup, Built["subnetGroups"]["anything"]>();
  });
});
