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

function containsCallExpression(node: t.Node): boolean {
  let cur: t.Node | undefined = node;
  while (cur) {
    if (cur.type === "CallExpression" || cur.type === "OptionalCallExpression") {
      return true;
    }
    if (cur.type === "MemberExpression" || cur.type === "OptionalMemberExpression") {
      cur = cur.object;
      continue;
    }
    break;
  }
  return false;
}

function leftmostUnwrappedNode(node: t.Node): t.Node {
  let cur: t.Node = node;
  while (true) {
    let next: t.Node | undefined;
    let key: string | undefined;
    if (cur.type === "MemberExpression" || cur.type === "OptionalMemberExpression") {
      next = cur.object;
      key = "object";
    } else if (cur.type === "CallExpression" || cur.type === "OptionalCallExpression") {
      next = cur.callee;
      key = "callee";
    } else if (cur.type === "TaggedTemplateExpression") {
      next = cur.tag;
      key = "tag";
    } else if (
      cur.type === "BinaryExpression" ||
      cur.type === "LogicalExpression" ||
      cur.type === "AssignmentExpression"
    ) {
      next = cur.left;
      key = "left";
    } else if (cur.type === "ConditionalExpression") {
      next = cur.test;
      key = "test";
    } else if (cur.type === "SequenceExpression") {
      next = cur.expressions[0];
    } else if (cur.type === "UpdateExpression" && !cur.prefix) {
      next = cur.argument;
      key = "argument";
    } else if (
      cur.type === "TSAsExpression" ||
      cur.type === "TSSatisfiesExpression" ||
      cur.type === "TSNonNullExpression" ||
      cur.type === "TSInstantiationExpression"
    ) {
      next = cur.expression;
      key = "expression";
    } else {
      return cur;
    }
    if (!next || (t.isExpression(next) && needsParens(next, cur, key))) {
      return cur;
    }
    cur = next;
  }
}

