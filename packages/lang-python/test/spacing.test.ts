import { describe, expect, it } from "vitest";
import { format, run } from "./helpers.js";

describe("python spacing", () => {
  it.each([
    ["x=f( a,b )", "x = f(a, b)"],
    ["x+=1", "x += 1"],
    ["def f( a,b = 1,*args,c : int=2,**kw )->None: pass", "def f(a, b=1, *args, c: int = 2, **kw) -> None: pass"],
    ["def f(a, / , b, * , c): pass", "def f(a, /, b, *, c): pass"],
    ["d={ 'a' :1 ,'b':[ 1,2 ]}", "d = {'a': 1, 'b': [1, 2]}"],
    ["f(a = -1, b = not x)", "f(a=-1, b=not x)"],
    ["if(a==1)and not(b): pass", "if (a == 1) and not (b): pass"],
    ["g = lambda x ,y=2 :x", "g = lambda x, y=2: x"],
    ["y = x**2 + a [1 :] [0]", "y = x**2 + a[1 :][0]"],
    ["z = x ** 2", "z = x ** 2"],
    ["if (n:=len(a))>1 : pass", "if (n := len(a)) > 1: pass"],
    ["from . import a ,b", "from . import a, b"],
    ["@ dec\ndef f(): pass", "@dec\ndef f(): pass"],
    ["t = (1 ,)", "t = (1,)"],
    ["a = 1 ;b = 2", "a = 1; b = 2"],
    ["first, * rest = x", "first, *rest = x"],
    ["print (a, * b)", "print(a, *b)"],
    ["v = a - - b", "v = a - -b"],
    ["w = a if b  else c", "w = a if b else c"],
    ["x = 1 .real", "x = 1 .real"],
    ["s = f'{ a+b !r}'", "s = f'{ a+b !r}'"],
    ["s = f\"{x['a']}\"", "s = f\"{x['a']}\""],
    ["x = 1# c", "x = 1  # c"],
    ["x = 1      #c", "x = 1      #c"],
    ["match = 1", "match = 1"],
    ["match x:\n  case P( y = 1 ):\n    pass\n  case [a, * b]:\n    pass", "match x:\n    case P(y=1):\n        pass\n    case [a, *b]:\n        pass"],
    // Forms the table above does not reach.
    ["x : int=1", "x: int = 1"],
    ["a = b if not ( c ) else d", "a = b if not (c) else d"],
    ["x = [ i for i in(1,2)if i in{3} ]", "x = [i for i in (1, 2) if i in {3}]"],
    ["def f(): return(1),-1", "def f(): return (1), -1"],
    ["x = y is  not  None and z not  in w", "x = y is not None and z not in w"],
    ["x = a . b ( ) [ 0 ]", "x = a.b()[0]"],
    ["x = a@b//c<<d&~e|f^g%h!=i<=j>=k", "x = a @ b // c << d & ~e | f ^ g % h != i <= j >= k"],
    ["from  ..a.b  import  (c as d)", "from ..a.b import (c as d)"],
    ["from .. import a", "from .. import a"],
    ["class A( B,metaclass = M ): pass", "class A(B, metaclass=M): pass"],
    ["with open( p ) as f : pass", "with open(p) as f: pass"],
    ["x = {** a,'b':1}", "x = {**a, 'b': 1}"],
    ["del  a [ 0 ]", "del a[0]"],
    ["x = await  f( )", "x = await f()"],
    ["def f(x: int,*, y: str='') -> dict[str,int]: pass", "def f(x: int, *, y: str = '') -> dict[str, int]: pass"],
    ["f(x for x in y)", "f(x for x in y)"],
    ["print >>sys.stderr", "print >> sys.stderr"],
    ["x = yield", "x = yield"],
    ["global  a ,b", "global a, b"],
    ["assert x ,'m'", "assert x, 'm'"],
    ["raise E( 1 )from  None", "raise E(1) from None"],
    ["x = (\n    a  # why\n)", "x = (\n    a  # why\n)"]
  ])("%s", async (before, after) => {
    expect(await format(before + "\n")).toBe(after + "\n");
  });

  // Newer than the local interpreter may be, so there is no program comparison here.
  it("handles a type alias or leaves it alone", async () => {
    const result = await run("type X=int\n");
    expect(result.formatted).toBe(result.ok ? "type X = int\n" : "type X=int\n");
  });
});
