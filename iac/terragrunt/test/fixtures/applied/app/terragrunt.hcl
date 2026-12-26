include "root" { path = find_in_parent_folders("root.hcl") }
terraform { source = "../../modules/app" }
dependency "vpc" {
  config_path = "../vpc"
  mock_outputs = {
    subnet_id  = "subnet-mock"
    subnet_ids = ["subnet-mock"]
    sg_ids     = ["sg-mock"]
    role_arn   = "arn:aws:iam::123456789012:role/mock"
  }
}
inputs = {
  subnet_id  = dependency.vpc.outputs.subnet_id
  subnet_ids = dependency.vpc.outputs.subnet_ids
  sg_ids     = dependency.vpc.outputs.sg_ids
  role_arn   = dependency.vpc.outputs.role_arn
}
