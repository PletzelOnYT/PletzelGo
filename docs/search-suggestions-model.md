# Glinter: local search completion

Glinter predicts search-query characters locally; it does not answer arbitrary questions. The current model has **3,006,631 parameters**, eight-character context embeddings, two 1,280-unit tanh layers, and symmetric int8 weights. A Web Worker uses its next-character probabilities alongside corpus matches, topic popularity, and short query length to rank completions. A one-edit spelling fallback handles insertions, deletions, substitutions, and adjacent transpositions when there is no exact prefix match. The spelling fallback is statistical, not model-generated.

The interface shows saved searches, visited sites, and internal pages immediately. It retains matching suggestion rows while predictions run and updates changed rows in place. It discards stale worker replies. Model and corpus files are fetched from the Glint origin only when needed; no keystrokes or browsing history go to an external AI service.

## Data and licenses

| File | Contents | Source and license | Used at runtime |
| --- | ---: | --- | --- |
| `queries.json` | 99,572 real questions | [Google Natural Questions](https://huggingface.co/datasets/google-research-datasets/natural_questions), [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/); downloaded via the [malteos mirror](https://huggingface.co/datasets/malteos/natural-questions) | Yes |
| `simulated.json` | 100,000 clean direct query examples | [hotchpotch Wikipedia simulated search queries](https://huggingface.co/datasets/hotchpotch/wikipedia-english-ir-simulated-search-queries), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | Training only |
| `topics.json`, `topic-popularity.json` | 10,265 English Wikipedia titles and historical pageview scores | [Wikimedia Analytics API](https://doc.wikimedia.org/generated-data-platform/aqs/analytics-api/documentation/access-policy.html), CC0 1.0 | Yes |
| `simple-topics.json` | 156,560 concise article titles | [Simple English Wikipedia title dump](https://dumps.wikimedia.org/simplewiki/20261201/), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | Yes |

The simulated set is a deterministic sample from shard `train-00000-of-00045.parquet`; only clean, direct examples of at most 55 characters were retained. Simple Wikipedia titles were limited to single words and two-word titles whose first word occurs at least five times in the question corpora. These transformations, deduplication, and case normalization change the source datasets. The derived corpus files retain their listed source licenses and attribution; Glinter's code and weights follow Glint's AGPL-3.0 license. No Glint user's searches were included in training.

Rebuild Natural Questions and pageview topics with `python3 scripts/prepare-glinter-corpus.py` (DuckDB required). Rebuild the simulated sample with `python3 scripts/prepare-glinter-simulated.py PATH_TO_PARQUET_SHARD` (DuckDB required). Rebuild Simple Wikipedia titles with `python3 scripts/prepare-glinter-simple.py PATH_TO_TITLE_DUMP.gz`. Then run `python3 scripts/train-suggestions.py` (NumPy required). Training uses seed 2303, 200,000 sampled contexts, and 15,000 contexts from held-out queries.

## Benchmarks

Both quantized models were evaluated on the same 15,000 held-out character contexts from the expanded training corpus:

| Model | Parameters | Model file | Next-character accuracy | Cross-entropy loss |
| --- | ---: | ---: | ---: | ---: |
| Glinter 2.2.0 | 1,019,559 | 1,360,100 bytes | 34.4% | 2.238 |
| Current Glinter | 3,006,631 | 4,009,537 bytes | 36.2% | 2.146 |

The current decoded float32 weights occupy **12,026,524 bytes**. The three runtime corpus files and popularity map total **7,623,518 bytes** on disk; the 4,414,062-byte simulated set is retained for reproducible training but is not loaded by the worker. In a Node.js worker-equivalent run across 22 diverse prefixes, the first request took **527 ms** to load and index data; warm requests averaged **10.3 ms** (95th percentile **17.4 ms**, maximum **23.8 ms**). Measured incremental Node heap was **11.9 MiB** plus **4.2 MiB** of ArrayBuffers. Browser worker memory and latency vary by device; the Node VM's process RSS is not an isolated measure of the browser worker.

On a fixed set of 20 partial prefixes spanning technology, weather, food, sport, geography, and everyday topics, corpus prefix coverage increased from **16/20** to **20/20**. This measures whether at least one completion exists, not whether the top suggestion matches a user's intent. The model's validation score measures character prediction, not semantic relevance. Popularity is limited to historical Wikipedia pageviews, so niche, new, and non-English searches can still produce weak suggestions. Glinter cannot match the breadth or live signals of major search engines while remaining an offline, private, compact model.

On a separate manually selected set of 20 prefix and expected-topic pairs, the expected topic appeared in the top five for **14/20** pairs with Glinter 2.2.0 and **17/20** pairs with the current engine. This small test measures known-topic retrieval, not user preference or full search relevance; short prefixes such as `comp` can reasonably match multiple intents.
