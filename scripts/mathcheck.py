#!/usr/bin/env python3
"""Independent maths check using SymPy. Reads a JSON list of checks on stdin, prints a JSON result per check.
Check kinds:
  {"kind":"derivative","expr":"x**2*exp(3*x)","result":"x*exp(3*x)*(2+3*x)","var":"x"}
  {"kind":"integral","expr":"2*x*exp(x**2)","result":"exp(x**2)","var":"x"}      (antiderivative, constant ignored)
  {"kind":"equal","a":"sin(x)**2+cos(x)**2","b":"1"}
  {"kind":"solve","eq":"x**2-5*x+6","var":"x","solutions":["2","3"]}                (eq = 0)
  {"kind":"value","expr":"3*4+2","result":"14"}
Write powers as ** and functions as sin, cos, exp, log (natural). Exit code 0 only if every check passes."""
import sys, json
from sympy import symbols, sympify, diff, simplify, solve, Eq, N, E, pi
from sympy.parsing.sympy_parser import parse_expr, standard_transformations, implicit_multiplication_application, convert_xor
T = standard_transformations + (implicit_multiplication_application, convert_xor)
def P(s): return parse_expr(str(s), transformations=T, local_dict={"e": E, "pi": pi})
def same(a, b):
    d = simplify(a - b)
    if d == 0: return True
    try: return abs(complex(N(d, 30))) < 1e-9
    except Exception: return False
def run(c):
    k = c.get("kind"); v = symbols(c.get("var", "x"))
    if k == "derivative": return same(diff(P(c["expr"]), v), P(c["result"]))
    if k == "integral": return same(diff(P(c["result"]), v), P(c["expr"]))
    if k == "equal": return same(P(c["a"]), P(c["b"]))
    if k == "value": return same(P(c["expr"]), P(c["result"]))
    if k == "solve":
        got = {simplify(s) for s in solve(Eq(P(c["eq"]), 0), v)}
        want = {simplify(P(s)) for s in c["solutions"]}
        return len(got) == len(want) and all(any(same(g, w) for w in want) for g in got)
    raise ValueError(f"unknown kind {k}")
out = []
for c in json.load(sys.stdin):
    try: out.append({"ok": bool(run(c)), "check": c})
    except Exception as e: out.append({"ok": False, "error": str(e), "check": c})
print(json.dumps(out)); sys.exit(0 if all(o["ok"] for o in out) else 1)
