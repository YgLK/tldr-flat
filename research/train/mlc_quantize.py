"""Quantize Hugging Face weights to WebLLM's q4f16_1 format, laid out exactly like a prebuilt MLC model.

Usage:
  python research/train/mlc_quantize.py <hf-model-dir-or-id> <prebuilt-repo> <out-dir> [--check N]
e.g.
  python research/train/mlc_quantize.py research/data/export/qwen3-1.7b-merged mlc-ai/Qwen3-1.7B-q4f16_1-MLC \
      research/data/export/qwen3-1.7b-q4f16_1-MLC

Why not `mlc_llm convert_weight`: the released MLC packages crash while compiling the quantize kernel (macOS and
Linux nightlies ship mismatched versions), and they do not know LFM2 at all. The format itself is small:

  q4f16_1: groups of 32 weights along the input axis; scale = max|w| / 7 (float16);
           q = clip(round(w / scale + 7), 0, 14); eight 4-bit values per uint32, element j in bits 4j..4j+3.

The prebuilt model of the same base supplies tensor-cache.json (every tensor's name, shape, dtype, shard and
offset), mlc-chat-config.json and the tokenizer, so WebLLM loads the result with the library it already ships.
`--check N` downloads N prebuilt shards and compares them byte for byte with what this script produces from the
same base model: run it on the untrained base to prove the format before trusting it on a fine-tuned one.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import urllib.request

import numpy as np

GROUP, MAX_INT, PER_U32 = 32, 7, 8
PREBUILT_FILES = ("mlc-chat-config.json", "tokenizer.json", "tokenizer_config.json", "vocab.json", "merges.txt")


def hf(repo: str, name: str) -> bytes:
    with urllib.request.urlopen(f"https://huggingface.co/{repo}/resolve/main/{name}", timeout=600) as r:
        return r.read()


# Two MLC builds produced WebLLM's prebuilt files, and their float16 arithmetic differs in the last bit:
#   "mulinv": scale = max|w| * float16(1/7), round half away from zero  (Qwen3 prebuilt)
#   "div":    scale = max|w| / 7,             round half to even        (LFM2.5 prebuilt)
# Both are valid q4f16_1 (dequantization is the same); matching the base's style keeps --check byte-exact.
STYLES = ("mulinv", "div")
PREBUILT_STYLE = {"mlc-ai/Qwen3-1.7B-q4f16_1-MLC": "mulinv", "mlc-ai/LFM2.5-1.2B-Instruct-q4f16_1-MLC": "div"}


def quantize(w: np.ndarray, style: str = "mulinv") -> tuple[np.ndarray, np.ndarray]:
    """[N, K] float16 -> (q_weight [N, K/8] uint32, q_scale [N, K/32] float16), as MLC's GroupQuantize computes it.
    TVM evaluates float16 expressions in float32 and rounds back to float16 after each operation."""
    n, k = w.shape
    assert k % GROUP == 0, w.shape
    f16 = lambda a: a.astype(np.float16).astype(np.float32)
    g = w.astype(np.float16).reshape(n, k // GROUP, GROUP)
    max_abs = np.abs(g).max(axis=2).astype(np.float32)
    if style == "mulinv":
        scale = (max_abs * np.float32(np.float16(1 / MAX_INT))).astype(np.float16)
    else:
        scale = (max_abs / np.float32(MAX_INT)).astype(np.float16)
    x = f16(f16(g.astype(np.float32) / scale[..., None].astype(np.float32)) + np.float32(MAX_INT))
    rounded = np.floor(x + 0.5) if style == "mulinv" else np.rint(x)
    q = np.clip(rounded, 0, 2 * MAX_INT).astype(np.uint32).reshape(n, k // PER_U32, PER_U32)
    packed = np.zeros((n, k // PER_U32), dtype=np.uint32)
    for j in range(PER_U32):
        packed |= q[..., j] << np.uint32(4 * j)
    return packed, scale


def load_hf(src: str) -> dict[str, np.ndarray]:
    """All tensors of a Hugging Face checkpoint as float16 numpy arrays (via torch: numpy has no bfloat16)."""
    import torch
    from huggingface_hub import snapshot_download
    from safetensors.torch import load_file

    path = pathlib.Path(src)
    if not path.exists():
        path = pathlib.Path(snapshot_download(src, allow_patterns=["*.safetensors", "*.json"]))
    out = {}
    for f in sorted(path.glob("*.safetensors")):
        for name, t in load_file(str(f)).items():
            out[name] = t.to(torch.float16).numpy()
    return out


def mlc_source(name: str, t: dict[str, np.ndarray]) -> np.ndarray:
    """The unquantized float16 tensor behind an MLC parameter name (without the .q_weight/.q_scale suffix)."""
    if name in t:
        return t[name]
    base = name.rsplit(".", 1)[0]
    for fused, parts in FUSED.items():
        if base.endswith(fused):
            stem = base[: -len(fused)]
            return np.concatenate([t[f"{stem}{p}.weight"] for p in parts], axis=0)
    if name == "lm_head.weight" and "lm_head.weight" not in t:
        return t["model.embed_tokens.weight"]
    raise KeyError(name)


# MLC fuses some projections into one matrix (parts concatenated along the output axis in this order) and
# renames others. Qwen3: c_attn, gate_up_proj. LFM2: qkv_proj, and w1/w3/w2 become gate_up_proj/down_proj.
FUSED = {
    "self_attn.c_attn": ("self_attn.q_proj", "self_attn.k_proj", "self_attn.v_proj"),
    "self_attn.qkv_proj": ("self_attn.q_proj", "self_attn.k_proj", "self_attn.v_proj"),
    "mlp.gate_up_proj": ("mlp.gate_proj", "mlp.up_proj"),
    "feed_forward.gate_up_proj": ("feed_forward.w1", "feed_forward.w3"),
    "feed_forward.down_proj": ("feed_forward.w2",),
}


def build_params(records: list[dict], t: dict[str, np.ndarray], style: str) -> dict[str, np.ndarray]:
    params, done = {}, {}
    for r in records:
        name = r["name"]
        if name.endswith((".q_weight", ".q_scale")):
            stem = name.rsplit(".", 1)[0]
            if stem not in done:
                w = mlc_source(stem + ".weight", t)
                done[stem] = quantize(w.reshape(w.shape[0], -1), style)
            arr = done[stem][0 if name.endswith(".q_weight") else 1]
        else:
            arr = mlc_source(name, t).astype(np.float16)
        want = (tuple(r["shape"]), np.dtype(r["dtype"]))
        if (arr.shape, arr.dtype) != want:
            if arr.size == int(np.prod(want[0])) and arr.dtype == want[1]:
                arr = arr.reshape(want[0])  # e.g. conv weights stored [C, 1, K] vs [C, K]
            else:
                raise ValueError(f"{name}: built {arr.shape} {arr.dtype}, prebuilt expects {want}")
        params[name] = np.ascontiguousarray(arr)
    return params


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source")
    ap.add_argument("prebuilt")
    ap.add_argument("out", type=pathlib.Path)
    ap.add_argument("--check", type=int, default=0, metavar="N", help="compare N prebuilt shards byte for byte")
    ap.add_argument("--style", choices=STYLES, help="float16 arithmetic of the prebuilt's MLC build (default: known per repo)")
    args = ap.parse_args()
    style = args.style or PREBUILT_STYLE.get(args.prebuilt, "mulinv")

    cache = json.loads(hf(args.prebuilt, "tensor-cache.json"))
    records = [r for shard in cache["records"] for r in shard["records"]]
    params = build_params(records, load_hf(args.source), style)

    args.out.mkdir(parents=True, exist_ok=True)
    mismatched = []
    for i, shard in enumerate(cache["records"]):
        buf = bytearray(shard["nbytes"])
        for r in shard["records"]:
            b = params[r["name"]].tobytes()
            assert len(b) == r["nbytes"], r["name"]
            buf[r["byteOffset"]: r["byteOffset"] + len(b)] = b
        if i < args.check:
            ref = hf(args.prebuilt, shard["dataPath"])
            for r in shard["records"]:
                a = np.frombuffer(buf, np.uint8, r["nbytes"], r["byteOffset"])
                e = np.frombuffer(ref, np.uint8, r["nbytes"], r["byteOffset"])
                if not np.array_equal(a, e):
                    mismatched.append((r["name"], float((a != e).mean())))
            print(f"checked {shard['dataPath']}: {len(shard['records'])} tensors")
        (args.out / shard["dataPath"]).write_bytes(buf)
        shard["md5sum"] = hashlib.md5(buf).hexdigest()
    text = json.dumps(cache, indent=1)
    (args.out / "tensor-cache.json").write_text(text)
    (args.out / "ndarray-cache.json").write_text(text)
    for name in PREBUILT_FILES:
        try:
            (args.out / name).write_bytes(hf(args.prebuilt, name))
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
    size = sum(f.stat().st_size for f in args.out.iterdir()) / 1e6
    print(f"{len(params)} tensors in {len(cache['records'])} shards -> {args.out} ({size:.0f} MB)")
    if args.check:
        if mismatched:
            print(f"MISMATCH in {len(mismatched)} tensors (share of differing bytes):")
            for name, frac in mismatched[:20]:
                print(f"  {name}: {frac:.4%}")
        else:
            print("byte-identical to the prebuilt shards checked")


if __name__ == "__main__":
    main()
