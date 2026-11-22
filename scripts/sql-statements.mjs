// Split PostgreSQL migrations without breaking quoted strings or function bodies.
export function sqlStatements(source) {
  const statements = [];
  let start = 0;
  let quote = null;
  let blockDepth = 0;
  let lineComment = false;
  let dollar = null;
  for (let i = 0; i < source.length; i++) {
    const c = source[i],
      next = source[i + 1];
    if (lineComment) {
      if (c === "\n") lineComment = false;
      continue;
    }
    if (blockDepth) {
      if (c === "/" && next === "*") {
        blockDepth++;
        i++;
      } else if (c === "*" && next === "/") {
        blockDepth--;
        i++;
      }
      continue;
    }
    if (dollar) {
      if (source.startsWith(dollar, i)) {
        i += dollar.length - 1;
        dollar = null;
      }
      continue;
    }
    if (quote) {
      if (c === quote) {
        if (next === quote) i++;
        else quote = null;
      } else if (c === "\\" && quote === "'") i++;
      continue;
    }
    if (c === "-" && next === "-") {
      lineComment = true;
      i++;
    } else if (c === "/" && next === "*") {
      blockDepth = 1;
      i++;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "$") {
      const match = source.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$/);
      if (match) {
        dollar = match[0];
        i += dollar.length - 1;
      }
    } else if (c === ";") {
      if (source.slice(start, i).trim())
        statements.push(source.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (quote || dollar || blockDepth)
    throw new Error("Unterminated SQL quote or comment");
  const tail = source.slice(start).trim();
  if (tail) statements.push(tail);
  return statements;
}
