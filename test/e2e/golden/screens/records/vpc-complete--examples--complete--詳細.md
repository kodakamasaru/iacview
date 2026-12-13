# vpc-complete/examples/complete の各リソースの詳細

Customer Gateway

#### ex-complete-cgw (IP1)

ex-complete-cgw · module.vpc.aws_customer_gateway.this["IP1"]

##### 設定

**bgp_asn**
65112
**device_name**
some_name
**ip_address**
1.2.3.4
**region**
eu-west-1
**tags**
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
ex-complete-cgw
**type**
ipsec.1

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc.aws_customer_gateway.this["IP1"]（ソースなし）

---

Customer Gateway

#### ex-complete-cgw (IP2)

ex-complete-cgw · module.vpc.aws_customer_gateway.this["IP2"]

##### 設定

**bgp_asn**
65112
**ip_address**
5.6.7.8
**region**
eu-west-1
**tags**
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
ex-complete-cgw
**type**
ipsec.1

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc.aws_customer_gateway.this["IP2"]（ソースなし）

---

Customer Gateway

#### ex-complete-cgw (IP3)

ex-complete-cgw · module.vpc.aws_customer_gateway.this["IP3"]

##### 設定

**bgp_asn_extended**
2147483648
**ip_address**
5.6.7.8
**region**
eu-west-1
**tags**
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
ex-complete-cgw
**type**
ipsec.1

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc.aws_customer_gateway.this["IP3"]（ソースなし）

---

Internet Gateway

#### ex-complete-igw

module.vpc.aws_internet_gateway.this[0]

##### 設定

**region**
eu-west-1
**tags**
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
ex-complete-igw
**vpc_id**
local.vpc_id（未確定）

##### つながり

###### 入力（2 件）

- NAT Gateway ex-complete-nat 0.0.0.0/0 ネットワーク
- Internet Internet ネットワーク

###### 関連（1 件）

