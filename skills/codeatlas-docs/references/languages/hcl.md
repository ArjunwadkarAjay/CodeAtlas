# Documenting HCL and Terraform

Covers: HCL (`.tf`, `.hcl`, `.tfvars`).

## Standard

- [Terraform style guide](https://developer.hashicorp.com/terraform/language/style)
- [Terraform variables: description](https://developer.hashicorp.com/terraform/language/values/variables)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

Put `description` on every `variable` and `output` (shown in docs and `terraform-docs`). Use `#` comments above resources and modules for the why; a header comment at the top of each file or module README.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | `description` first sentence; header comment first line. |
| Purpose / How | Comment above the resource: what it provisions and why this shape. |
| Inputs | `variable "x" { description = "…", type = …, default = … }`. |
| Output | `output "x" { description = "…" }`. |
| Errors | `validation { error_message = "…" }` blocks. |
| Side effects | Comment: costs, replacement on change (`lifecycle`), blast radius. |
| Example | README usage block (terraform-docs). |
| Other | `deprecated` in `variable`/`output` (1.7+). |

## Examples

Function:

```hcl
variable "hold_minutes" {
  description = "How long a stock hold lasts before it expires, in minutes."
  type        = number
  default     = 15

  validation {
    condition     = var.hold_minutes >= 1 && var.hold_minutes <= 60
    error_message = "hold_minutes must be between 1 and 60."
  }
}
```

Type / data:

```hcl
# Stock holds table. On-demand billing: cost follows traffic. Changing the hash key
# replaces the table (data loss): migrate with a new table instead.
resource "aws_dynamodb_table" "holds" {
```

File / module / package:

```hcl
# holds.tf — storage and expiry job for checkout stock holds.
# Inputs: hold_minutes, table_name. Outputs: table_arn.
```

## Checks

`terraform fmt`, `tflint` (`terraform_documented_variables`, `terraform_documented_outputs`), `terraform-docs`. Code Atlas lists HCL files in the graph without a grammar rule.

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Every variable and output needs a `description`.
- Say when a change replaces or destroys the resource.
- Keep examples in the module README.
