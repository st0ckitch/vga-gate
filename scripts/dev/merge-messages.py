"""Adds keys to messages/en.json and messages/ka.json: python3 scripts/dev/merge-messages.py file.json
The file holds {"en": {...}, "ka": {...}} with nested sections."""
import json, sys
def merge(a, b):
    for k, v in b.items():
        if isinstance(v, dict):
            merge(a.setdefault(k, {}), v)
        else:
            a[k] = v
add = json.load(open(sys.argv[1]))
for lang in ("en", "ka"):
    p = f"messages/{lang}.json"
    cur = json.load(open(p))
    merge(cur, add[lang])
    json.dump(cur, open(p, "w"), ensure_ascii=False, indent=2)
    open(p, "a").write("\n")
