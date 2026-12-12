# Glinter: local search completion

Glinter predicts search-query characters locally; it does not answer arbitrary questions. The current engine combines a **3,006,631-parameter** int8 neural model with **5,129,761 counted character sequences** in a compressed eight-character statistical model. The neural model has two 1,280-unit tanh layers and remains the fallback if the statistical file cannot load. A Web Worker uses character probabilities alongside corpus matches, topic popularity, and query length to rank completions. One-edit spelling correction handles insertions, deletions, substitutions, and adjacent transpositions when there is no exact prefix match. The counted sequences and spelling correction are statistical, not neural parameters or generated answers.

The interface shows saved searches, visited sites, and internal pages immediately. It retains matching suggestion rows while predictions run and updates changed rows in place. It discards stale worker replies. Model and corpus files are fetched from the Glint origin only when needed; no keystrokes or browsing history go to an external AI service.

## Data and licenses

| File | Contents | Source and license | Used at runtime |
| --- | ---: | --- | --- |
| `queries.json` | 99,572 real questions | [Google Natural Questions](https://huggingface.co/datasets/google-research-datasets/natural_questions), [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/); downloaded via the [malteos mirror](https://huggingface.co/datasets/malteos/natural-questions) | Yes |
| `simulated.json` | 100,000 clean direct query examples | [hotchpotch Wikipedia simulated search queries](https://huggingface.co/datasets/hotchpotch/wikipedia-english-ir-simulated-search-queries), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | Training only |
| `topics.json`, `topic-popularity.json` | 10,265 English Wikipedia titles and historical pageview scores | [Wikimedia Analytics API](https://doc.wikimedia.org/generated-data-platform/aqs/analytics-api/documentation/access-policy.html), CC0 1.0 | Yes |
| `simple-topics.json` | 156,560 concise article titles | [Simple English Wikipedia title dump](https://dumps.wikimedia.org/simplewiki/20261201/), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | Yes |

The simulated set is a deterministic sample from shard `train-00000-of-00045.parquet`; only clean, direct examples of at most 55 characters were retained. Simple Wikipedia titles were limited to single words and two-word titles whose first word occurs at least five times in the question corpora. These transformations, deduplication, and case normalization change the source datasets. The derived corpus and counted model retain the listed source attribution and applicable source licenses. Glinter's code follows Glint's AGPL-3.0 license. No Glint user's searches were included in training.

Rebuild Natural Questions and pageview topics with `python3 scripts/prepare-glinter-corpus.py` (DuckDB required). Rebuild the simulated sample with `python3 scripts/prepare-glinter-simulated.py PATH_TO_PARQUET_SHARD` (DuckDB required). Rebuild Simple Wikipedia titles with `python3 scripts/prepare-glinter-simple.py PATH_TO_TITLE_DUMP.gz`. The neural fallback is built with `python3 scripts/train-suggestions.py` (NumPy required). The statistical model is built with `python3 scripts/train-glinter-ngrams.py` (standard library only). It uses **352,763 unique eligible training queries** across the four listed corpora and excludes the hashes of every frozen validation and test query. Glinter does not train on users' searches.

## Benchmarks

The new evaluation freezes 10,491 validation contexts and 10,489 independent test contexts from disjoint queries. Character positions are selected deterministically before model tuning. The two models were scored on exactly the same examples:

| Predictor | Stored values | Model file | Validation accuracy / loss | Test accuracy / loss |
| --- | ---: | ---: | ---: | ---: |
| Neural fallback | 3,006,631 int8 parameters | 4,009,537 bytes | 35.62% / 2.168 | 36.24% / 2.170 |
| Current statistical predictor | 5,129,761 counted sequences | 9,464,268 bytes | 64.88% / 1.176 | 64.54% / 1.168 |

The statistical model uses interpolated character counts with adaptive smoothing and prunes single-occurrence sequences at orders seven and eight. We compared context lengths four, six, and eight, several smoothing strengths, a larger unpruned model, and stronger pruning. The unpruned model reached 1.160 validation loss but needed over nine million records; the selected model keeps 5.13 million records within a 9.03 MiB file. The requested loss below 1.000 was **not reached** with these corpora and compact models. More parameter count alone did not justify a larger neural model when the measured statistical improvement was much stronger.

On 24 manually selected validation prefixes, the expected topic appeared in the top five for **22/24** with the neural fallback and **23/24** with the new predictor. On a separate 24-prefix test, both found **19/24**; mean reciprocal rank improved from **0.743** to **0.792**. This small probe measures ranking of expected topics, not all plausible user intents. The current corpus still misses some common multiword queries. Current events and niche topics can be weak because the model has no live search signals.

In a Node VM running the actual worker, 36 distinct warm prefixes averaged approximately **1 ms**, with a 95th percentile below **10 ms** in the selected run. The first request, including model and corpus load, took about **0.8 seconds**. Peak process RSS was about **340 MiB**, an increase of roughly **245 MiB** from the process baseline. This includes Node, corpus indexing, and both models; it is not isolated browser worker memory. These figures vary by device and should not be treated as guarantees. Traditional local suggestions appear while Glinter loads. Chromium inspection of both themes and both search boxes found no popup closing or row replacement during slow and rapid typing.
