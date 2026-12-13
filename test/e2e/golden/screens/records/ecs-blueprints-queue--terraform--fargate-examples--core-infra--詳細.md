# ecs-blueprints-queue/terraform/fargate-examples/core-infra の各リソースの詳細

Internet Gateway

#### infra

core-infra · module.vpc.aws_internet_gateway.this[0]

##### 設定

**tags**
**Blueprint**
core-infra
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**Name**
core-infra
**vpc_id**
local.vpc_id（未確定）

##### つながり

###### 入力（2 件）

- NAT Gateway infra-us-west-2a 0.0.0.0/0 ネットワーク
- Internet Internet ネットワーク

###### 関連（1 件）

- route public_internet_gateway[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc.aws_internet_gateway.this[0] vpc/main.tf:1051

```
resource "aws_internet_gateway" "this" {
  count = local.create_public_subnets && var.create_igw ? 1 : 0

  vpc_id = local.vpc_id

  tags = merge(
    { "Name" = var.name },
    var.tags,
    var.igw_tags,
  )
}
```

---

NAT Gateway

#### infra-us-west-2a

us-west-2a（単一 AZ）
core-infra-us-west-2a · module.vpc.aws_nat_gateway.this[0]

##### 設定

**配置サブネット**
core-infra-public-us-west-2a
**AZ**
us-west-2a
**接続タイプ**
public
**冗長性**
単一 AZ
全項目（6 件）
**allocation_id**
local.nat_gateway_ips, var.single_nat_gateway, count.index（未確定）
**connectivity_type**
public
**subnet_id**
aws_subnet.public, var.single_nat_gateway, count.index（未確定）
**tags**
**Blueprint**
core-infra
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**Name**
core-infra-us-west-2a

##### つながり

###### 入力（1 件）

- Private subnet NAT 0.0.0.0/0 ネットワーク

###### 出力（1 件）

- Internet Gateway infra 0.0.0.0/0 ネットワーク

###### 関連（4 件）

- eip core-infra-us-west-2a
- subnet core-infra-public-us-west-2a
- availability_zones available
- route private_nat_gateway[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc.aws_nat_gateway.this[0] vpc/main.tf:1111

```
resource "aws_nat_gateway" "this" {
  count = local.create_vpc && var.enable_nat_gateway ? local.nat_gateway_count : 0

  allocation_id = element(
    local.nat_gateway_ips,
    var.single_nat_gateway ? 0 : count.index,
  )
  subnet_id = element(
    aws_subnet.public[*].id,
    var.single_nat_gateway ? 0 : count.index,
  )

  tags = merge(
    {
      "Name" = format(
        "${var.name}-%s",
        element(var.azs, var.single_nat_gateway ? 0 : count.index),
      )
    },
    var.tags,
    var.nat_gateway_tags,
  )

  depends_on = [aws_internet_gateway.this]
}
```

---

VPC

#### infra

10.0.0.0/16
core-infra · module.vpc.aws_vpc.this[0]

##### 設定

**CIDR**
10.0.0.0/16
**DNS ホスト名**
有効
**DNS 解決**
有効
全項目（10 件）
**cidr_block**
10.0.0.0/16
**enable_dns_hostnames**
true
**enable_dns_support**
true
**enable_network_address_usage_metrics**
var.enable_network_address_usage_metrics（未確定）
**instance_tenancy**
default
**ipv6_cidr_block**
var.ipv6_cidr（未確定）
**ipv6_cidr_block_network_border_group**
var.ipv6_cidr_block_network_border_group（未確定）
**tags**
**Blueprint**
core-infra
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**Name**
core-infra

##### つながり

###### 関連（12 件）

- service_discovery_private_dns_namespace default.core-infra.local
- default_network_acl core-infra-default
- route_table core-infra-default
- default_security_group core-infra-default
- route_table core-infra-private
- route_table core-infra-public
- subnet core-infra-private-us-west-2a
- subnet core-infra-private-us-west-2b
- subnet core-infra-private-us-west-2c
- subnet core-infra-public-us-west-2a
- subnet core-infra-public-us-west-2b
- subnet core-infra-public-us-west-2c

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc.aws_vpc.this[0] vpc/main.tf:28

```
resource "aws_vpc" "this" {
  count = local.create_vpc ? 1 : 0

  cidr_block          = var.use_ipam_pool ? null : var.cidr
  ipv4_ipam_pool_id   = var.ipv4_ipam_pool_id
  ipv4_netmask_length = var.ipv4_netmask_length

  assign_generated_ipv6_cidr_block     = var.enable_ipv6 && !var.use_ipam_pool ? true : null
  ipv6_cidr_block                      = var.ipv6_cidr
  ipv6_ipam_pool_id                    = var.ipv6_ipam_pool_id
  ipv6_netmask_length                  = var.ipv6_netmask_length
  ipv6_cidr_block_network_border_group = var.ipv6_cidr_block_network_border_group

  instance_tenancy                     = var.instance_tenancy
  enable_dns_hostnames                 = var.enable_dns_hostnames
  enable_dns_support                   = var.enable_dns_support
  enable_network_address_usage_metrics = var.enable_network_address_usage_metrics

  tags = merge(
    { "Name" = var.name },
    var.tags,
    var.vpc_tags,
  )
}
```
