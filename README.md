# iacview

## What is this

See your infrastructure as design: iacview turns **AWS, Azure, Google Cloud and Cloudflare** code into an interactive diagram: what the internet can reach, how requests flow, who may do what.

| Your code | Clouds it draws | What you pass |
| --- | --- | --- |
| Terraform, OpenTofu | AWS, Azure, Google Cloud, Cloudflare | the plan as JSON |
| Terragrunt | AWS, Azure, Google Cloud, Cloudflare | the directory, with a plan JSON per unit |
| Pulumi (except `*-native` providers) | AWS, Azure, Google Cloud | output of `pulumi stack export` |
| CloudFormation, SAM, AWS CDK | AWS | the template, or `cdk.out` |
| ARM, Bicep | Azure | the JSON template (`bicep build`) |
| Wrangler | Cloudflare | `wrangler.toml` or `wrangler.jsonc` |

![Network view of a sample on AWS](https://cdn.jsdelivr.net/npm/@kodakamasaru/iacview/docs/images/network.png)

The sample is on AWS; the others get the same views. You get one HTML file to open with a double-click. Nothing is sent anywhere. Labels are in Japanese. No warning mark does not mean no problem.

## Usage

```sh
# needs Node.js 22 or later
terraform plan -out=plan.out && terraform show -json plan.out > plan.json
npx @kodakamasaru/iacview plan.json .   # writes iacview.html; "." (optional) is the code
npx @kodakamasaru/iacview template.yaml # not Terraform: pass what the table says
npx @kodakamasaru/iacview --help        # compare two plans, join stacks, and more
```

**Before you share the HTML**: values your code marks as secret (such as Terraform `sensitive`) are masked. The rest stays readable: passwords without that mark, a secret that is part of a longer name or address, ARNs, account IDs, host names, and snippets of the source when you pass its directory.

## Learn more

- [日本語の README](https://cdn.jsdelivr.net/npm/@kodakamasaru/iacview/README.ja.md)
- [What `iacview.json`, in the directory you run from, accepts to change or ignore checks](https://cdn.jsdelivr.net/npm/@kodakamasaru/iacview/model/evaluate/config.mjs)
- [License](https://cdn.jsdelivr.net/npm/@kodakamasaru/iacview/LICENSE)
