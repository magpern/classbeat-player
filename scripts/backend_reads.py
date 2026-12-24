"""Reads one module of the backend by its syntax tree: which settings it asks the environment for.

Pure: the text in, names and problems out (used by check-backend-settings.py, #1305). It sees a
read whatever condition it stands under. A module that makes settings (a loader) may take the
process's environment only as `os.environ if env is None else env`, and may only ask that mapping
for a name or test it against None; any other use is a problem. A read straight from the process's
environment is a problem unless the caller allows that name. A read that does not name the
environment in the module itself (getattr on `os`, a library, a subprocess) is not seen.
"""

from __future__ import annotations

import ast
from collections.abc import Collection, Iterator

# The members of `os` that give the environment.
_MAPPINGS = {"environ", "environb"}
_FUNCTIONS = {"getenv", "getenvb"}


def read_settings(
    source: str, *, loader: bool, direct: Collection[str] = ()
) -> tuple[set[str], list[str]]:
    """The setting names `source` reads, and what is wrong with how it reads them."""
    module = _Module(ast.parse(source))
    # Per function that takes the mapping: the names it has there.
    aliases: dict[ast.AST, set[str]] = {}
    for node in module.nodes:
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            module.imported(node)
        elif (
            isinstance(node, ast.Attribute)
            and isinstance(node.value, ast.Name)
            and node.value.id == "os"
        ):
            if node.attr in _MAPPINGS:
                alias = module.default_of(node) if loader else None
                if alias is not None:
                    aliases.setdefault(module.function_of(node), set()).update(alias)
                else:
                    module.direct_read(node, direct)
            elif node.attr in _FUNCTIONS:
                module.direct_call(node, direct)
    for function, names in aliases.items():
        for node in ast.walk(function):
            if isinstance(node, ast.Name) and node.id in names and isinstance(node.ctx, ast.Load):
                module.mapping_use(node)
    return module.names, module.problems


