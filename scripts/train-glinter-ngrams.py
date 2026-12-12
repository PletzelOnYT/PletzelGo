"""Build Glinter's local character model from the existing licensed corpora.

The frozen validation and test queries are excluded by SHA-256. This script
uses only the Python standard library and writes a deterministic gzip file.
"""
import gzip
import hashlib
import json
import struct
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ALPHABET = ' abcdefghijklmnopqrstuvwxyz0123456789-?'
IDS = {character: index for index, character in enumerate(ALPHABET)}
OUTPUT = ROOT / 'public/models/glinter-ngrams.bin.gz'


def varint(number):
    while number >= 128:
        yield (number & 127) | 128
        number >>= 7
    yield number


def code(gram):
    value = 1
    for character in gram:
        value = value * 40 + character + 1
    return value


def main():
    excluded = set(json.loads((ROOT / 'tests/fixtures/glinter-exclusions.json').read_text())['queryHashes'])
    paths = [ROOT / f'public/models/{name}.json' for name in ('queries', 'topics', 'simulated', 'simple-topics')]
    source = set().union(*(json.loads(path.read_text()) for path in paths))
    rows = sorted(query for query in source if hashlib.sha256(query.encode()).hexdigest() not in excluded)
    tables = [Counter() for _ in range(9)]
    for query in rows:
        padded = ' ' * 8 + query
        for position in range(8, len(padded)):
            segment = padded[position - 8:position + 1]
            if any(character not in IDS for character in segment):
                continue
            sequence = bytes(IDS[character] for character in segment)
            for order in range(9):
                tables[order][sequence[-order - 1:]] += 1
    lengths = [len(table) if order <= 6 else sum(count >= 2 for count in table.values())
               for order, table in enumerate(tables)]
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT.open('wb') as file:
        with gzip.GzipFile(fileobj=file, mode='wb', compresslevel=6, mtime=0, filename='') as output:
            output.write(b'GLNG1' + struct.pack('<9I', *lengths))
            for order, table in enumerate(tables):
                previous = 0
                buffer = bytearray()
                for gram, count in sorted(table.items()):
                    if order > 6 and count < 2:
                        continue
                    value = code(gram)
                    buffer.extend(varint(value - previous))
                    buffer.extend(varint(count))
                    previous = value
                    if len(buffer) > 1024 * 1024:
                        output.write(buffer)
                        buffer.clear()
                output.write(buffer)
    print(json.dumps({'trainingQueries': len(rows), 'records': sum(lengths),
                      'parameters': sum(lengths), 'bytes': OUTPUT.stat().st_size}))


if __name__ == '__main__':
    main()
