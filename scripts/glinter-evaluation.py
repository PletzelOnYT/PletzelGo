"""Freeze independent Glinter evaluation data and score quantized neural models.

The test split must be used only for final evaluation, after all model and
ranking choices have been made on validation.
"""
import base64
import gzip
import hashlib
import json
import math
import os
import random
import sys
from pathlib import Path

os.environ.setdefault('OPENBLAS_NUM_THREADS', '2')
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / 'tests/fixtures'
ALPHABET = ' abcdefghijklmnopqrstuvwxyz0123456789-?'
IDS = {char: index for index, char in enumerate(ALPHABET)}

def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()

def freeze():
    names = ['queries', 'topics', 'simulated']
    rows = sum((json.loads((ROOT / f'public/models/{name}.json').read_text()) for name in names), [])
    rng = np.random.default_rng(2303)
    rng.shuffle(rows)
    training = set(rows[:int(len(rows) * .95)])
    holdout = sorted(set(rows[int(len(rows) * .95):]) - training)
    validation, test = holdout[::2], holdout[1::2]
    FIXTURES.mkdir(parents=True, exist_ok=True)
    paths = [FIXTURES / f'glinter-{name}.json' for name in ('validation', 'test', 'exclusions')]
    if any(path.exists() for path in paths):
        raise SystemExit('Evaluation fixtures already exist; refusing to overwrite frozen data')
    def contexts(queries):
        examples = []
        for query in queries:
            padded = ' ' * 8 + query
            positions = [pos for pos in range(8, len(padded))
                         if all(char in IDS for char in padded[pos - 8:pos + 1])]
            if not positions:
                continue
            picker = random.Random(int(digest(query)[:16], 16))
            for pos in picker.sample(positions, min(2, len(positions))):
                examples.append([padded[pos - 8:pos], padded[pos]])
        return examples
    for path, source in zip(paths[:2], (validation, test)):
        path.write_text(json.dumps({'schemaVersion': 1, 'contexts': contexts(source)}, separators=(',', ':')) + '\n')
    paths[2].write_text(json.dumps({'schemaVersion': 1, 'queryHashes': sorted(map(digest, holdout))}, separators=(',', ':')) + '\n')
    print(f'Frozen {len(validation):,} validation queries and {len(test):,} test queries')
    print(f'Validation contexts: {len(json.loads(paths[0].read_text())["contexts"]):,}; test contexts: {len(json.loads(paths[1].read_text())["contexts"]):,}')

def evaluate(model_path, split):
    fixture = json.loads((FIXTURES / f'glinter-{split}.json').read_text())['contexts']
    model = json.loads(Path(model_path).read_text())
    n, e, h, vocab = model['contextLength'], model['embeddingSize'], model['hiddenSize'], len(ALPHABET)
    def tensor(name, shape):
        encoded = model[name]
        return np.frombuffer(base64.b64decode(encoded['data']), dtype=np.int8).astype('float32').reshape(shape) * encoded['scale']
    embedding = tensor('embedding', (vocab, e))
    w1, b1 = tensor('w1', (n * e, h)), tensor('b1', (h,))
    wmid, bmid = tensor('wmid', (h, h)), tensor('bmid', (h,))
    w2, b2 = tensor('w2', (h, vocab)), tensor('b2', (vocab,))
    x = np.asarray([[IDS[char] for char in context[-n:]] for context, _ in fixture], dtype=np.int32)
    y = np.asarray([IDS[target] for _, target in fixture], dtype=np.int32)
    correct = 0
    loss = 0.
    for start in range(0, len(y), 256):
        batch = x[start:start + 256]
        target = y[start:start + 256]
        hidden = np.tanh(embedding[batch].reshape(len(batch), n * e) @ w1 + b1)
        hidden = np.tanh(hidden @ wmid + bmid)
        logits = hidden @ w2 + b2
        logits -= logits.max(axis=1, keepdims=True)
        probabilities = np.exp(logits)
        probabilities /= probabilities.sum(axis=1, keepdims=True)
        correct += int((probabilities.argmax(axis=1) == target).sum())
        loss += float(-np.log(probabilities[np.arange(len(target)), target] + 1e-9).sum())
    print(json.dumps({'split': split, 'examples': len(y), 'accuracy': correct / len(y), 'loss': loss / len(y),
                      'parameters': model['parameters'], 'bytes': Path(model_path).stat().st_size}))

def evaluate_ngrams(model_path, split):
    fixture = json.loads((FIXTURES / f'glinter-{split}.json').read_text())['contexts']
    data = gzip.decompress(Path(model_path).read_bytes())
    if data[:5] != b'GLNG1':
        raise ValueError('Invalid Glinter model')
    lengths = [int.from_bytes(data[5 + i * 4:9 + i * 4], 'little') for i in range(9)]
    position = 41
    def varint():
        nonlocal position
        value, multiplier = 0, 1
        while True:
            byte = data[position]
            position += 1
            value += (byte & 127) * multiplier
            if byte < 128:
                return value
            multiplier *= 128
    tables = []
    for length in lengths:
        key = 0
        table = {}
        for _ in range(length):
            key += varint()
            table[key] = varint()
        tables.append(table)
    if position != len(data):
        raise ValueError('Invalid model length')
    total = sum(tables[0].values())
    base = [(tables[0].get(41 + i, 0) + .5) / (total + .5 * len(ALPHABET)) for i in range(len(ALPHABET))]
    correct, loss = 0, 0.
    for context, target in fixture:
        probabilities = base
        for order in range(1, 9):
            key = 1
            for char in context[-order:]:
                key = key * 40 + IDS[char] + 1
            counts = [tables[order].get(key * 40 + i + 1, 0) for i in range(len(ALPHABET))]
            count = sum(counts)
            if count:
                smoothing = 12 * sum(bool(value) for value in counts)
                probabilities = [(value + smoothing * probabilities[i]) / (count + smoothing)
                                 for i, value in enumerate(counts)]
        expected = IDS[target]
        correct += probabilities.index(max(probabilities)) == expected
        loss -= math.log(max(probabilities[expected], 1e-12))
    print(json.dumps({'split': split, 'examples': len(fixture), 'accuracy': correct / len(fixture),
                      'loss': loss / len(fixture), 'records': sum(lengths),
                      'bytes': Path(model_path).stat().st_size}))

if __name__ == '__main__':
    if len(sys.argv) == 2 and sys.argv[1] == 'freeze':
        freeze()
    elif len(sys.argv) == 4 and sys.argv[1] == 'evaluate' and sys.argv[2] in ('validation', 'test'):
        evaluate(sys.argv[3], sys.argv[2])
    elif len(sys.argv) == 4 and sys.argv[1] == 'evaluate-ngrams' and sys.argv[2] in ('validation', 'test'):
        evaluate_ngrams(sys.argv[3], sys.argv[2])
    else:
        raise SystemExit('Usage: glinter-evaluation.py freeze | evaluate|evaluate-ngrams validation|test MODEL')