class _Module:
    def __init__(self, tree: ast.Module) -> None:
        self.nodes = list(ast.walk(tree))
        self.parents = {child: node for node in self.nodes for child in ast.iter_child_nodes(node)}
        self.names: set[str] = set()
        self.problems: list[str] = []
        self.constants: dict[str, set[str]] = {}
        for statement in tree.body:
            target, value = _assignment(statement)
            found = None if value is None else self.text(value, statement)
            if isinstance(target, ast.Name) and found is not None:
                self.constants[target.id] = found

    def problem(self, node: ast.AST, what: str) -> None:
        self.problems.append(f"line {getattr(node, 'lineno', 0)}: {what}")

    def function_of(self, node: ast.AST) -> ast.AST:
        """The function around `node`, else the module."""
        while node in self.parents:
            node = self.parents[node]
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                break
        return node

    def imported(self, node: ast.Import | ast.ImportFrom) -> None:
        if isinstance(node, ast.ImportFrom):
            taken = {alias.name for alias in node.names} & (_MAPPINGS | _FUNCTIONS | {"*"})
            if node.module == "os" and taken:
                self.problem(node, "takes the environment out of `os` by name")
        elif any(alias.name == "os" and alias.asname not in (None, "os") for alias in node.names):
            self.problem(node, "imports `os` under another name")

    def default_of(self, node: ast.Attribute) -> set[str] | None:
        """For `x = os.environ if env is None else env`: the names that then hold the mapping."""
        choice = self.parents.get(node)
        if not (
            isinstance(choice, ast.IfExp)
            and choice.body is node
            and isinstance(choice.orelse, ast.Name)
        ):
            return None
        test = choice.test
        if not (
            isinstance(test, ast.Compare)
            and isinstance(test.left, ast.Name)
            and test.left.id == choice.orelse.id
            and isinstance(test.ops[0], ast.Is)
            and isinstance(test.comparators[0], ast.Constant)
            and test.comparators[0].value is None
        ):
            return None
        target, _ = _assignment(self.parents.get(choice))
        return {target.id, choice.orelse.id} if isinstance(target, ast.Name) else None

    def key_of(self, node: ast.AST) -> tuple[ast.expr | None, bool]:
        """The key `node` (the mapping) is asked for, and whether it is asked for one at all."""
        parent = self.parents.get(node)
        if isinstance(parent, ast.Attribute) and parent.attr == "get":
            call = self.parents.get(parent)
            if isinstance(call, ast.Call) and call.func is parent and call.args:
                return call.args[0], True
        if isinstance(parent, ast.Subscript) and parent.value is node:
            return parent.slice, True
        if isinstance(parent, ast.Compare) and isinstance(parent.ops[0], (ast.In, ast.NotIn)):
            if parent.comparators[0] is node:
                return parent.left, True
        return None, False

    def direct_read(self, node: ast.Attribute, allowed: Collection[str]) -> None:
        key, asked = self.key_of(node)
        if asked and key is not None:
            self.direct(key, allowed)
        else:
            self.problem(node, "uses the process's environment in a way this check cannot follow")

    def direct_call(self, node: ast.Attribute, allowed: Collection[str]) -> None:
        call = self.parents.get(node)
        if isinstance(call, ast.Call) and call.func is node and call.args:
            self.direct(call.args[0], allowed)
        else:
            self.problem(node, "uses os.getenv in a way this check cannot follow")

    def direct(self, key: ast.expr, allowed: Collection[str]) -> None:
        for name in self.asked(key):
            if name not in allowed:
                self.problem(key, f"reads {name} straight from the process's environment")

    def mapping_use(self, node: ast.Name) -> None:
        key, asked = self.key_of(node)
        parent = self.parents.get(node)
        if asked and key is not None:
            self.asked(key)
        elif not (
            # The default above, `env is None`, and the look for any setting of a prefix.
            (isinstance(parent, ast.IfExp) and parent.orelse is node)
            or (isinstance(parent, ast.Compare) and isinstance(parent.ops[0], (ast.Is, ast.IsNot)))
            or (isinstance(parent, ast.Attribute) and parent.attr == "items")
        ):
            self.problem(
                node, "passes the environment on, or uses it in a way this check cannot follow"
            )

    def asked(self, key: ast.expr) -> set[str]:
        found = self.text(key, key)
        if found is None:
            self.problem(key, "reads a setting whose name this check cannot tell")
            return set()
        self.names |= found
        return found

    def text(self, node: ast.expr, at: ast.AST) -> set[str] | None:
        """Every string `node` can be: a literal, a constant, a loop over literals, or their sum."""
        if isinstance(node, ast.Constant):
            return {node.value} if isinstance(node.value, str) else None
        if isinstance(node, ast.Name):
            for loop_target, over in self.loops(at):
                if isinstance(loop_target, ast.Name) and loop_target.id == node.id:
                    if not isinstance(over, (ast.Tuple, ast.List)):
                        return None
                    found = [self.text(item, at) for item in over.elts]
                    return None if None in found else set().union(*[f for f in found if f])
            return self.constants.get(node.id)
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
            left, right = self.text(node.left, at), self.text(node.right, at)
            if left is None or right is None:
                return None
            return {a + b for a in left for b in right}
        return None

    def loops(self, node: ast.AST) -> Iterator[tuple[ast.expr, ast.expr]]:
        """The `for` targets around `node`, and what each runs over, nearest first."""
        while node in self.parents:
            node = self.parents[node]
            if isinstance(node, (ast.For, ast.AsyncFor)):
                yield node.target, node.iter
            elif isinstance(node, (ast.ListComp, ast.SetComp, ast.GeneratorExp, ast.DictComp)):
                for part in node.generators:
                    yield part.target, part.iter


def _assignment(node: ast.AST | None) -> tuple[ast.expr | None, ast.expr | None]:
    """The single target and the value of an assignment, else nothing."""
    if isinstance(node, ast.Assign) and len(node.targets) == 1:
        return node.targets[0], node.value
    if isinstance(node, ast.AnnAssign):
        return node.target, node.value
    return None, None
