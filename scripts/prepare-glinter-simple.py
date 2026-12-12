"""Extract concise Simple English Wikipedia titles for Glinter.

Usage: python3 scripts/prepare-glinter-simple.py /path/to/simplewiki-latest-all-titles-in-ns0.gz
Source: Wikimedia Simple English Wikipedia title dump (CC BY-SA 4.0).
"""
import collections
import gzip
import json
import re
import sys
from pathlib import Path

if len(sys.argv) != 2:
    raise SystemExit(__doc__)
root = Path(__file__).resolve().parents[1] / 'public/models'
questions = json.loads((root / 'queries.json').read_text())
questions += json.loads((root / 'simulated.json').read_text())
frequency = collections.Counter(word for query in questions for word in re.findall('[a-z]+', query))
valid = re.compile(r"[A-Za-z0-9 ,.?\'():/-]{3,90}\Z")
topics = set()
with gzip.open(sys.argv[1], 'rt') as file:
    next(file)  # page_title header
    for line in file:
        title = line.strip().replace('_', ' ').lower()
        if len(title) > 35 or '(' in title or not valid.fullmatch(title):
            continue
        words = title.split()
        if len(words) == 1 or (len(words) == 2 and frequency[words[0]] >= 5):
            topics.add(title)
(root / 'simple-topics.json').write_text(json.dumps(sorted(topics), separators=(',', ':')) + '\n')
print(f'{len(topics):,} concise article titles')
