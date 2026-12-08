const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

// Exercise the actual functions in the JSX monolith without mounting the app or touching a database.
const source = fs.readFileSync(path.join(__dirname, '../src/App.jsx'), 'utf8');
const ast = ts.createSourceFile('App.jsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JSX);
const declarations = new Map();
function collect(node) {
  if (ts.isFunctionDeclaration(node) && node.name) declarations.set(node.name.text, node);
  if (ts.isVariableStatement(node)) {
    for (const declaration of node.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name)) declarations.set(declaration.name.text, node);
    }
  }
}
for (const node of ast.statements) {
  collect(node);
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'App') {
    for (const child of node.body.statements) if (ts.isFunctionDeclaration(child)) collect(child);
  }
}
function loadFunctions(context, names) {
  const selected = new Set();
  function include(name) {
    if (Object.hasOwn(context, name)) return;
    const node = declarations.get(name);
    if (!node || selected.has(node)) return;
    selected.add(node);
    function visit(child) {
      if (ts.isIdentifier(child)) include(child.text);
      ts.forEachChild(child, visit);
    }
    ts.forEachChild(node, visit);
  }
  names.forEach(include);
  vm.runInContext([...selected].map(node => node.getText(ast)).join('\n'), context);
}

module.exports = { loadFunctions, vm };
