#!/usr/bin/env python3
"""ref-view/ref-view.html(레퍼런스 뷰)을 index.html 안의 REF_SRC 문자열로 다시 넣는다.
레퍼런스 뷰를 고친 뒤 저장소 루트에서:  python3 ref-view/inline.py"""
import json, os, re
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = open(os.path.join(root, 'ref-view', 'ref-view.html'), encoding='utf-8').read()
lit = json.dumps(src, ensure_ascii=False).replace('</', '<\\/').replace('<!--', '<\\!--')
p = os.path.join(root, 'index.html')
s = open(p, encoding='utf-8').read()
new, n = re.subn(r'^var REF_SRC=.*;$', lambda m: 'var REF_SRC=' + lit + ';', s, count=1, flags=re.M)
assert n == 1, 'REF_SRC 줄을 찾지 못함'
open(p, 'w', encoding='utf-8').write(new)
print('REF_SRC 갱신:', len(src), '글자')