/** Determines whether an expression requires parentheses inside its parent AST node. */
export function needsParens(
  node: t.Expression | t.TSType,
  parent?: t.Node,
  key?: string,
  inForInitializer = false
): boolean {
  if (!parent) {
    return false;
  }
  if (inForInitializer && node.type === "BinaryExpression" && node.operator === "in") {
    return true;
  }

  // Object literal or function expression at start of ExpressionStatement / ArrowFunction body
  if (parent.type === "ArrowFunctionExpression" && key === "body") {
    if (node.type === "ObjectExpression" || node.type === "SequenceExpression") {
      return true;
    }
    if (leftmostUnwrappedNode(node).type === "ObjectExpression") {
      return true;
    }
  }

  if (parent.type === "ExpressionStatement" && key === "expression") {
    const left = leftmostUnwrappedNode(node);
    if (
      node.type === "ObjectExpression" ||
      node.type === "FunctionExpression" ||
      node.type === "ClassExpression" ||
      node.type === "SequenceExpression" ||
      left.type === "ObjectExpression" ||
      left.type === "FunctionExpression" ||
      left.type === "ClassExpression" ||
      left.type === "ObjectPattern"
    ) {
      return true;
    }
  }

  if (parent.type === "Decorator" && key === "expression") {
    if (
      node.type !== "Identifier" &&
      node.type !== "MemberExpression" &&
      node.type !== "CallExpression" &&
      node.type !== "OptionalMemberExpression" &&
      node.type !== "OptionalCallExpression"
    ) {
      return true;
    }
  }

  if ((parent.type === "ClassDeclaration" || parent.type === "ClassExpression") && key === "superClass") {
    if (
      node.type === "BinaryExpression" ||
      node.type === "LogicalExpression" ||
      node.type === "ConditionalExpression" ||
      node.type === "AssignmentExpression" ||
      node.type === "SequenceExpression" ||
      node.type === "ArrowFunctionExpression" ||
      node.type === "UnaryExpression" ||
      node.type === "UpdateExpression" ||
      node.type === "AwaitExpression" ||
      node.type === "YieldExpression" ||
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression"
    ) {
      return true;
    }
  }

  if (parent.type === "ForOfStatement" && key === "left") {
    if (node.type === "Identifier" && node.name === "async") {
      return true;
    }
  }

  if (parent.type === "TaggedTemplateExpression" && key === "tag") {
    if (
      node.type === "BinaryExpression" ||
      node.type === "LogicalExpression" ||
      node.type === "ConditionalExpression" ||
      node.type === "UnaryExpression" ||
      node.type === "UpdateExpression" ||
      node.type === "AwaitExpression" ||
      node.type === "AssignmentExpression" ||
      node.type === "SequenceExpression" ||
      node.type === "ArrowFunctionExpression" ||
      node.type === "FunctionExpression" ||
      node.type === "ClassExpression" ||
      node.type === "YieldExpression" ||
      node.type === "OptionalMemberExpression" ||
      node.type === "OptionalCallExpression" ||
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression" ||
      node.type === "TSTypeAssertion"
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
      (parent.type === "CallExpression" || parent.type === "NewExpression") &&
      (node.type === "OptionalMemberExpression" || node.type === "OptionalCallExpression")
    ) {
      return true;
    }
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
      node.type === "YieldExpression" ||
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression" ||
      node.type === "TSTypeAssertion"
    ) {
      return true;
    }
    if (parent.type === "NewExpression" && containsCallExpression(node)) {
      return true;
    }
  }

  // Object of MemberExpression / OptionalMemberExpression
  if (
    (parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") &&
    key === "object"
  ) {
    if (
      parent.type === "MemberExpression" &&
      (node.type === "OptionalMemberExpression" ||
        node.type === "OptionalCallExpression" ||
        (node.type === "TSNonNullExpression" &&
          (node.expression.type === "OptionalMemberExpression" ||
            node.expression.type === "OptionalCallExpression")))
    ) {
      return true;
    }
    if (
      // Only the dot of `1.toString()` would be read as part of the number.
      (node.type === "NumericLiteral" && !parent.computed) ||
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
      node.type === "YieldExpression" ||
      node.type === "AssignmentExpression" ||
      node.type === "SequenceExpression" ||
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression" ||
      node.type === "TSTypeAssertion" ||
      node.type === "TSInstantiationExpression"
    ) {
      return true;
    }
  }

  // Lower-precedence expressions inside BinaryExpression / LogicalExpression
  if (parent.type === "BinaryExpression" || parent.type === "LogicalExpression") {
    if (
      node.type === "ArrowFunctionExpression" ||
      node.type === "AssignmentExpression" ||
      node.type === "SequenceExpression" ||
      node.type === "YieldExpression"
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
        if (
          node.operator !== parent.operator ||
          parent.operator === "+" ||
          parent.operator === "-" ||
          parent.operator === "*" ||
          parent.operator === "/" ||
          parent.operator === "%" ||
          parent.operator === "<<" ||
          parent.operator === ">>" ||
          parent.operator === ">>>" ||
          parent.operator === "==" ||
          parent.operator === "!=" ||
          parent.operator === "===" ||
          parent.operator === "!==" ||
          parent.operator === "<" ||
          parent.operator === "<=" ||
          parent.operator === ">" ||
          parent.operator === ">=" ||
          parent.operator === "in" ||
          parent.operator === "instanceof"
        ) {
          return true;
        }
      }
    }
    if (parent.type === "BinaryExpression" && parent.operator === "**" && key === "left") {
      return true;
    }
  }

  // Unary / Await / Update wrapping lower-precedence or colliding-sign expressions
  if (parent.type === "UnaryExpression" && key === "argument") {
    if (
      node.type === "UnaryExpression" &&
      ((parent.operator === "-" && node.operator === "-") ||
        (parent.operator === "+" && node.operator === "+"))
    ) {
      return true;
    }
    if (
      node.type === "UpdateExpression" &&
      node.prefix &&
      ((parent.operator === "-" && node.operator === "--") ||
        (parent.operator === "+" && node.operator === "++"))
    ) {
      return true;
    }
  }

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
      node.type === "ArrowFunctionExpression" ||
      node.type === "YieldExpression" ||
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression"
    ) {
      return true;
    }
  }

  // Exponentiation base cannot be unparenthesized UnaryExpression / AwaitExpression / TSTypeAssertion
  if (parent.type === "BinaryExpression" && parent.operator === "**" && key === "left") {
    if (
      node.type === "UnaryExpression" ||
      node.type === "AwaitExpression" ||
      node.type === "TSTypeAssertion"
    ) {
      return true;
    }
  }

  // Conditional expression and lower-precedence operands inside ConditionalExpression
  if (node.type === "ConditionalExpression") {
    if (
      parent.type === "BinaryExpression" ||
      parent.type === "LogicalExpression" ||
      (parent.type === "ConditionalExpression" && key === "test")
    ) {
      return true;
    }
  }

  if (parent.type === "ConditionalExpression") {
    if (
      key === "test" &&
      (node.type === "ArrowFunctionExpression" ||
        node.type === "AssignmentExpression" ||
        node.type === "SequenceExpression" ||
        node.type === "YieldExpression")
    ) {
      return true;
    }
    if ((key === "consequent" || key === "alternate") && node.type === "SequenceExpression") {
      return true;
    }
  }

  // SequenceExpression inside comma-delimited or assignment-like contexts
  if (node.type === "SequenceExpression") {
    if (
      (parent.type === "VariableDeclarator" && key === "init") ||
      (parent.type === "AssignmentExpression" && key === "right") ||
      (parent.type === "AssignmentPattern" && key === "right") ||
      parent.type === "ExportDefaultDeclaration" ||
      ((parent.type === "ClassProperty" ||
        parent.type === "ClassPrivateProperty" ||
        parent.type === "ClassAccessorProperty") &&
        key === "value") ||
      (parent.type === "ForOfStatement" && key === "right") ||
      parent.type === "CallExpression" ||
      parent.type === "OptionalCallExpression" ||
      parent.type === "NewExpression" ||
      parent.type === "ArrayExpression" ||
      (parent.type === "ObjectProperty" && (key === "value" || key === "key")) ||
      (key === "key" &&
        (parent.type === "ObjectMethod" ||
          parent.type === "ClassMethod" ||
          parent.type === "ClassPrivateMethod" ||
          parent.type === "ClassProperty" ||
          parent.type === "ClassAccessorProperty")) ||
      parent.type === "SpreadElement" ||
      (parent.type === "Decorator" && key === "expression")
    ) {
      return true;
    }
  }

  // TSUnionType / TSIntersectionType / TSFunctionType / TSConditionalType precedence in TS type operators
  if (
    (node.type === "TSUnionType" ||
      node.type === "TSIntersectionType" ||
      node.type === "TSFunctionType" ||
      node.type === "TSConstructorType" ||
      node.type === "TSConditionalType") &&
    (parent.type === "TSArrayType" ||
      parent.type === "TSTypeOperator" ||
      (parent.type === "TSIndexedAccessType" && key === "objectType"))
  ) {
    return true;
  }

  if (
    (node.type === "TSTypeOperator" || node.type === "TSInferType") &&
    (parent.type === "TSArrayType" ||
      (parent.type === "TSIndexedAccessType" && key === "objectType"))
  ) {
    return true;
  }

  if (
    (node.type === "TSFunctionType" ||
      node.type === "TSConstructorType" ||
      node.type === "TSConditionalType") &&
    (parent.type === "TSUnionType" || parent.type === "TSIntersectionType" ||
      (parent.type === "TSConditionalType" && (key === "checkType" || key === "extendsType")))
  ) {
    return true;
  }

  if (node.type === "TSUnionType" && parent.type === "TSIntersectionType") {
    return true;
  }

  if (parent.type === "TSNonNullExpression" && key === "expression") {
    if (
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression" ||
      node.type === "TSTypeAssertion" ||
      node.type === "BinaryExpression" ||
      node.type === "LogicalExpression" ||
      node.type === "ConditionalExpression" ||
      node.type === "UnaryExpression" ||
      node.type === "UpdateExpression" ||
      node.type === "AwaitExpression" ||
      node.type === "AssignmentExpression" ||
      node.type === "SequenceExpression" ||
      node.type === "ArrowFunctionExpression" ||
      node.type === "YieldExpression"
    ) {
      return true;
    }
  }

  // TSAsExpression / TSSatisfiesExpression wrapping lower-precedence expressions
  if (
    (parent.type === "TSAsExpression" || parent.type === "TSSatisfiesExpression") &&
    key === "expression"
  ) {
    if (
      node.type === "ArrowFunctionExpression" ||
      node.type === "ConditionalExpression" ||
      node.type === "AssignmentExpression" ||
      node.type === "SequenceExpression" ||
      node.type === "YieldExpression" ||
      node.type === "BinaryExpression" ||
      node.type === "LogicalExpression" ||
      node.type === "UnaryExpression" ||
      node.type === "AwaitExpression"
    ) {
      return true;
    }
  }

  // TSTypeAssertion wrapping lower-precedence expressions
  if (parent.type === "TSTypeAssertion" && key === "expression") {
    if (
      node.type === "BinaryExpression" ||
      node.type === "LogicalExpression" ||
      node.type === "ConditionalExpression" ||
      node.type === "AssignmentExpression" ||
      node.type === "SequenceExpression" ||
      node.type === "ArrowFunctionExpression" ||
      node.type === "YieldExpression"
    ) {
      return true;
    }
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
