// Terraform の式の文法。中間形の参照のうち、リソースを指さない頭の名前
export const NON_RESOURCE_ROOTS = new Set(['each', 'count', 'path', 'self', 'terraform']);
