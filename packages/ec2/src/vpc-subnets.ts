import { CfnResource, Stack } from "aws-cdk-lib";
import { type IConstruct } from "constructs";
import {
  CfnSubnet,
  type ISubnet,
  Subnet,
  type SubnetConfiguration,
  SubnetType,
  Vpc,
  type VpcProps,
} from "aws-cdk-lib/aws-ec2";

/**
 * A subnet the VPC builder created, with what a consumer needs to refer to
 * it inside and outside the template.
 */
export interface BuiltSubnet {
  /** The subnet: a `PublicSubnet` or `PrivateSubnet`. */
  readonly subnet: Subnet;

  /**
   * The `AWS::EC2::Subnet` resource behind {@link subnet}, for template
   * assertions, tags, and pinning its logical id with `overrideLogicalIds`.
   */
  readonly cfnSubnet: CfnSubnet;

  /** The `name` of the subnet group the subnet belongs to. */
  readonly groupName: string;

  /** The group's subnet type. See {@link BuiltSubnetGroup.subnetType}. */
  readonly subnetType: SubnetType;

  /** The availability zone the subnet is in. */
  readonly availabilityZone: string;

  /**
   * Returns the subnet's CloudFormation logical id, which CloudFormation also
   * tags it with as `aws:cloudformation:logical-id`. The value is a plain
   * string, for use outside the template, such as in a pipeline's
   * configuration.
   *
   * It is worked out on each call, so it includes an `overrideLogicalId` made
   * after the VPC was built, such as a pin from `overrideLogicalIds`. Call it
   * once the pins are in place: from a component that depends on the VPC, not
   * from inside the VPC's own build.
   */
  readonly logicalId: () => string;
}

/**
 * A subnet group from the VPC's subnet configuration: one
 * `SubnetConfiguration`, with a subnet in each availability zone.
 */
export interface BuiltSubnetGroup {
  /** The group's `SubnetConfiguration.name`. */
  readonly name: string;

  /**
   * The group's subnet type: `PUBLIC`, `PRIVATE_WITH_EGRESS` or
   * `PRIVATE_ISOLATED`. The deprecated `PRIVATE_WITH_NAT` reads as
   * `PRIVATE_WITH_EGRESS`, as CDK's `aws-cdk:subnet-type` tag does.
   */
  readonly subnetType: SubnetType;

  /**
   * Whether the group only reserves address space. A reserved group creates
   * no subnets.
   */
  readonly reserved: boolean;

  /**
   * The group's subnets, in `vpc.availabilityZones` order. Empty when the
   * group is reserved. An AZ added by `reservedAzs` has no subnet.
   */
  readonly subnets: readonly BuiltSubnet[];
}

/**
 * A VPC builder result whose `subnetGroups` holds the groups named in
 * `Groups`, each typed `BuiltSubnetGroup`.
 *
 * Name the groups where they are read, e.g.
 * `(r: WithSubnetGroups<VpcBuilderResult, "app">) => r.subnetGroups.app.subnets`.
 * The names are not checked against the VPC's subnet configuration. The
 * builder's own `build()` returns `WithSubnetGroups<VpcBuilderResult, string>`,
 * as `WithCustomAlarms` does for custom alarm keys (ADR-0021).
 */
export type WithSubnetGroups<
  Result extends { subnetGroups: object },
  Groups extends string,
> = Result & { subnetGroups: Record<Groups, BuiltSubnetGroup> };

/**
 * The subnet configuration the VPC was built with. `Vpc` keeps it private, so
 * this applies CDK's own rule: the user's configuration, else
 * `DEFAULT_SUBNETS_NO_NAT` when `natGateways` is 0, else `DEFAULT_SUBNETS`.
 */
function subnetConfiguration(props: VpcProps): readonly SubnetConfiguration[] {
  return (
    props.subnetConfiguration ??
    (props.natGateways === 0 ? Vpc.DEFAULT_SUBNETS_NO_NAT : Vpc.DEFAULT_SUBNETS)
  );
}

function normaliseSubnetType(type: SubnetType): SubnetType {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- normalised away here.
  return type === SubnetType.PRIVATE_WITH_NAT ? SubnetType.PRIVATE_WITH_EGRESS : type;
}

/**
 * `CfnSubnet.isCfnSubnet`, which needs aws-cdk-lib 2.231.0: the L1 check it
 * makes, on the range this package supports.
 */
function isCfnSubnet(x: IConstruct | undefined): x is CfnSubnet {
  return CfnResource.isCfnResource(x) && x.cfnResourceType === CfnSubnet.CFN_RESOURCE_TYPE_NAME;
}

function toBuiltSubnet(group: string, subnetType: SubnetType, subnet: ISubnet): BuiltSubnet {
  const cfnSubnet = subnet.node.defaultChild;
  if (!Subnet.isVpcSubnet(subnet) || !isCfnSubnet(cfnSubnet)) {
    throw new Error(
      `VpcBuilder: expected "${subnet.node.path}" to be a Subnet backed by an ` +
        "AWS::EC2::Subnet. aws-cdk-lib has changed how it builds a VPC's subnets.",
    );
  }
  return {
    subnet,
    cfnSubnet,
    groupName: group,
    subnetType,
    availabilityZone: subnet.availabilityZone,
    logicalId: () => Stack.of(cfnSubnet).resolve(cfnSubnet.logicalId) as string,
  };
}

/**
 * Collects the VPC's subnets by group, from the props it was built with.
 *
 * Throws if a subnet the VPC created is not in any group, so that a change
 * in how aws-cdk-lib builds a VPC fails the build instead of returning a
 * partial result.
 */
export function collectSubnetGroups(vpc: Vpc, props: VpcProps): Record<string, BuiltSubnetGroup> {
  const subnetGroups: Record<string, BuiltSubnetGroup> = {};

  for (const config of subnetConfiguration(props)) {
    const reserved = config.reserved === true;
    const subnetType = normaliseSubnetType(config.subnetType);
    const members = reserved
      ? []
      : vpc
          .selectSubnets({ subnetGroupName: config.name })
          .subnets.map((s) => toBuiltSubnet(config.name, subnetType, s));
    subnetGroups[config.name] = { name: config.name, subnetType, reserved, subnets: members };
  }

  const collected = new Set<ISubnet>(
    Object.values(subnetGroups).flatMap((g) => g.subnets.map((s) => s.subnet)),
  );
  const missed = [...vpc.publicSubnets, ...vpc.privateSubnets, ...vpc.isolatedSubnets].filter(
    (s) => !collected.has(s),
  );
  if (missed.length > 0) {
    throw new Error(
      `VpcBuilder: subnets ${missed.map((s) => `"${s.node.path}"`).join(", ")} are in no ` +
        "subnet group. aws-cdk-lib has changed how it chooses a VPC's subnet configuration.",
    );
  }

  return subnetGroups;
}
