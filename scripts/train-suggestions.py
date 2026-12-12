"""Train the Glinter local query predictor from the bundled attributed corpus."""
import base64
import json
import os
from pathlib import Path

os.environ.setdefault('OPENBLAS_NUM_THREADS', '2')
import numpy as np

root = Path(__file__).resolve().parents[1]
rows = json.loads((root / 'public/models/queries.json').read_text())
rows += json.loads((root / 'public/models/topics.json').read_text())
rows += json.loads((root / 'public/models/simulated.json').read_text())
alphabet = ' abcdefghijklmnopqrstuvwxyz0123456789-?'
ids = {c: i for i, c in enumerate(alphabet)}
rng = np.random.default_rng(2303)
rng.shuffle(rows)

def sample(source, count):
    contexts = np.zeros((count, 8), dtype=np.int32)
    targets = np.zeros(count, dtype=np.int32)
    filled = 0
    while filled < count:
        q = source[int(rng.integers(len(source)))]
        text = '        ' + q.lower()
        pos = int(rng.integers(8, len(text)))
        chars = text[pos - 8:pos + 1]
        if all(c in ids for c in chars):
            contexts[filled] = [ids[c] for c in chars[:8]]
            targets[filled] = ids[chars[8]]
            filled += 1
    return contexts, targets

split = int(len(rows) * .95)
train_x, train_y = sample(rows[:split], 200000)
valid_x, valid_y = sample(rows[split:], 15000)
vocab = len(alphabet)
embedding = rng.normal(0, .06, (vocab, 128)).astype('float32')
w1 = rng.normal(0, .028, (1024, 1280)).astype('float32')
b1 = np.zeros(1280, dtype='float32')
wmid = rng.normal(0, .028, (1280, 1280)).astype('float32')
bmid = np.zeros(1280, dtype='float32')
w2 = rng.normal(0, .028, (1280, vocab)).astype('float32')
b2 = np.zeros(vocab, dtype='float32')

def forward(context):
    x = embedding[context].reshape(len(context), 1024)
    h1 = np.tanh(x @ w1 + b1)
    h2 = np.tanh(h1 @ wmid + bmid)
    logits = h2 @ w2 + b2
    logits -= logits.max(axis=1, keepdims=True)
    prob = np.exp(logits)
    prob /= prob.sum(axis=1, keepdims=True)
    return x, h1, h2, prob

for epoch in range(4):
    order = rng.permutation(len(train_y))
    losses = []
    for start in range(0, len(order), 256):
        batch = order[start:start + 256]
        x, h1, h2, prob = forward(train_x[batch])
        losses.append(-np.log(prob[np.arange(len(batch)), train_y[batch]] + 1e-9).mean())
        prob[np.arange(len(batch)), train_y[batch]] -= 1
        prob /= len(batch)
        gw2 = h2.T @ prob
        gb2 = prob.sum(axis=0)
        dh2 = (prob @ w2.T) * (1 - h2 * h2)
        gwmid = h1.T @ dh2
        gbmid = dh2.sum(axis=0)
        dh1 = (dh2 @ wmid.T) * (1 - h1 * h1)
        gw1 = x.T @ dh1
        gb1 = dh1.sum(axis=0)
        de = (dh1 @ w1.T).reshape(len(batch), 8, 128)
        rate = .12 / (1 + epoch * .35)
        w2 -= rate * gw2
        b2 -= rate * gb2
        wmid -= rate * gwmid
        bmid -= rate * gbmid
        w1 -= rate * gw1
        b1 -= rate * gb1
        np.add.at(embedding, train_x[batch], -rate * de)
    _, _, _, valid_prob = forward(valid_x)
    valid_loss = -np.log(valid_prob[np.arange(len(valid_y)), valid_y] + 1e-9).mean()
    accuracy = (valid_prob.argmax(axis=1) == valid_y).mean()
    print(f'epoch {epoch + 1}: train loss {np.mean(losses):.3f}, validation loss {valid_loss:.3f}, accuracy {accuracy:.3f}', flush=True)

def quantize(tensor):
    scale = float(np.max(np.abs(tensor)) / 127) or 1.0
    packed = np.clip(np.rint(tensor / scale), -127, 127).astype('int8')
    return {'scale': scale, 'data': base64.b64encode(packed.tobytes()).decode('ascii')}

tensors = dict(embedding=embedding, w1=w1, b1=b1, wmid=wmid, bmid=bmid, w2=w2, b2=b2)
model = {
    'name': 'Glinter',
    'architecture': '8-character embedding, two 1280-unit tanh hidden layers, softmax next-character prediction',
    'parameters': int(sum(t.size for t in tensors.values())),
    'quantization': 'symmetric int8 per tensor',
    'alphabet': alphabet,
    'contextLength': 8,
    'embeddingSize': 128,
    'hiddenSize': 1280,
    'validationLoss': round(float(valid_loss), 4),
    'validationAccuracy': round(float(accuracy), 4),
    **{key: quantize(value) for key, value in tensors.items()},
}
(root / 'public/models/glinter-model.json').write_text(json.dumps(model, separators=(',', ':')) + '\n')
print(f'parameters: {model["parameters"]:,}', flush=True)
