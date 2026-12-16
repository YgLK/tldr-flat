"""Plot train and validation loss for the trained students from their trainer_state.json.

Usage: uv run --with matplotlib python research/train/plot_loss.py [teacher]
  no teacher: the runs trained on Claude Sonnet's labels (runs/<model>/)  -> research/data/runs/loss_curves.png
  deepseek:   the runs trained on DeepSeek's labels (runs/<model>-deepseek/) -> research/data/runs/loss_curves_deepseek.png
Copy the PNG to docs/img/ when it changes.
"""
import json, pathlib, sys, matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
runs = pathlib.Path(__file__).resolve().parents[1] / "data" / "runs"
teacher = sys.argv[1] if len(sys.argv) > 1 else ""
suffix = f"-{teacher}" if teacher else ""
fig, axes = plt.subplots(1, 2, figsize=(11, 4), sharey=True)
for ax, name in zip(axes, ("qwen3-1.7b", "lfm2.5-1.2b")):
    st = json.loads((runs / (name + suffix) / "trainer_state.json").read_text())
    tr = [(h["epoch"], h["loss"]) for h in st["log_history"] if "loss" in h]
    ev = [(h["epoch"], h["eval_loss"]) for h in st["log_history"] if "eval_loss" in h]
    ax.plot(*zip(*tr), label="train loss", color="#4C78A8", lw=1.5)
    ax.plot(*zip(*ev), "o-", label="validation loss", color="#F58518", lw=2)
    best = min(ev, key=lambda p: p[1])
    ax.annotate(f"best {best[1]:.4f}\n@ epoch {best[0]:.2f}", best, textcoords="offset points", xytext=(-10, 25), fontsize=9)
    ax.set_title(f"{name}, trained on {teacher or 'sonnet'} labels"); ax.set_xlabel("epoch"); ax.set_yscale("log"); ax.grid(alpha=.3)
    print(name, "best", best, "last eval", ev[-1], "steps", st["global_step"])
axes[0].set_ylabel("loss (log scale)"); axes[0].legend()
fig.tight_layout(); fig.savefig(runs / f"loss_curves{suffix.replace('-', '_')}.png", dpi=150)
