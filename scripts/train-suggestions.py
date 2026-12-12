"""Train Glint's small character predictor on the attributed query corpus.

Run explicitly when the corpus changes; ordinary builds do not retrain.
"""
import json
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
queries = json.loads((ROOT / 'public/models/queries.json').read_text())
alphabet = ' abcdefghijklmnopqrstuvwxyz0123456789-?'
ids = {c: i for i, c in enumerate(alphabet)}
contexts, targets = [], []
for query in queries:
    text = '   ' + query.lower()
    for offset in range(3, len(text)):
        character = text[offset]
        if character not in ids:
            continue
        context = text[offset - 3:offset]
        if all(c in ids for c in context):
            contexts.append([ids[c] for c in context])
            targets.append(ids[character])
context = np.asarray(contexts, dtype=np.int32)
target = np.asarray(targets, dtype=np.int32)
rng = np.random.default_rng(2303)
# 3 character embeddings + hidden layer + output softmax: 18,704 parameters.
embedding = rng.normal(0, .05, (len(alphabet), 24)).astype('float32')
w1 = rng.normal(0, .03, (72, 128)).astype('float32')
b1 = np.zeros(128, dtype='float32')
w2 = rng.normal(0, .03, (128, len(alphabet))).astype('float32')
b2 = np.zeros(len(alphabet), dtype='float32')
for epoch in range(6):
    order = rng.permutation(len(target))
    losses = []
    for start in range(0, len(order), 512):
        batch = order[start:start + 512]
        x = embedding[context[batch]].reshape(len(batch), 72)
        h = np.tanh(x @ w1 + b1)
        logits = h @ w2 + b2
        logits -= logits.max(axis=1, keepdims=True)
        prob = np.exp(logits)
        prob /= prob.sum(axis=1, keepdims=True)
        losses.append(-np.log(prob[np.arange(len(batch)), target[batch]] + 1e-9).mean())
        prob[np.arange(len(batch)), target[batch]] -= 1
        prob /= len(batch)
        gw2 = h.T @ prob
        gb2 = prob.sum(axis=0)
        dh = (prob @ w2.T) * (1 - h * h)
        gw1 = x.T @ dh
        gb1 = dh.sum(axis=0)
        de = (dh @ w1.T).reshape(len(batch), 3, 24)
        rate = .35 / (1 + epoch * .35)
        w2 -= rate * gw2
        b2 -= rate * gb2
        w1 -= rate * gw1
        b1 -= rate * gb1
        np.add.at(embedding, context[batch], -rate * de)
    print(f'epoch {epoch + 1}: loss {np.mean(losses):.3f}', flush=True)
import base64

def quantize(tensor):
    scale = float(np.max(np.abs(tensor)) / 127) or 1.0
    packed = np.clip(np.rint(tensor / scale), -127, 127).astype('int8')
    return {'scale': scale, 'data': base64.b64encode(packed.tobytes()).decode('ascii')}

model = {
    'name': 'Glint Query Character Predictor',
    'architecture': '3-character embedding, 128-unit tanh hidden layer, softmax next-character prediction',
    'parameters': int(embedding.size + w1.size + b1.size + w2.size + b2.size),
    'quantization': 'symmetric int8 per tensor',
    'alphabet': alphabet,
    'embedding': quantize(embedding),
    'w1': quantize(w1),
    'b1': quantize(b1),
    'w2': quantize(w2),
    'b2': quantize(b2)
}
(ROOT / 'public/models/query-predictor.json').write_text(json.dumps(model,separators=(',',':')))
