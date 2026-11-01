const pulumi = require('@pulumi/pulumi');
const aws = require('@pulumi/aws');
class Net extends pulumi.ComponentResource {
  constructor(type, name, opts) {
    super(type, name, {}, opts);
    this.vpc = new aws.ec2.Vpc('vpc', { cidrBlock: '10.1.0.0/16', tags: { Name: `${name}-vpc`, camelKey: 'x' } }, { parent: this });
    this.subnet = new aws.ec2.Subnet('subnet', { vpcId: this.vpc.id, cidrBlock: '10.1.1.0/24' }, { parent: this });
    this.registerOutputs({});
  }
}
const a = new Net('demo:index:NetA', 'a');
const b = new Net('demo:index:NetB', 'b');
const other = new aws.Provider('virginia', { region: 'us-east-1', accessKey: 'test', secretKey: 'test', skipCredentialsValidation: true, skipRequestingAccountId: true, skipMetadataApiCheck: true, endpoints: [{ s3: 'http://127.0.0.1:5599', sts: 'http://127.0.0.1:5599' }], assumeRoles: [{ roleArn: 'arn:aws:iam::111122223333:role/deploy' }] });
const lb = new aws.ec2.SecurityGroup('lb', { vpcId: a.vpc.id });
const app = new aws.ec2.SecurityGroup('app', { vpcId: a.vpc.id, ingress: [{ fromPort: 80, toPort: 80, protocol: 'tcp', securityGroups: [lb.id] }] });
const role = new aws.iam.Role('fn.role/1', { name: 'fn-role-x', assumeRolePolicy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }] }) });
const q = new aws.sqs.Queue('q', {});
new aws.lambda.Function('fn', {
  role: role.arn, handler: 'i.h', runtime: 'python3.12', s3Bucket: 'style-code', s3Key: 'code.zip',
  vpcConfig: { subnetIds: [a.subnet.id], securityGroupIds: [app.id] },
  environment: { variables: { queueUrl: q.url, plainKey: 'v' } },
});
new aws.s3.Bucket('east', { bucket: 'east-bucket' }, { provider: other });
const db = pulumi.secret('hunter2-secret');
new aws.ssm.Parameter('p', { type: 'SecureString', value: db });
exports.vpcA = a.vpc.id;
