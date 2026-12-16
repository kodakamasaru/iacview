# iacview

_See your infrastructure as design._

**Turn your Terraform plan into an interactive architecture diagram, in one HTML file.**

![Network view generated from a Terraform plan](https://cdn.jsdelivr.net/npm/@kodakamasaru/iacview/docs/images/network.png)

iacview reads what your infrastructure-as-code will actually create and draws it: which resources sit in which VPC and subnet, what can reach what from the internet, how requests and events flow, and who has permission to do what. Risky spots (for example, a resource reachable from the internet that should sit behind a load balancer) are marked on the diagram.

- **One self-contained HTML file.** Open it by double-clicking. No server, no account, nothing is sent over the network.
- **Five views of the same infrastructure:** Index, Network, Flow, Deploy, Permissions. Switch with the tabs or keys `1`–`5`.
- **Diff mode.** Compare two plans (e.g. `main` vs. your branch) and see added, removed and changed connections in color.
- **Secrets are masked.** Values marked sensitive in your IaC are hidden in the output.

> The viewer's labels are currently in Japanese. Resource names, types and icons are shown as-is.

## Quick start

You need Node.js 22 or later.

```sh
terraform plan -out=plan.out
terraform show -json plan.out > plan.json

npx @kodakamasaru/iacview plan.json .
```

This writes `iacview.html`. Open it in your browser.

The second argument (`.`) is the Terraform directory. It is optional, but pass it when you can: values that are not in the plan (such as `locals` and `dynamic` blocks) are read from the source, so more connections are drawn exactly. Snippets of your source code are then included in the HTML.

![Index view with resource list and findings](https://cdn.jsdelivr.net/npm/@kodakamasaru/iacview/docs/images/index.png)

## Common tasks

To run `iacview` directly, install it once with `npm install -g @kodakamasaru/iacview`. Otherwise, write `npx @kodakamasaru/iacview` in place of `iacview`.

| I want to… | Run |
|---|---|
| Draw a diagram from a plan | `iacview plan.json` |
| Also read the Terraform source | `iacview plan.json ./terraform` |
| Choose the output file | `iacview plan.json -o diagram.html` (add `--force` to overwrite) |
| See what my branch changes | `iacview plan.json --before main-plan.json` |
| Draw several stacks together | `iacview --stack api=api.json:./api --stack web=web.json:./web` |
| Read from stdin | `terraform show -json plan.out \| iacview -` |
| List the checks that are run | `iacview rules` |

## Supported input

The input format is detected from the file content.

- Terraform plan JSON (`terraform show -json`), including Terragrunt
- AWS CloudFormation and SAM templates
- Azure ARM templates
- Pulumi stacks
- Cloudflare Wrangler config

Diagrams cover AWS, Azure, Google Cloud and Cloudflare resources.

## Checks

The marks on the diagram come from a small set of rules about how resources connect: internet exposure, entry points that can be bypassed, traffic that is allowed in but blocked on the way out, and overly broad permissions. `iacview rules` lists them.

To change severities or ignore a finding, put an `iacview.json` next to where you run the command (or pass `--config path`):

```json
{
  "rules": { "pattern-permission": "warning", "entry-bypass": "error" },
  "ignore": [{ "rule": "internet-reachable", "target": "aws_s3_bucket.public_assets" }]
}
```

The checks are hints based on what can be read from your IaC. Values that cannot be read are shown as "not evaluated"; no mark does not mean there is no problem.

## What ends up in the HTML

Values your IaC marks as secret are masked: Terraform `sensitive`, CloudFormation `NoEcho`, ARM `secureString` and Pulumi secrets. The same string appearing elsewhere as a whole word is masked too.

These are **not** masked, so check before you share the file:

- Values without a secret marker, including passwords written directly into environment variables
- A secret that appears as part of a name (the `prod` in `shop-prod-db`) or inside an address
- Values shorter than 3 characters, keys of a sensitive map, and numeric values that appear elsewhere
- Hard-coded values in CloudFormation, except `NoEcho` and attributes the AWS provider schema marks sensitive
- ARNs, account IDs, host names, environment variable values, and source snippets (when a directory is passed)

## Other commands

`iacview model`, `extract`, `evaluate`, `derive` and `diff` print the intermediate JSON for scripting. Run `iacview` with no arguments to see their usage.

## License

The iacview code is MIT licensed (`LICENSE`). Bundled icons, data files and libraries are under their own terms (`THIRD_PARTY_NOTICES.md`, `dist/THIRD_PARTY_NOTICES.txt`).

日本語: [README.ja.md](https://cdn.jsdelivr.net/npm/@kodakamasaru/iacview/README.ja.md)
