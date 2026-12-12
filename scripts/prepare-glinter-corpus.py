"""Rebuild Glinter's attributed query and topic files.

Requires Python 3 and DuckDB. Downloads a compact Natural Questions mirror
and Wikimedia's monthly English Wikipedia pageview leaders for 2023–2025.
"""
import concurrent.futures
import json
import re
import tempfile
import urllib.request
from urllib.error import HTTPError
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[1] / 'public/models'
AGENT = 'GlinterCorpusBuilder/1.0 (https://github.com/PletzelOnYT/PletzelGo)'
MIRROR = 'https://huggingface.co/datasets/malteos/natural-questions/resolve/main/data/train-00000-of-00001.parquet'
VALID = re.compile(r"[a-zA-Z0-9 ,.?\'():/-]{3,120}\Z")

def request(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': AGENT}), timeout=30) as response:
        return response.read()

with tempfile.NamedTemporaryFile(suffix='.parquet') as file:
    file.write(request(MIRROR))
    file.flush()
    questions = duckdb.sql(f"select query from read_parquet('{file.name}')").fetchall()
queries = sorted({q.strip().lower() for (q,) in questions if isinstance(q, str) and VALID.fullmatch(q.strip())})
(ROOT / 'queries.json').write_text(json.dumps(queries, separators=(',', ':')) + '\n')

def monthly_titles(year_month):
    year, month = year_month
    url = f'https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia.org/all-access/{year}/{month:02d}/all-days'
    try:
        data = json.loads(request(url))
    except HTTPError as error:
        if error.code != 404:
            raise
        print(f'No pageview list for {year}-{month:02d}; skipping')
        return []
    return [(row['article'], row['views']) for row in data['items'][0]['articles']]

months = [(year, month) for year in (2023, 2024, 2025) for month in range(1, 13)]
with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
    lists = list(pool.map(monthly_titles, months))
popularity = {}
for titles in lists:
    for title, views in titles:
        if ':' in title or title == 'Main_Page' or len(title) > 100 or not VALID.fullmatch(title.replace('_', ' ')):
            continue
        name = title.replace('_', ' ').lower()
        popularity[name] = popularity.get(name, 0) + views
topic_file = ROOT / 'topics.json'
existing_topics = json.loads(topic_file.read_text()) if topic_file.exists() else []
topics = sorted(set(popularity) | set(existing_topics))
topic_file.write_text(json.dumps(topics, separators=(',', ':')) + '\n')
(ROOT / 'topic-popularity.json').write_text(json.dumps(popularity, sort_keys=True, separators=(',', ':')) + '\n')
print(f'{len(queries):,} questions; {len(topics):,} topics')
