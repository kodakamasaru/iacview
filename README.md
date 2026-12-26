# iacview

## What is this

See your infrastructure as design. iacview turns a Terraform plan (or a CloudFormation, ARM, Pulumi or Wrangler file) into an interactive architecture diagram, so that you can see what the code will create: what is reachable from the internet, how requests flow, and who may do what.

![Network view generated from a Terraform plan](https://cdn.jsdelivr.net/npm/@kodakamasaru/iacview/docs/images/network.png)

The result is one HTML file that opens with a double-click. Nothing is sent over the network. The viewer's labels are in Japanese.

The warning marks are hints: no mark does not mean there is no problem.

## Usage

With Node.js 22 or later:

```sh
terraform plan -out=plan.out
terraform show -json plan.out > plan.json
npx @kodakamasaru/iacview plan.json .   # writes iacview.html; "." is the Terraform directory (optional)
npx @kodakamasaru/iacview --help        # compare with another plan, join several stacks, and more
```

**Before you share the HTML**: values your code marks as secret (such as Terraform `sensitive`) are masked. The rest stays readable: passwords without that mark, a secret that is part of a longer name or address, ARNs, account IDs, host names, and snippets of the source when you pass its directory.

## Learn more

- [日本語の README](https://cdn.jsdelivr.net/npm/@kodakamasaru/iacview/README.ja.md)
- [What `iacview.json` accepts, to change or ignore checks](https://cdn.jsdelivr.net/npm/@kodakamasaru/iacview/model/evaluate/config.mjs)
- [License](https://cdn.jsdelivr.net/npm/@kodakamasaru/iacview/LICENSE)
