# apigw-lambda-rds-proxy/apigw-http-api-lambda-rds-proxy-terraform/vpc-rds-setup の索引

| 種類 | 名前 | VPC・サブネット | 問題 |
| --- | --- | --- | --- |
| EC2 | this[0] | poc_vpc / NAT |  |
| Aurora | aurora-cluster-demo | poc_vpc / 内部 |  |
| RDS Proxy | test-aurora-mysql | poc_vpc / NAT |  |
| Internet Gateway | poc_vpc_igw | poc_vpc |  |
| NAT Gateway | poc_nat_gwy | poc_vpc / インターネット |  |
| VPC | poc_vpc | poc_vpc |  |
| IAM Role | rds_proxy | VPC外 |  |
| Secrets Manager | aurora-mysql-secret | VPC外 |  |
| Secrets Manager | lambda_secret | VPC外 |  |
