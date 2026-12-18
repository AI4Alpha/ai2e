"""Python facts for the architecture map, read with the standard library ast module.

Input (stdin, JSON): {"files": [{"path": str, "text": str}, ...]}
Output (stdout, JSON): {"files": {path: {"status", "error"?, "imports", "classes"}}}
Never imports, executes or writes project code.
"""
import ast
import json
import sys

MAX_MEMBERS = 200


def dotted(node):
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        left = dotted(node.value)
        return left + "." + node.attr if left else None
    if isinstance(node, ast.Subscript):
        return dotted(node.value)
    if isinstance(node, ast.Call):
        return None
    return None


def class_info(node, prefix):
    members = []
    seen = set()

    def add(name, kind, line):
        if name in seen or len(members) >= MAX_MEMBERS:
            return
        seen.add(name)
        members.append({"name": name, "kind": kind, "line": line})

    for item in node.body:
        if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
            add(item.name, "constructor" if item.name == "__init__" else "method", item.lineno)
            if item.name == "__init__":
                for sub in ast.walk(item):
                    targets = []
                    if isinstance(sub, ast.Assign):
                        targets = sub.targets
                    elif isinstance(sub, (ast.AnnAssign, ast.AugAssign)):
                        targets = [sub.target]
                    for t in targets:
                        if isinstance(t, ast.Attribute) and isinstance(t.value, ast.Name) and t.value.id == "self":
                            add(t.attr, "property", t.lineno)
        elif isinstance(item, ast.Assign):
            for t in item.targets:
                if isinstance(t, ast.Name):
                    add(t.id, "property", item.lineno)
        elif isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name):
            add(item.target.id, "property", item.lineno)
    bases = []
    for b in node.bases:
        name = dotted(b)
        if name:
            bases.append({"name": name, "line": b.lineno})
    return {"name": prefix + node.name, "line": node.lineno, "bases": bases, "members": members}


def analyze(text):
    tree = ast.parse(text)
    imports = []
    classes = []

    def walk(body, prefix):
        for node in body:
            if isinstance(node, ast.ClassDef):
                classes.append(class_info(node, prefix))
                walk(node.body, prefix + node.name + ".")

    walk(tree.body, "")
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.append({"kind": "import", "module": alias.name, "level": 0, "line": node.lineno,
                                "names": [{"name": alias.name, "asname": alias.asname}]})
        elif isinstance(node, ast.ImportFrom):
            imports.append({"kind": "from", "module": node.module or "", "level": node.level or 0, "line": node.lineno,
                            "names": [{"name": a.name, "asname": a.asname} for a in node.names]})
    imports.sort(key=lambda i: i["line"])
    classes.sort(key=lambda c: c["line"])
    return {"status": "parsed", "imports": imports, "classes": classes}


def main():
    data = json.load(sys.stdin)
    out = {}
    for f in data.get("files", []):
        try:
            out[f["path"]] = analyze(f["text"])
        except SyntaxError as e:
            out[f["path"]] = {"status": "invalid", "error": {"message": str(e.msg)[:200], "line": e.lineno or 1}, "imports": [], "classes": []}
        except Exception as e:  # noqa: BLE001 - one bad file must not hide the others
            out[f["path"]] = {"status": "invalid", "error": {"message": type(e).__name__, "line": 1}, "imports": [], "classes": []}
    json.dump({"files": out}, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
