"""Reads one module of the backend by its syntax tree: which settings it asks the environment for.

Pure: the text in, names and problems out (used by check-backend-settings.py, #1305). The rule:

- The module may not name the environment (`environ`, `environb`, `getenv`, `getenvb`, `putenv`) as
  a name, an attribute or an import, from any module. There are two exceptions. A loader may take it
  as `x = os.environ if y is None else y`. A module on the caller's short list may call
  `os.environ.get` for the one name listed for it.
- In the function that takes it, the mapping (`x` and `y`) may only be asked `.get(name)`, `[name]`
  or `name in`, tested `is None` or `is not None`, and looked through as
  `any(key.startswith(prefix) and value.strip() for key, value in x.items())`. A name is a string
  literal, a module's constant, a `for` over literals, or a sum of these.
"""

from __future__ import annotations

import ast
from collections.abc import Collection, Iterator

_WORDS = {"environ", "environb", "getenv", "getenvb", "putenv"}


def read_settings(
    source: str, *, loader: bool, direct: Collection[str] = ()
) -> tuple[set[str], list[str]]:
    """The setting names `source` reads, and what in it breaks the rule. `direct`: the names this
    module may ask `os.environ.get` for."""
    module = _Module(ast.parse(source))
    # Per function that takes the mapping: the names it has there.
    mappings: dict[ast.AST, set[str]] = {}
    for node in module.nodes:
        word = _word(node)
        if word is None:
            continue
        taken = module.default_of(node) if loader else None
        if taken is not None:
            mappings.setdefault(module.function_of(node), set()).update(taken)
        elif not module.listed_read(node, direct):
            module.problem(node, f"names the environment (`{word}`)")
    for function, names in mappings.items():
        for node in ast.walk(function):
            if isinstance(node, ast.Name) and node.id in names and isinstance(node.ctx, ast.Load):
                module.mapping_use(node)
    return module.names, module.problems


def _word(node: ast.AST) -> str | None:
    """The word for the environment that `node` names, if it names one."""
    if isinstance(node, ast.Name):
        words = [node.id]
    elif isinstance(node, ast.Attribute):
        words = [node.attr]
    elif isinstance(node, ast.alias):
        words = [*node.name.split("."), node.asname or ""]
    elif isinstance(node, ast.ImportFrom):
        words = (node.module or "").split(".")
    else:
        return None
    return next((word for word in words if word in _WORDS), None)


def _is_environ(node: ast.AST) -> bool:
    return (
        isinstance(node, ast.Attribute)
        and node.attr == "environ"
        and isinstance(node.value, ast.Name)
        and node.value.id == "os"
    )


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

    def default_of(self, node: ast.AST) -> set[str] | None:
        """For `x = os.environ if y is None else y`: the names that then hold the mapping."""
        choice = self.parents.get(node)
        if not (
            _is_environ(node)
            and isinstance(choice, ast.IfExp)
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

    def listed_read(self, node: ast.AST, allowed: Collection[str]) -> bool:
        """Whether `node` is the `os.environ` of `os.environ.get(<an allowed name>, ...)`."""
        attribute = self.parents.get(node)
        if not (_is_environ(node) and isinstance(attribute, ast.Attribute)):
            return False
        call = self.parents.get(attribute)
        if not (attribute.attr == "get" and isinstance(call, ast.Call) and call.args):
            return False
        found = self.text(call.args[0], call)
        if not found or not found <= set(allowed):
            return False
        self.names |= found
        return True

    def mapping_use(self, node: ast.Name) -> None:
        key, asked = self.key_of(node)
        parent = self.parents.get(node)
        if asked and key is not None:
            self.asked(key)
        elif not (
            # The default above, `y is None`, and the look for any setting of a prefix.
            (isinstance(parent, ast.IfExp) and parent.orelse is node)
            or (
                isinstance(parent, ast.Compare)
                and isinstance(parent.ops[0], (ast.Is, ast.IsNot))
                and isinstance(parent.comparators[0], ast.Constant)
                and parent.comparators[0].value is None
            )
            or self.prefix_look(node)
        ):
            self.problem(node, "uses the environment's mapping in a form the rule does not allow")

    def prefix_look(self, node: ast.Name) -> bool:
        """`any(k.startswith(prefix) and v.strip() for k, v in <node>.items())`, exactly."""
        items = self.parents.get(node)
        call = self.parents.get(items) if items else None
        part = self.parents.get(call) if call else None
        loop = self.parents.get(part) if part else None
        outer = self.parents.get(loop) if loop else None
        if not (
            isinstance(items, ast.Attribute)
            and items.attr == "items"
            and isinstance(call, ast.Call)
            and not call.args
            and isinstance(part, ast.comprehension)
            and part.iter is call
            and not part.ifs
            and isinstance(loop, ast.GeneratorExp)
            and len(loop.generators) == 1
            and isinstance(outer, ast.Call)
            and ast.unparse(outer.func) == "any"
        ):
            return False
        target, test = part.target, loop.elt
        if not (isinstance(target, ast.Tuple) and len(target.elts) == 2):
            return False
        if not (isinstance(test, ast.BoolOp) and isinstance(test.op, ast.And)):
            return False
        key, value = (ast.unparse(element) for element in target.elts)
        first, rest = test.values[0], [ast.unparse(v) for v in test.values[1:]]
        return (
            isinstance(first, ast.Call)
            and ast.unparse(first.func) == f"{key}.startswith"
            and len(first.args) == 1
            and self.text(first.args[0], first) is not None
            and rest == [f"{value}.strip()"]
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
