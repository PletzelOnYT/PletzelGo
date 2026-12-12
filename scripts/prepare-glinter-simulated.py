"""Extract a deterministic, compact sample of licensed simulated queries.

Usage: python3 scripts/prepare-glinter-simulated.py /path/to/train-00000-of-00045.parquet
Requires DuckDB. Source: hotchpotch/wikipedia-english-ir-simulated-search-queries.
"""
import json
import random
import re
import sys
from pathlib import Path

import duckdb

if len(sys.argv) != 2:
    raise SystemExit(__doc__)
source = Path(sys.argv[1]).resolve()
if not source.is_file():
    raise SystemExit(f'Missing Parquet shard: {source}')
query = f"SELECT query FROM read_parquet('{str(source).replace(chr(39), chr(39) * 2)}') WHERE mode=0 AND clean_or_noisy=0 AND length(query)<=55"
rows = [value for (value,) in duckdb.sql(query).fetchall()]
valid = re.compile(r"[a-zA-Z0-9 ,.?\'():/-]{8,55}\Z")
rows = sorted({text.strip().lower() for text in rows if valid.fullmatch(text.strip())})
random.Random(2303).shuffle(rows)
selected = sorted(rows[:100000])
output = Path(__file__).resolve().parents[1] / 'public/models/simulated.json'
output.write_text(json.dumps(selected, separators=(',', ':')) + '\n')
print(f'{len(selected):,} clean direct simulated queries')
