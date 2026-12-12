# Glinter: local search completion model

Glinter is a **1,019,559 parameter** character predictor for Glint's search suggestions. It embeds the last four characters, applies two 768-unit tanh layers, and predicts the next character. Its weights use symmetric int8 quantization. A Web Worker ranks matching queries while the interface remains responsive. This is search completion, not a general question-answering model; it does not know facts or generate arbitrary answers.

The bundled corpus contains **99,572 real questions** from [Google Natural Questions](https://huggingface.co/datasets/google-research-datasets/natural_questions), obtained through the [malteos Parquet mirror](https://huggingface.co/datasets/malteos/natural-questions), plus **10,265 popular English Wikipedia titles** from the [Wikimedia pageviews API](https://doc.wikimedia.org/generated-data-platform/aqs/analytics-api/). The questions are normalized, deduplicated, and filtered to simple Latin text. The titles are from monthly top-page lists for 2023–2025, with namespace pages excluded. These are example completions, not all possible searches. Local search history, visited sites, and internal pages are suggested independently.

## Licensing and privacy

Natural Questions is [CC BY-SA 3.0](https://huggingface.co/datasets/google-research-datasets/natural_questions) and its derived `public/models/queries.json` retains that license and attribution. The mirror's Apache label does not override the original dataset license. Wikimedia [licenses its Analytics API data under CC0 1.0](https://doc.wikimedia.org/generated-data-platform/aqs/analytics-api/documentation/access-policy.html); `public/models/topics.json` is derived from that data. Glinter's code and weights follow Glint's AGPL-3.0 license. No Glint user history or keystrokes were used for training. Model files load from the Glint origin on demand; inference runs locally without API keys or an external AI service.

Rebuild the corpus with `python3 scripts/prepare-glinter-corpus.py` (Python 3 and DuckDB required), then train with `python3 scripts/train-suggestions.py` (NumPy required). Training uses seed 2303, samples 180,000 character contexts, and validates on 12,000 contexts from held-out queries. The last run reached **37.8% next-character accuracy** and **2.130 cross-entropy loss** on that validation sample. This measures character prediction, not semantic answer quality.

## Size and measured behavior

| Item | Size |
| --- | ---: |
| Quantized model JSON | 1,360,100 bytes |
| Question corpus JSON | 4,994,777 bytes |
| Topic corpus JSON | 205,344 bytes |
| Decoded float32 weights | 4,078,236 bytes |

In a Node.js worker-equivalent benchmark, warm requests for eleven distinct prefixes took about **2–8 ms** each; the first request took about **230 ms** to load, decode, and index the data. These are development-machine measurements, not guarantees on every device. The corpus also occupies JavaScript heap memory, which varies by engine. Prefix lookup uses binary search over the sorted corpus rather than scanning every query per keystroke. The interface shows saved and history suggestions immediately. If model weights fail to load, corpus prefix matching still works.

Coverage is limited to the bundled English corpus. For example, `javas` can complete to `javascript`, but `python` currently has no matching corpus entry. Rare or fast-changing topics may also be missing. Glinter does not send incomplete queries to a server or claim to answer questions outside its training data.
