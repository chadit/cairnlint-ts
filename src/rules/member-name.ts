import { AST_NODE_TYPES, type TSESLint, type TSESTree } from "@typescript-eslint/utils";

/** Names a class or object-literal member the way its source spells it, `#` included for a private name. */
export function memberName(
  sourceCode: Readonly<TSESLint.SourceCode>,
  member: TSESTree.MethodDefinition | TSESTree.PropertyDefinition | TSESTree.Property,
): string {
  if (member.key.type === AST_NODE_TYPES.Identifier) {
    return member.key.name;
  }

  if (member.key.type === AST_NODE_TYPES.PrivateIdentifier) {
    return `#${member.key.name}`;
  }

  return sourceCode.getText(member.key);
}