- route public_internet_gateway[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc.aws_internet_gateway.this[0]（ソースなし）

---

NAT Gateway

#### ex-complete-nat

eu-west-1a（単一 AZ）
module.vpc.aws_nat_gateway.this[0]

##### 設定

**配置サブネット**
ex-complete-public-eu-west-1a
**AZ**
eu-west-1a
**接続タイプ**
public
**冗長性**
単一 AZ
全項目（8 件）
**allocation_id**
local.nat_gateway_ips, var.single_nat_gateway, count.index（未確定）
**connectivity_type**
public
**region**
eu-west-1
**subnet_id**
aws_subnet.public, var.single_nat_gateway, count.index（未確定）
**tags**
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
ex-complete-nat

##### つながり

###### 入力（1 件）

- Private subnet NAT 0.0.0.0/0 ネットワーク

###### 出力（1 件）

- Internet Gateway ex-complete-igw 0.0.0.0/0 ネットワーク

###### 関連（3 件）

- subnet ex-complete-public-eu-west-1a
- availability_zones available
- route private_nat_gateway[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc.aws_nat_gateway.this[0]（ソースなし）

---

VPC

#### ex-complete

10.0.0.0/16
module.vpc.aws_vpc.this[0]

##### 設定

**CIDR**
10.0.0.0/16
**DNS ホスト名**
有効
**DNS 解決**
有効
全項目（12 件）
**cidr_block**
10.0.0.0/16
**enable_dns_hostnames**
true
**enable_dns_support**
true
**enable_network_address_usage_metrics**
true
**instance_tenancy**
default
**ipv6_cidr_block**
var.ipv6_cidr（未確定）
**ipv6_cidr_block_network_border_group**
var.ipv6_cidr_block_network_border_group（未確定）
**region**
eu-west-1
**tags**
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
ex-complete

##### つながり

###### 関連（28 件）

- iam_policy_document dynamodb_endpoint_policy
- iam_policy_document generic_endpoint_policy
- security_group rds_security_group[0]
- vpc_security_group_ingress_rule postgresql
- security_group ex-complete-vpc-endpoints-fixed
- security_group_rule vpc_endpoints[ingress_https]
- security_group ex-complete-vpc-endpoints-
- default_network_acl ex-complete-default
- route_table ex-complete-default
- default_security_group ex-complete-default
- subnet DB Subnet One
- subnet ex-complete-db-eu-west-1b
- subnet ex-complete-db-eu-west-1c
- subnet Elasticache Subnet One
- subnet Elasticache Subnet Two
- subnet ex-complete-elasticache-eu-west-1c
- subnet ex-complete-intra-eu-west-1a
- subnet ex-complete-intra-eu-west-1b
- subnet ex-complete-intra-eu-west-1c
- subnet Private Subnet One
- subnet Private Subnet Two
- subnet ex-complete-private-eu-west-1c
- subnet ex-complete-public-eu-west-1a
- subnet ex-complete-public-eu-west-1b
- subnet ex-complete-public-eu-west-1c
- subnet Redshift Subnet One
- subnet Redshift Subnet Two
- subnet Redshift Subnet Three

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc.aws_vpc.this[0]（ソースなし）

---

VPC Endpoint

#### dynamodb-vpc-endpoint

module.vpc_endpoints.aws_vpc_endpoint.this["dynamodb"]

##### 設定

**インバウンド**
VPC ex-complete → tcp/443
全項目（17 件）
**ip_address_type**
each.value.ip_address_type（未確定）
**policy**
each.value.policy（未確定）
**private_dns_enabled**
each.value.service_type, each.value.private_dns_enabled（未確定）
**region**
eu-west-1
**route_table_ids**
each.value.service_type（未確定）
**security_group_ids**
each.value.service_type, local.security_group_ids, local.security_group_ids（未確定）
**service_name**
com.amazonaws.eu-west-1.dynamodb
**service_region**
each.value.service_region（未確定）
**subnet_ids**
each.value.service_type, var.subnet_ids（未確定）
**tags**
**Endpoint**
true
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
dynamodb-vpc-endpoint
**Project**
Secret
**vpc_endpoint_type**
Gateway
**vpc_id**
var.vpc_id（未確定）

##### つながり

###### 関連（7 件）

- route_table ex-complete-intra
- iam_policy_document dynamodb_endpoint_policy
- security_group ex-complete-vpc-endpoints-
- Endpoint Service vpc_endpoints[dynamodb]
- subnet Private Subnet One
- subnet Private Subnet Two
- subnet ex-complete-private-eu-west-1c

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc_endpoints.aws_vpc_endpoint.this["dynamodb"] ../../modules/vpc-endpoints/main.tf:27

```
resource "aws_vpc_endpoint" "this" {
  for_each = local.endpoints

  region = var.region

  vpc_id            = var.vpc_id
  service_name      = try(each.value.service_endpoint, data.aws_vpc_endpoint_service.this[each.key].service_name)
  service_region    = try(each.value.service_region, null)
  vpc_endpoint_type = try(each.value.service_type, "Interface")
  auto_accept       = try(each.value.auto_accept, null)

  security_group_ids  = try(each.value.service_type, "Interface") == "Interface" ? length(distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", [])))) > 0 ? distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", []))) : null : null
  subnet_ids          = try(each.value.service_type, "Interface") == "Interface" ? distinct(concat(var.subnet_ids, lookup(each.value, "subnet_ids", []))) : null
  route_table_ids     = try(each.value.service_type, "Interface") == "Gateway" ? lookup(each.value, "route_table_ids", null) : null
  policy              = try(each.value.policy, null)
  private_dns_enabled = try(each.value.service_type, "Interface") == "Interface" ? try(each.value.private_dns_enabled, null) : null
  ip_address_type     = try(each.value.ip_address_type, null)

  dynamic "dns_options" {
    for_each = try([each.value.dns_options], [])

    content {
      dns_record_ip_type                             = try(dns_options.value.dns_record_ip_type, null)
      private_dns_only_for_inbound_resolver_endpoint = try(dns_options.value.private_dns_only_for_inbound_resolver_endpoint, null)
    }
  }

  dynamic "subnet_configuration" {
    for_each = try(each.value.subnet_configurations, [])

    content {
      ipv4      = try(subnet_configuration.value.ipv4, null)
      ipv6      = try(subnet_configuration.value.ipv6, null)
      subnet_id = try(subnet_configuration.value.subnet_id, null)
    }
  }

  tags = merge(
    var.tags,
    { "Name" = replace(each.key, ".", "-") },
    try(each.value.tags, {}),
  )

  timeouts {
    create = try(var.timeouts.create, "10m")
    update = try(var.timeouts.update, "10m")
    delete = try(var.timeouts.delete, "10m")
  }
}
```

---

VPC Endpoint

#### ecr_api

module.vpc_endpoints.aws_vpc_endpoint.this["ecr_api"]

##### 設定

**インバウンド**
VPC ex-complete → tcp/443
全項目（17 件）
**ip_address_type**
each.value.ip_address_type（未確定）
**policy**
each.value.policy（未確定）
**private_dns_enabled**
true
**region**
eu-west-1
**route_table_ids**
each.value.service_type（未確定）
**security_group_ids**
each.value.service_type, local.security_group_ids, local.security_group_ids（未確定）
**service_name**
com.amazonaws.eu-west-1.ecr.api
**service_region**
each.value.service_region（未確定）
**subnet_ids**
each.value.service_type, var.subnet_ids（未確定）
**tags**
**Endpoint**
true
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
ecr_api
**Project**
Secret
**vpc_endpoint_type**
Interface
**vpc_id**
var.vpc_id（未確定）

##### つながり

###### 関連（6 件）

- subnet Private Subnet One
- subnet Private Subnet Two
- subnet ex-complete-private-eu-west-1c
- iam_policy_document generic_endpoint_policy
- security_group ex-complete-vpc-endpoints-
- Endpoint Service vpc_endpoints[ecr_api]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc_endpoints.aws_vpc_endpoint.this["ecr_api"] ../../modules/vpc-endpoints/main.tf:27

```
resource "aws_vpc_endpoint" "this" {
  for_each = local.endpoints

  region = var.region

  vpc_id            = var.vpc_id
  service_name      = try(each.value.service_endpoint, data.aws_vpc_endpoint_service.this[each.key].service_name)
  service_region    = try(each.value.service_region, null)
  vpc_endpoint_type = try(each.value.service_type, "Interface")
  auto_accept       = try(each.value.auto_accept, null)

  security_group_ids  = try(each.value.service_type, "Interface") == "Interface" ? length(distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", [])))) > 0 ? distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", []))) : null : null
  subnet_ids          = try(each.value.service_type, "Interface") == "Interface" ? distinct(concat(var.subnet_ids, lookup(each.value, "subnet_ids", []))) : null
  route_table_ids     = try(each.value.service_type, "Interface") == "Gateway" ? lookup(each.value, "route_table_ids", null) : null
  policy              = try(each.value.policy, null)
  private_dns_enabled = try(each.value.service_type, "Interface") == "Interface" ? try(each.value.private_dns_enabled, null) : null
  ip_address_type     = try(each.value.ip_address_type, null)

  dynamic "dns_options" {
    for_each = try([each.value.dns_options], [])

    content {
      dns_record_ip_type                             = try(dns_options.value.dns_record_ip_type, null)
      private_dns_only_for_inbound_resolver_endpoint = try(dns_options.value.private_dns_only_for_inbound_resolver_endpoint, null)
    }
  }

  dynamic "subnet_configuration" {
    for_each = try(each.value.subnet_configurations, [])

    content {
      ipv4      = try(subnet_configuration.value.ipv4, null)
      ipv6      = try(subnet_configuration.value.ipv6, null)
      subnet_id = try(subnet_configuration.value.subnet_id, null)
    }
  }

  tags = merge(
    var.tags,
    { "Name" = replace(each.key, ".", "-") },
    try(each.value.tags, {}),
  )

  timeouts {
    create = try(var.timeouts.create, "10m")
    update = try(var.timeouts.update, "10m")
    delete = try(var.timeouts.delete, "10m")
  }
}
```

---

VPC Endpoint

#### ecr_dkr

module.vpc_endpoints.aws_vpc_endpoint.this["ecr_dkr"]

##### 設定

**インバウンド**
VPC ex-complete → tcp/443
全項目（17 件）
**ip_address_type**
each.value.ip_address_type（未確定）
**policy**
each.value.policy（未確定）
**private_dns_enabled**
true
**region**
eu-west-1
**route_table_ids**
each.value.service_type（未確定）
**security_group_ids**
each.value.service_type, local.security_group_ids, local.security_group_ids（未確定）
**service_name**
com.amazonaws.eu-west-1.ecr.dkr
**service_region**
each.value.service_region（未確定）
**subnet_ids**
each.value.service_type, var.subnet_ids（未確定）
**tags**
**Endpoint**
true
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
ecr_dkr
**Project**
Secret
**vpc_endpoint_type**
Interface
**vpc_id**
var.vpc_id（未確定）

##### つながり

###### 関連（6 件）

- subnet Private Subnet One
- subnet Private Subnet Two
- subnet ex-complete-private-eu-west-1c
- iam_policy_document generic_endpoint_policy
- security_group ex-complete-vpc-endpoints-
- Endpoint Service vpc_endpoints[ecr_dkr]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc_endpoints.aws_vpc_endpoint.this["ecr_dkr"] ../../modules/vpc-endpoints/main.tf:27

```
resource "aws_vpc_endpoint" "this" {
  for_each = local.endpoints

  region = var.region

  vpc_id            = var.vpc_id
  service_name      = try(each.value.service_endpoint, data.aws_vpc_endpoint_service.this[each.key].service_name)
  service_region    = try(each.value.service_region, null)
  vpc_endpoint_type = try(each.value.service_type, "Interface")
  auto_accept       = try(each.value.auto_accept, null)

  security_group_ids  = try(each.value.service_type, "Interface") == "Interface" ? length(distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", [])))) > 0 ? distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", []))) : null : null
  subnet_ids          = try(each.value.service_type, "Interface") == "Interface" ? distinct(concat(var.subnet_ids, lookup(each.value, "subnet_ids", []))) : null
  route_table_ids     = try(each.value.service_type, "Interface") == "Gateway" ? lookup(each.value, "route_table_ids", null) : null
  policy              = try(each.value.policy, null)
  private_dns_enabled = try(each.value.service_type, "Interface") == "Interface" ? try(each.value.private_dns_enabled, null) : null
  ip_address_type     = try(each.value.ip_address_type, null)

  dynamic "dns_options" {
    for_each = try([each.value.dns_options], [])

    content {
      dns_record_ip_type                             = try(dns_options.value.dns_record_ip_type, null)
      private_dns_only_for_inbound_resolver_endpoint = try(dns_options.value.private_dns_only_for_inbound_resolver_endpoint, null)
    }
  }

  dynamic "subnet_configuration" {
    for_each = try(each.value.subnet_configurations, [])

    content {
      ipv4      = try(subnet_configuration.value.ipv4, null)
      ipv6      = try(subnet_configuration.value.ipv6, null)
      subnet_id = try(subnet_configuration.value.subnet_id, null)
    }
  }

  tags = merge(
    var.tags,
    { "Name" = replace(each.key, ".", "-") },
    try(each.value.tags, {}),
  )

  timeouts {
    create = try(var.timeouts.create, "10m")
    update = try(var.timeouts.update, "10m")
    delete = try(var.timeouts.delete, "10m")
  }
}
```

---

VPC Endpoint

#### ecs

module.vpc_endpoints.aws_vpc_endpoint.this["ecs"]

##### 設定

**インバウンド**
VPC ex-complete → tcp/443
全項目（17 件）
**ip_address_type**
each.value.ip_address_type（未確定）
**policy**
each.value.policy（未確定）
**private_dns_enabled**
true
**region**
eu-west-1
**route_table_ids**
each.value.service_type（未確定）
**security_group_ids**
each.value.service_type, local.security_group_ids, local.security_group_ids（未確定）
**service_name**
com.amazonaws.eu-west-1.ecs
**service_region**
each.value.service_region（未確定）
**subnet_ids**
each.value.service_type, var.subnet_ids（未確定）
**tags**
**Endpoint**
true
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
ecs
**Project**
Secret
**vpc_endpoint_type**
Interface
**vpc_id**
var.vpc_id（未確定）

##### つながり

###### 関連（5 件）

- subnet Private Subnet One
- subnet Private Subnet Two
- subnet ex-complete-private-eu-west-1c
- security_group ex-complete-vpc-endpoints-
- Endpoint Service vpc_endpoints[ecs]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc_endpoints.aws_vpc_endpoint.this["ecs"] ../../modules/vpc-endpoints/main.tf:27

```
resource "aws_vpc_endpoint" "this" {
  for_each = local.endpoints

  region = var.region

  vpc_id            = var.vpc_id
  service_name      = try(each.value.service_endpoint, data.aws_vpc_endpoint_service.this[each.key].service_name)
  service_region    = try(each.value.service_region, null)
  vpc_endpoint_type = try(each.value.service_type, "Interface")
  auto_accept       = try(each.value.auto_accept, null)

  security_group_ids  = try(each.value.service_type, "Interface") == "Interface" ? length(distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", [])))) > 0 ? distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", []))) : null : null
  subnet_ids          = try(each.value.service_type, "Interface") == "Interface" ? distinct(concat(var.subnet_ids, lookup(each.value, "subnet_ids", []))) : null
  route_table_ids     = try(each.value.service_type, "Interface") == "Gateway" ? lookup(each.value, "route_table_ids", null) : null
  policy              = try(each.value.policy, null)
  private_dns_enabled = try(each.value.service_type, "Interface") == "Interface" ? try(each.value.private_dns_enabled, null) : null
  ip_address_type     = try(each.value.ip_address_type, null)

  dynamic "dns_options" {
    for_each = try([each.value.dns_options], [])

    content {
      dns_record_ip_type                             = try(dns_options.value.dns_record_ip_type, null)
      private_dns_only_for_inbound_resolver_endpoint = try(dns_options.value.private_dns_only_for_inbound_resolver_endpoint, null)
    }
  }

  dynamic "subnet_configuration" {
    for_each = try(each.value.subnet_configurations, [])

    content {
      ipv4      = try(subnet_configuration.value.ipv4, null)
      ipv6      = try(subnet_configuration.value.ipv6, null)
      subnet_id = try(subnet_configuration.value.subnet_id, null)
    }
  }

  tags = merge(
    var.tags,
    { "Name" = replace(each.key, ".", "-") },
    try(each.value.tags, {}),
  )

  timeouts {
    create = try(var.timeouts.create, "10m")
    update = try(var.timeouts.update, "10m")
    delete = try(var.timeouts.delete, "10m")
  }
}
```

---

VPC Endpoint

#### rds

module.vpc_endpoints.aws_vpc_endpoint.this["rds"]

##### 設定

**インバウンド**
VPC ex-complete → tcp/5432, tcp/443
全項目（17 件）
**ip_address_type**
each.value.ip_address_type（未確定）
**policy**
each.value.policy（未確定）
**private_dns_enabled**
true
**region**
eu-west-1
**route_table_ids**
each.value.service_type（未確定）
**security_group_ids**
each.value.service_type, local.security_group_ids, local.security_group_ids（未確定）
**service_name**
com.amazonaws.eu-west-1.rds
**service_region**
each.value.service_region（未確定）
**subnet_ids**
each.value.service_type, var.subnet_ids（未確定）
**tags**
**Endpoint**
true
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
rds
**Project**
Secret
**vpc_endpoint_type**
Interface
**vpc_id**
var.vpc_id（未確定）

##### つながり

###### 関連（6 件）

- subnet Private Subnet One
- subnet Private Subnet Two
- subnet ex-complete-private-eu-west-1c
- security_group rds_security_group[0]
- security_group ex-complete-vpc-endpoints-
- Endpoint Service vpc_endpoints[rds]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc_endpoints.aws_vpc_endpoint.this["rds"] ../../modules/vpc-endpoints/main.tf:27

```
resource "aws_vpc_endpoint" "this" {
  for_each = local.endpoints

  region = var.region

  vpc_id            = var.vpc_id
  service_name      = try(each.value.service_endpoint, data.aws_vpc_endpoint_service.this[each.key].service_name)
  service_region    = try(each.value.service_region, null)
  vpc_endpoint_type = try(each.value.service_type, "Interface")
  auto_accept       = try(each.value.auto_accept, null)

  security_group_ids  = try(each.value.service_type, "Interface") == "Interface" ? length(distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", [])))) > 0 ? distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", []))) : null : null
  subnet_ids          = try(each.value.service_type, "Interface") == "Interface" ? distinct(concat(var.subnet_ids, lookup(each.value, "subnet_ids", []))) : null
  route_table_ids     = try(each.value.service_type, "Interface") == "Gateway" ? lookup(each.value, "route_table_ids", null) : null
  policy              = try(each.value.policy, null)
  private_dns_enabled = try(each.value.service_type, "Interface") == "Interface" ? try(each.value.private_dns_enabled, null) : null
  ip_address_type     = try(each.value.ip_address_type, null)

  dynamic "dns_options" {
    for_each = try([each.value.dns_options], [])

    content {
      dns_record_ip_type                             = try(dns_options.value.dns_record_ip_type, null)
      private_dns_only_for_inbound_resolver_endpoint = try(dns_options.value.private_dns_only_for_inbound_resolver_endpoint, null)
    }
  }

  dynamic "subnet_configuration" {
    for_each = try(each.value.subnet_configurations, [])

    content {
      ipv4      = try(subnet_configuration.value.ipv4, null)
      ipv6      = try(subnet_configuration.value.ipv6, null)
      subnet_id = try(subnet_configuration.value.subnet_id, null)
    }
  }

  tags = merge(
    var.tags,
    { "Name" = replace(each.key, ".", "-") },
    try(each.value.tags, {}),
  )

  timeouts {
    create = try(var.timeouts.create, "10m")
    update = try(var.timeouts.update, "10m")
    delete = try(var.timeouts.delete, "10m")
  }
}
```

---

VPC Endpoint

#### s3-vpc-endpoint

module.vpc_endpoints.aws_vpc_endpoint.this["s3"]

##### 設定

**インバウンド**
VPC ex-complete → tcp/5432, tcp/443
全項目（18 件）
**dns_options**
**private_dns_only_for_inbound_resolver_endpoint**
false
**ip_address_type**
each.value.ip_address_type（未確定）
**policy**
each.value.policy（未確定）
**private_dns_enabled**
true
**region**
eu-west-1
**route_table_ids**
each.value.service_type（未確定）
**security_group_ids**
each.value.service_type, local.security_group_ids, local.security_group_ids（未確定）
**service_name**
com.amazonaws.eu-west-1.s3
**service_region**
each.value.service_region（未確定）
**subnet_ids**
each.value.service_type, var.subnet_ids（未確定）
**tags**
**Endpoint**
true
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
s3-vpc-endpoint
**Project**
Secret
**vpc_endpoint_type**
Interface
**vpc_id**
var.vpc_id（未確定）

##### つながり

###### 関連（9 件）

- route_table ex-complete-intra
- iam_policy_document dynamodb_endpoint_policy
- subnet Private Subnet One
- subnet Private Subnet Two
- subnet ex-complete-private-eu-west-1c
- iam_policy_document generic_endpoint_policy
- security_group rds_security_group[0]
- security_group ex-complete-vpc-endpoints-
- Endpoint Service vpc_endpoints[s3]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc_endpoints.aws_vpc_endpoint.this["s3"] ../../modules/vpc-endpoints/main.tf:27

```
resource "aws_vpc_endpoint" "this" {
  for_each = local.endpoints

  region = var.region

  vpc_id            = var.vpc_id
  service_name      = try(each.value.service_endpoint, data.aws_vpc_endpoint_service.this[each.key].service_name)
  service_region    = try(each.value.service_region, null)
  vpc_endpoint_type = try(each.value.service_type, "Interface")
  auto_accept       = try(each.value.auto_accept, null)

  security_group_ids  = try(each.value.service_type, "Interface") == "Interface" ? length(distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", [])))) > 0 ? distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", []))) : null : null
  subnet_ids          = try(each.value.service_type, "Interface") == "Interface" ? distinct(concat(var.subnet_ids, lookup(each.value, "subnet_ids", []))) : null
  route_table_ids     = try(each.value.service_type, "Interface") == "Gateway" ? lookup(each.value, "route_table_ids", null) : null
  policy              = try(each.value.policy, null)
  private_dns_enabled = try(each.value.service_type, "Interface") == "Interface" ? try(each.value.private_dns_enabled, null) : null
  ip_address_type     = try(each.value.ip_address_type, null)

  dynamic "dns_options" {
    for_each = try([each.value.dns_options], [])

    content {
      dns_record_ip_type                             = try(dns_options.value.dns_record_ip_type, null)
      private_dns_only_for_inbound_resolver_endpoint = try(dns_options.value.private_dns_only_for_inbound_resolver_endpoint, null)
    }
  }

  dynamic "subnet_configuration" {
    for_each = try(each.value.subnet_configurations, [])

    content {
      ipv4      = try(subnet_configuration.value.ipv4, null)
      ipv6      = try(subnet_configuration.value.ipv6, null)
      subnet_id = try(subnet_configuration.value.subnet_id, null)
    }
  }

  tags = merge(
    var.tags,
    { "Name" = replace(each.key, ".", "-") },
    try(each.value.tags, {}),
  )

  timeouts {
    create = try(var.timeouts.create, "10m")
    update = try(var.timeouts.update, "10m")
    delete = try(var.timeouts.delete, "10m")
  }
}
```

---

VPC Endpoint

#### sts-vpc-endpoint

module.vpc_endpoints_existing_sg.aws_vpc_endpoint.this["sts"]

##### 設定

**インバウンド**
VPC ex-complete → tcp/5432
全項目（15 件）
**ip_address_type**
each.value.ip_address_type（未確定）
**policy**
each.value.policy（未確定）
**private_dns_enabled**
true
**region**
eu-west-1
**route_table_ids**
each.value.service_type（未確定）
**security_group_ids**
each.value.service_type, local.security_group_ids, local.security_group_ids（未確定）
**service_name**
com.amazonaws.eu-west-1.sts
**service_region**
each.value.service_region（未確定）
**subnet_ids**
each.value.service_type, var.subnet_ids（未確定）
**tags**
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
sts-vpc-endpoint
**vpc_endpoint_type**
Interface
**vpc_id**
var.vpc_id（未確定）

##### つながり

###### 関連（6 件）

- security_group rds_security_group[0]
- security_group ex-complete-vpc-endpoints-fixed
- Endpoint Service vpc_endpoints_existing_sg[sts]
- subnet Private Subnet One
- subnet Private Subnet Two
- subnet ex-complete-private-eu-west-1c

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc_endpoints_existing_sg.aws_vpc_endpoint.this["sts"] ../../modules/vpc-endpoints/main.tf:27

```
resource "aws_vpc_endpoint" "this" {
  for_each = local.endpoints

  region = var.region

  vpc_id            = var.vpc_id
  service_name      = try(each.value.service_endpoint, data.aws_vpc_endpoint_service.this[each.key].service_name)
  service_region    = try(each.value.service_region, null)
  vpc_endpoint_type = try(each.value.service_type, "Interface")
  auto_accept       = try(each.value.auto_accept, null)

  security_group_ids  = try(each.value.service_type, "Interface") == "Interface" ? length(distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", [])))) > 0 ? distinct(concat(local.security_group_ids, lookup(each.value, "security_group_ids", []))) : null : null
  subnet_ids          = try(each.value.service_type, "Interface") == "Interface" ? distinct(concat(var.subnet_ids, lookup(each.value, "subnet_ids", []))) : null
  route_table_ids     = try(each.value.service_type, "Interface") == "Gateway" ? lookup(each.value, "route_table_ids", null) : null
  policy              = try(each.value.policy, null)
  private_dns_enabled = try(each.value.service_type, "Interface") == "Interface" ? try(each.value.private_dns_enabled, null) : null
  ip_address_type     = try(each.value.ip_address_type, null)

  dynamic "dns_options" {
    for_each = try([each.value.dns_options], [])

    content {
      dns_record_ip_type                             = try(dns_options.value.dns_record_ip_type, null)
      private_dns_only_for_inbound_resolver_endpoint = try(dns_options.value.private_dns_only_for_inbound_resolver_endpoint, null)
    }
  }

  dynamic "subnet_configuration" {
    for_each = try(each.value.subnet_configurations, [])

    content {
      ipv4      = try(subnet_configuration.value.ipv4, null)
      ipv6      = try(subnet_configuration.value.ipv6, null)
      subnet_id = try(subnet_configuration.value.subnet_id, null)
    }
  }

  tags = merge(
    var.tags,
    { "Name" = replace(each.key, ".", "-") },
    try(each.value.tags, {}),
  )

  timeouts {
    create = try(var.timeouts.create, "10m")
    update = try(var.timeouts.update, "10m")
    delete = try(var.timeouts.delete, "10m")
  }
}
```

---

VPN Gateway

#### ex-complete-vgw

module.vpc.aws_vpn_gateway.this[0]

##### 設定

**amazon_side_asn**
64512
**availability_zone**
eu-west-1a
**region**
eu-west-1
**tags**
**Example**
ex-complete
**GithubOrg**
terraform-aws-modules
**GithubRepo**
terraform-aws-vpc
**Name**
ex-complete-vgw
**vpc_id**
local.vpc_id（未確定）

##### つながり

###### 関連（1 件）

- availability_zones available

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc.aws_vpn_gateway.this[0]（ソースなし）
