import * as t from "@babel/types";

const BINARY_PRECEDENCE: Record<string, number> = {
  "||": 1,
  "??": 1,
  "&&": 2,
  "|": 3,
  "^": 4,
  "&": 5,
  "==": 6,
  "!=": 6,
  "===": 6,
  "!==": 6,
  "<": 7,
  "<=": 7,
  ">": 7,
  ">=": 7,
  in: 7,
  instanceof: 7,
  "<<": 8,
  ">>": 8,
  ">>>": 8,
  "+": 9,
  "-": 9,
  "*": 10,
  "/": 10,
  "%": 10,
  "**": 11
};

export function getPrecedence(node: t.Node): number {
  if (node.type === "BinaryExpression" || node.type === "LogicalExpression") {
    return BINARY_PRECEDENCE[node.operator] ?? 0;
  }
  if (node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression") {
    return 0;
  }
  return 20;
}

/** Determines whether an expression requires parentheses inside its parent AST node. */
export function needsParens(node: t.Expression | t.TSType, parent?: t.Node, key?: string): boolean {
  if (!parent) {
    return false;
  }

  // Object literal or function expression at start of ExpressionStatement / ArrowFunction body
  if (
    parent.type === "ArrowFunctionExpression" &&
    key === "body" &&
    (node.type === "ObjectExpression" || node.type === "SequenceExpression")
  ) {
    return true;
  }

  if (parent.type === "ExpressionStatement" && key === "expression") {
    if (
      node.type === "ObjectExpression" ||
      node.type === "FunctionExpression" ||
      node.type === "ClassExpression" ||
      node.type === "SequenceExpression"
    ) {
      return true;
    }
  }

  // Callee of CallExpression / NewExpression / OptionalCallExpression
  if (
    (parent.type === "CallExpression" ||
      parent.type === "OptionalCallExpression" ||
      parent.type === "NewExpression") &&
    key === "callee"
  ) {
    if (
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression" ||
      node.type === "ClassExpression" ||
      node.type === "ConditionalExpression" ||
      node.type === "BinaryExpression" ||
      node.type === "LogicalExpression" ||
      node.type === "UnaryExpression" ||
      node.type === "UpdateExpression" ||
      node.type === "AwaitExpression" ||
      node.type === "AssignmentExpression" ||
      node.type === "SequenceExpression" ||
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression" ||
      node.type === "TSTypeAssertion"
    ) {
      return true;
    }
    if (parent.type === "NewExpression" && node.type === "CallExpression") {
      return true;
    }
  }

  // Object of MemberExpression / OptionalMemberExpression
  if (
    (parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") &&
    key === "object"
  ) {
    if (
      node.type === "NumericLiteral" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression" ||
      node.type === "ClassExpression" ||
      node.type === "ObjectExpression" ||
      node.type === "BinaryExpression" ||
      node.type === "LogicalExpression" ||
      node.type === "ConditionalExpression" ||
      node.type === "UnaryExpression" ||
      node.type === "UpdateExpression" ||
      node.type === "AwaitExpression" ||
      node.type === "AssignmentExpression" ||
      node.type === "SequenceExpression" ||
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression" ||
      node.type === "TSTypeAssertion"
    ) {
      return true;
    }
  }

  // Binary & Logical precedence (including ?? mixed with && or ||)
  if (
    (node.type === "BinaryExpression" || node.type === "LogicalExpression") &&
    (parent.type === "BinaryExpression" || parent.type === "LogicalExpression")
  ) {
    if (
      node.type === "LogicalExpression" &&
      parent.type === "LogicalExpression" &&
      ((node.operator === "??" && (parent.operator === "||" || parent.operator === "&&")) ||
        (parent.operator === "??" && (node.operator === "||" || node.operator === "&&")))
    ) {
      return true;
    }

    const nodePrec = getPrecedence(node);
    const parentPrec = getPrecedence(parent);
    if (nodePrec < parentPrec) {
      return true;
    }
    if (nodePrec === parentPrec && key === "right") {
      if (node.type === "BinaryExpression" && parent.type === "BinaryExpression") {
        if (parent.operator === "**" && key === "right") {
          return false;
        }
        if (node.operator !== parent.operator || parent.operator === "-" || parent.operator === "/" || parent.operator === "%") {
          return true;
        }
      }
    }
    if (parent.type === "BinaryExpression" && parent.operator === "**" && key === "left") {
      return true;
    }
  }

  // Unary / Await / Update wrapping lower-precedence expressions
  if (
    (parent.type === "UnaryExpression" || parent.type === "AwaitExpression") &&
    key === "argument"
  ) {
    if (
      node.type === "BinaryExpression" ||
      node.type === "LogicalExpression" ||
      node.type === "ConditionalExpression" ||
      node.type === "AssignmentExpression" ||
      node.type === "SequenceExpression" ||
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression"
    ) {
      return true;
    }
  }

  // Exponentiation base cannot be unparenthesized UnaryExpression
  if (parent.type === "BinaryExpression" && parent.operator === "**" && key === "left") {
    if (node.type === "UnaryExpression" || node.type === "AwaitExpression") {
      return true;
    }
  }

  // Conditional expression inside binary/logical/unary/spread
  if (node.type === "ConditionalExpression") {
    if (
      parent.type === "BinaryExpression" ||
      parent.type === "LogicalExpression" ||
      (parent.type === "ConditionalExpression" && key === "test")
    ) {
      return true;
    }
  }

  // TSUnionType / TSIntersectionType inside TSArrayType / TSFunctionType return
  if (
    (node.type === "TSUnionType" || node.type === "TSIntersectionType" || node.type === "TSFunctionType") &&
    parent.type === "TSArrayType"
  ) {
    return true;
  }

  // TSAsExpression / TSSatisfiesExpression inside Binary/Logical/Conditional
  if (
    (node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression") &&
    (parent.type === "BinaryExpression" ||
      parent.type === "LogicalExpression" ||
      parent.type === "ConditionalExpression")
  ) {
    return true;
  }

  return false;
}
