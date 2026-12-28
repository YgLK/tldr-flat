"""Publish the two shipped students (4-bit WebLLM builds) to the Hugging Face Hub, one public repo each.

Usage:
  uv run --with huggingface_hub python research/hf/upload.py --dry-run          # render the cards, list the files
  uv run --with huggingface_hub python research/hf/upload.py <token-file>        # create the repos and upload

Uploads only research/data/export/<id>-deepseek-q4f16_1-MLC (the weights the extension ships) plus a model card
rendered from model_card.md and the base model's own LICENSE. Any other file in the folder stops the upload:
the listing data and the training runs never leave the machine.
"""
import pathlib
import re
import string
import sys

from huggingface_hub import CommitOperationAdd, HfApi, hf_hub_download

ROOT = pathlib.Path(__file__).resolve().parents[2]
EXPORT = ROOT / "research/data/export"
ALLOWED = re.compile(r"params_shard_\d+\.bin|tensor-cache\.json|ndarray-cache\.json|mlc-chat-config\.json"
                     r"|tokenizer\.json|tokenizer_config\.json|vocab\.json|merges\.txt")

MODELS = {
    "lfm2.5-1.2b": dict(
        name="LFM2.5 1.2B",
        base_model="LiquidAI/LFM2.5-1.2B-Instruct",
        webllm_base="LFM2.5-1.2B-Instruct-q4f16_1-MLC",
        license="other",
        license_extra="\nlicense_name: lfm1.0\nlicense_link: LICENSE",
        license_text="Licensed under the [LFM Open License v1.0](LICENSE), as the base model requires. It allows use, "
                     "modification and redistribution; commercial use is limited to organisations with less than "
                     "$10M annual revenue (section 5).",
        badge="86.9%", total="91.7%", valid="100%", grounded="100%", latency="0.62 s / 1.02 s",
        untrained="2.1%", error_rate="8",
        extra_body="",
        model_note="Do not send Qwen's `enable_thinking` switch: it adds an empty `<think></think>` block that this "
                   "model never saw in training, and the answers come out in the wrong format.",
        tokenizer_extra="",
    ),
    "qwen3-1.7b": dict(
        name="Qwen3 1.7B",
        base_model="Qwen/Qwen3-1.7B",
        webllm_base="Qwen3-1.7B-q4f16_1-MLC",
        license="apache-2.0",
        license_extra="",
        license_text="Licensed under the [Apache License 2.0](LICENSE), as is the base model.",
        badge="89.7%", total="92.4%", valid="99.3%", grounded="98.6%", latency="1.07 s / 1.99 s",
        untrained="35.2%", error_rate="10",
        extra_body="\n  extra_body: { enable_thinking: false },",
        model_note="Send `enable_thinking: false`, as in training. The answer then starts with an empty "
                   "`<think></think>` block: strip it before parsing the JSON. Once in 145 test listings the model "
                   "wrote `\"metered\":0` instead of `false`; read anything other than `true` as false.",
        tokenizer_extra=", `vocab.json`, `merges.txt`",
    ),
}


def files_of(model_id: str) -> list[pathlib.Path]:
    src = EXPORT / f"{model_id}-deepseek-q4f16_1-MLC"
    if not src.is_dir():
        sys.exit(f"missing {src}: run research/train/export_webllm.py {model_id}-deepseek first")
    files = sorted(src.iterdir())
    stray = [f.name for f in files if not (f.is_file() and ALLOWED.fullmatch(f.name))]
    if stray:
        sys.exit(f"{src.name}: unexpected files, nothing uploaded: {stray}")
    if not any(f.name.startswith("params_shard_") for f in files):
        sys.exit(f"{src.name}: no weight shards")
    return files


def card(model_id: str, repo_id: str) -> str:
    template = string.Template((pathlib.Path(__file__).parent / "model_card.md").read_text(encoding="utf-8"))
    text = template.substitute(MODELS[model_id], repo_id=repo_id)
    head, body = text.split("\n---\n", 1)
    return "\n".join(l for l in head.split("\n") if l) + "\n---\n" + re.sub(r"\n{3,}", "\n\n", body)


def main() -> None:
    dry = "--dry-run" in sys.argv
    args = [a for a in sys.argv[1:] if a != "--dry-run"]
    if not dry and not args:
        sys.exit(__doc__)
    api = None if dry else HfApi(token=pathlib.Path(args[0]).read_text().strip())
    user = "<user>" if dry else api.whoami()["name"]

    for model_id, m in MODELS.items():
        files = files_of(model_id)
        repo_id = f"{user}/tldr-flat-{model_id}-q4f16_1-MLC"
        readme = card(model_id, repo_id)
        size = sum(f.stat().st_size for f in files) / 1e6
        print(f"{repo_id}: {len(files)} files, {size:.0f} MB, + README.md, LICENSE from {m['base_model']}")
        if dry:
            out = ROOT / "research/data/hf" / f"{model_id}-README.md"
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(readme, encoding="utf-8")
            print(f"  card: {out.relative_to(ROOT)}")
            continue
        licence = pathlib.Path(hf_hub_download(m["base_model"], "LICENSE"))
        api.create_repo(repo_id, repo_type="model", private=False, exist_ok=True)
        ops = [CommitOperationAdd(f.name, str(f)) for f in files]
        ops += [CommitOperationAdd("README.md", readme.encode("utf-8")), CommitOperationAdd("LICENSE", str(licence))]
        info = api.create_commit(repo_id, ops, commit_message="TLDR Flat student, 4-bit WebLLM build")
        print(f"  {info.commit_url}")


if __name__ == "__main__":
    main()
