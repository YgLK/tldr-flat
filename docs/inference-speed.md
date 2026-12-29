# Inference speed: why LFM is faster than Qwen

The two students answer the same listings with nearly the same accuracy ([fine-tuning-results.md](fine-tuning-results.md)), but LFM2.5 1.2B takes 0.62 s per listing and Qwen3 1.7B takes 1.07 s. This page explains where the time goes, why it varies from listing to listing, and why LFM is faster. It gives the reasons behind [decision 19](decisions.md#19-lfm-as-the-default).

Data: the browser bench, 145 test listings, one at a time, WebLLM 4-bit (q4f16_1) on WebGPU, M4 Pro. The extension, with its smaller prompt chunks, measured the same percentiles within about 2% (at most 32 ms). Tables and plot: `research/browser-bench/latency_fit.py`.

## Where the time goes

Each listing is two steps:

1. **Reading the prompt** (prefill): the model processes the whole listing at once. Its cost grows with the listing's length.
2. **Writing the answer** (decode): the model produces the JSON one token at a time. The answer is almost always the same length (median 32 tokens for LFM, 36 for Qwen).

Reading is 55% of the time for LFM and 52% for Qwen. Writing is the rest. Everything else (tokenizing, parsing) is too small to measure.

## Time per listing is a straight line in the listing's length

![Time per listing, prompt reading speed and answer writing speed against prompt length](img/latency_vs_prompt.png)

What each panel shows:

- **Time per listing.** Both models' points fall on straight lines (R² 0.97 for LFM, 0.99 for Qwen), so a listing's length predicts its time. Qwen's line is 2.2× steeper: 1.15 ms per prompt token against 0.52. The gap therefore grows with length, from about 1.5× on the shortest listings to about 2× on the longest.
- **Prompt reading speed.** LFM reads at about 2 050–2 110 tokens/s at every length (3% slower on long listings than on short ones). Qwen starts at about 1 360 tokens/s and falls to about 1 130 on long listings (17% slower). At the median LFM reads 1.6× faster.
- **Answer writing speed.** Both slow down as the listing grows, and Qwen slows down much more. LFM goes from 113 to 97 tokens/s (−14%) and Qwen from 73 to 46 (−37%). The gap grows from 1.5× to 2.1×. The cause is the attention cache each answer token rereads ([below](#3-attention-in-6-layers-instead-of-28)).
- The two low points near 520 tokens in the reading panel are the first listing each model processed (warm-up).

A least-squares fit over the 145 listings:

| | Time per listing | Fit (R²) |
|---|---|---|
| LFM2.5 1.2B | 22 ms + **0.52 ms** × prompt tokens + 7.5 ms × answer tokens | 0.97 |
| Qwen3 1.7B | −44 ms + **1.15 ms** × prompt tokens + 9.4 ms × answer tokens | 0.99 |

Qwen's constant is below zero because the answer length barely varies, so the fit trades the constant against the answer-token term. Only the sum over real listings (about 200 to 2 200 prompt tokens) is meaningful.

So a 1 000-token listing takes about 0.8 s with LFM and 1.4 s with Qwen. Each extra 100 tokens of listing costs LFM 52 ms and Qwen 115 ms.

The per-token cost of the prompt includes more than reading it: on a longer listing, writing the answer is also slower, because every answer token looks back over the whole prompt (see [below](#3-attention-in-6-layers-instead-of-28)). For Qwen that slowdown is about a fifth of the slope. For LFM it is negligible.

## Listing length explains the percentiles

Prompts in the test set (the two models split text into tokens differently):

| Prompt tokens | p50 | p95 | p99 | Max |
|---|---|---|---|---|
| LFM | 685 | 1 486 | 1 920 | 2 013 |
| Qwen | 672 | 1 489 | 1 901 | 2 168 |

Putting those lengths into the formula gives the measured latency percentiles:

| | p50 | p95 | p99 |
|---|---|---|---|
| LFM, formula | 617 ms | 1 030 ms | 1 254 ms |
| LFM, measured | 624 ms | 1 018 ms | 1 273 ms |
| Qwen, formula | 1 068 ms | 2 006 ms | 2 480 ms |
| Qwen, measured | 1 067 ms | 1 988 ms | 2 563 ms |

The p95 and p99 reflect the 5% and 1% longest listings. A test set with longer listings would have higher percentiles with the same model, so the throughput below describes the model better than the latency percentiles do.

## Throughput

Tokens per second, so higher is better. The slow tail is therefore the low end: p5 is the speed that 95% of listings beat, the counterpart of p95 latency.

| | Prompt reading, median | Prompt reading, p5 (slowest 5%) | Answer writing, median | Answer writing, p5 (slowest 5%) |
|---|---|---|---|---|
| **LFM2.5 1.2B** | **2 099 tok/s** | **2 022 tok/s** | **109 tok/s** | **100 tok/s** |
| Qwen3 1.7B | 1 311 tok/s | 1 138 tok/s | 65 tok/s | 48 tok/s |
| LFM ÷ Qwen | 1.6× | 1.8× | 1.7× | 2.1× |

By listing length (medians):

| Prompt tokens | Listings | LFM reading | LFM writing | LFM per listing | Qwen reading | Qwen writing | Qwen per listing |
|---|---|---|---|---|---|---|---|
| under 600 | 61 | 2 110 tok/s | 113 tok/s | 477 ms | 1 359 tok/s | 73 tok/s | 763 ms |
| 600–900 | 48–49 | 2 109 tok/s | 108 tok/s | 654 ms | 1 285 tok/s | 63 tok/s | 1 153 ms |
| 900–1 300 | 24–26 | 2 080 tok/s | 106 tok/s | 792 ms | 1 223 tok/s | 57 tok/s | 1 443 ms |
| 1 300 and over | 10–11 | 2 054 tok/s | 97 tok/s | 1 145 ms | 1 129 tok/s | 46 tok/s | 2 255 ms |
| Change, short to long | | −3% | −14% | | −17% | −37% | |

From short to long listings, LFM loses 3% of its reading speed and 14% of its writing speed. Qwen loses 17% and 37%. So the gap widens on the longest listings.

## Why LFM is faster

Both models have the same width (hidden size 2 048), so the difference comes from how much work and memory traffic each token needs. Parameter counts are from the merged weights; bytes are the 4-bit files.

| | LFM2.5 1.2B | Qwen3 1.7B | Qwen ÷ LFM |
|---|---|---|---|
| Layers | 16: 10 short convolution + 6 attention | 28, all attention | |
| Parameters without the embedding | 1 036 M | 1 409 M | 1.36× |
| Embedding (shared with the output layer) | 134 M (65 536-token vocabulary) | 311 M (151 936 tokens) | 2.3× |
| 4-bit weights read per answer token | 659 MB | 968 MB | 1.47× |
| Attention memory (KV cache) per prompt token | 12 KB | 112 KB | 9.3× |

### 1. Writing: fewer bytes to read per token

Writing one token means reading every weight once, the output layer included, and doing little arithmetic with each, so memory bandwidth limits the speed. Weights read per token times tokens per second gives the bandwidth each model achieves:

- LFM: 659 MB × 109 tok/s ≈ 72 GB/s
- Qwen: 968 MB × 65 tok/s ≈ 63 GB/s

Both use the memory at a similar rate. LFM writes faster mainly because it has a third less to read. It has fewer layers, and its vocabulary is less than half the size, which makes the output layer 2.3× smaller.

### 2. Reading: less arithmetic per token

Reading the prompt processes hundreds of tokens at once, so it is limited by arithmetic. Each token costs about 2 operations per parameter: 2.1 GFLOP for LFM and 2.8 GFLOP for Qwen (1.36×). At the measured speeds that is about 4.4 TFLOP/s for LFM and 3.7 for Qwen. The rest of the 1.6× gap is attention work, which Qwen does in 28 layers and LFM in 6, and probably the overhead of running 28 layers instead of 16.

### 3. Attention in 6 layers instead of 28

An attention layer compares each token with every token before it and keeps a cache of them (the KV cache). Its cost grows with the listing's length. A short convolution layer looks only at the last 3 tokens, so its cost does not grow.

- Qwen keeps 112 KB of cache per prompt token, LFM 12 KB. At 1 500 tokens Qwen has 172 MB of cache, which every answer token reads again on top of the 968 MB of weights.
- That is why Qwen's writing speed falls from 73 to 46 tokens/s on long listings while LFM's falls from 113 to 97. The 18% extra bytes do not fully explain Qwen's 37% drop. The rest is probably because attention runs less efficiently on WebGPU than the weight multiplications.
- It is also why Qwen's reading speed drops 17% on long listings and LFM's 3%.

### What this means

- On a typical listing LFM is 1.7× faster. On the longest it is about 2× faster, because Qwen's time grows faster with length.
- On a slower GPU with less memory bandwidth both slow down. Writing, which is about half the time, should slow roughly with bandwidth. LFM's advantage should hold, since it comes from reading fewer bytes and doing less arithmetic, not from anything specific to the M4 Pro. This has not been measured on other hardware yet.
- Shorter prompts help both models in direct proportion. Cutting a repeated English section of 300 tokens would save about 155 ms with LFM and 345 ms with Qwen per listing ([decisions.md, Not done](decisions.md#not-done-yet)).
