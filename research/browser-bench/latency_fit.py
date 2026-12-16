"""Explains per-listing time in the browser from prompt length, for both students.

Reads the browser bench runs (research/browser-bench/student.mjs) and writes docs/img/latency_vs_prompt.png,
then prints the throughput table and the fitted formula used in docs/inference-speed.md.
Run: uv run --with numpy --with matplotlib python research/browser-bench/latency_fit.py
"""

import json
import pathlib

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[2]
RUNS = ROOT / "research/data/runs"
OUT = ROOT / "docs/img/latency_vs_prompt.png"

# Validated default categorical slots 1 and 2 (dataviz reference palette), text inks, recessive grid.
MODELS = [("lfm2.5-1.2b", "LFM2.5 1.2B", "#257de0"), ("qwen3-1.7b", "Qwen3 1.7B", "#f47230")]
INK, INK2, GRID = "#191919", "#666666", "#e6e6e6"
BUCKETS = [(0, 600), (600, 900), (900, 1300), (1300, 10_000)]


def load(run: str) -> dict[str, np.ndarray]:
    items = json.loads((RUNS / f"{run}-q4f16_1-MLC-webllm/bench.json").read_text())["runs"][0]["items"]
    a = lambda k: np.array([i[k] for i in items], float)  # noqa: E731
    return {"P": a("promptTokens"), "O": a("outTokens"), "T": a("sec") * 1000, "pre": a("prefillTps"), "dec": a("decodeTps")}


def pct(x: np.ndarray, q: float) -> float:
    """Nearest-rank percentile, as in the docs' other tables."""
    s = np.sort(x)
    return float(s[min(len(s) - 1, int(np.ceil(q * len(s))) - 1)])


def fit(d: dict[str, np.ndarray]) -> tuple[np.ndarray, float]:
    A = np.c_[np.ones_like(d["P"]), d["P"], d["O"]]
    c, *_ = np.linalg.lstsq(A, d["T"], rcond=None)
    pred = A @ c
    return c, 1 - ((d["T"] - pred) ** 2).sum() / ((d["T"] - d["T"].mean()) ** 2).sum()


def main() -> None:
    data = {run: load(run) for run, _, _ in MODELS}

    print("| | Prompt reading, median | Prompt reading, p5 (slowest 5%) | Answer writing, median | Answer writing, p5 (slowest 5%) |")
    print("|---|---|---|---|---|")
    for run, name, _ in MODELS:
        d = data[run]
        print(f"| {name} | {pct(d['pre'], .5):.0f} tok/s | {pct(d['pre'], .05):.0f} tok/s | {pct(d['dec'], .5):.0f} tok/s | {pct(d['dec'], .05):.0f} tok/s |")

    print("\n| | Prompt tokens | n | Prompt reading | Answer writing | Time per listing |")
    print("|---|---|---|---|---|---|")
    for run, name, _ in MODELS:
        d = data[run]
        for lo, hi in BUCKETS:
            m = (d["P"] >= lo) & (d["P"] < hi)
            label = f"{lo}–{hi}" if hi < 10_000 else f"{lo}+"
            print(f"| {name} | {label} | {m.sum()} | {np.median(d['pre'][m]):.0f} tok/s | {np.median(d['dec'][m]):.0f} tok/s | {np.median(d['T'][m]):.0f} ms |")

    print()
    for run, name, _ in MODELS:
        d = data[run]
        c, r2 = fit(d)
        share = (d["P"] / d["pre"]).sum() * 1000 / d["T"].sum()
        print(f"{name}: ms = {c[0]:.0f} + {c[1]:.2f} x prompt tokens + {c[2]:.1f} x answer tokens, R² = {r2:.2f}; "
              f"prompt reading is {100 * share:.0f}% of the time; prompt tokens p50/p95/p99/max "
              f"{pct(d['P'], .5):.0f}/{pct(d['P'], .95):.0f}/{pct(d['P'], .99):.0f}/{d['P'].max():.0f}; "
              f"answer tokens median {np.median(d['O']):.0f}")

    plt.rcParams.update({"font.size": 10, "text.color": INK, "axes.labelcolor": INK2, "xtick.color": INK2, "ytick.color": INK2,
                         "axes.edgecolor": GRID, "axes.spines.top": False, "axes.spines.right": False})
    fig, axes = plt.subplots(1, 3, figsize=(14, 4.4), dpi=160)
    panels = [("T", "Time per listing (ms)", "Time grows with the listing's length"),
              ("pre", "Prompt reading (tokens/s)", "Reading speed: LFM flat, Qwen drops"),
              ("dec", "Answer writing (tokens/s)", "Writing speed: Qwen slows on long listings")]
    xs = np.linspace(200, 2200, 50)
    for ax, (key, ylabel, title) in zip(axes, panels):
        for run, name, color in MODELS:
            d = data[run]
            ax.scatter(d["P"], d[key], s=18, color=color, alpha=0.55, linewidths=0.6, edgecolors="white", label=name)
            if key == "T":
                c, _ = fit(d)
                ys = c[0] + c[1] * xs + c[2] * np.median(d["O"])
                ax.plot(xs, ys, color=color, lw=2)
                ax.annotate(f"{name}\n{c[1]:.2f} ms/token", (xs[-1], ys[-1]), xytext=(4, 0), textcoords="offset points",
                            va="center", fontsize=9, color=INK)
        ax.set_title(title, loc="left", fontsize=11, color=INK)
        ax.set_xlabel("Prompt tokens (listing length)")
        ax.set_ylabel(ylabel)
        ax.set_xlim(0, 2800 if key == "T" else 2300)
        ax.set_ylim(bottom=0)
        ax.grid(True, color=GRID, lw=0.8)
        ax.set_axisbelow(True)
    axes[1].legend(frameon=False, loc="lower left")
    fig.text(0.01, 0.01, "145 test listings, WebLLM 4-bit on WebGPU, M4 Pro. Lines in the first panel: least-squares fit at the median answer length.",
             fontsize=8.5, color=INK2)
    fig.tight_layout(rect=(0, 0.04, 1, 1))
    fig.savefig(OUT, facecolor="white")
    print(f"\nwrote {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
