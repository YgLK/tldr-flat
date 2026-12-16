"""Label the training batches with an open-weight teacher through OpenRouter.

Usage: python3 -I research/label_train.py <openrouter-key-file> [model=deepseek/deepseek-v4.1-flash-1214] [prefix=deepseek] [--workers N]

Reads research/data/train/in_NNN.json and writes <prefix>_NNN.json in the format check_train_labels.py and
build_dataset.py expect (keyed by id). Same system prompt and hosts as teacher_candidates.py, which scored
the teacher on the test set first. Resumable: listings already labeled are skipped; failed ones are retried.
"""
import concurrent.futures as cf
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from teacher_candidates import ask  # noqa: E402

TRAIN = pathlib.Path(__file__).resolve().parent / "data" / "train"
FIELDS = ("rent", "admin_status", "admin", "extras", "metered", "deposit", "ambiguous", "note", "quotes")


def main() -> None:
    argv = sys.argv[1:]
    workers = int(argv[argv.index("--workers") + 1]) if "--workers" in argv else 16
    if "--workers" in argv:
        del argv[argv.index("--workers"): argv.index("--workers") + 2]
    args = argv
    key = pathlib.Path(args[0]).read_text().strip()
    model = args[1] if len(args) > 1 else "deepseek/deepseek-v4.1-flash-1214"
    prefix = args[2] if len(args) > 2 else "deepseek"
    usd = failed = 0
    errors: set[str] = set()
    with cf.ThreadPoolExecutor(workers) as ex:
        for inp in sorted(TRAIN.glob("in_*.json")):
            out = TRAIN / inp.name.replace("in_", f"{prefix}_", 1)
            done = json.loads(out.read_text(encoding="utf-8")) if out.exists() else {}
            todo = [r for r in json.loads(inp.read_text(encoding="utf-8")) if r["id"] not in done]
            for r, a in zip(todo, ex.map(lambda r: ask(key, model, r), todo)):
                usd += a.get("_usd") or 0
                if "_error" in a:
                    failed += 1
                    errors.add(a["_error"][:120])
                    continue
                done[r["id"]] = {k: a.get(k) for k in FIELDS}
            out.write_text(json.dumps(done, ensure_ascii=False, indent=1), encoding="utf-8")
            print(f"{out.name}: {len(done)} labeled, ${usd:.3f} so far, {failed} failed so far", flush=True)
            if errors:
                print("  errors:", "; ".join(sorted(errors)), flush=True)
                errors.clear()
    print(f"done: ${usd:.3f}, {failed} failed (rerun to retry them)")


if __name__ == "__main__":
    main()
