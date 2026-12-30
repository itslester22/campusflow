"""Analyze exported paired trials, using the proposal's SciPy workflow.

Usage: python scripts/analyze-scheduling.py output/scheduling/<run>/results.json
Requires numpy and scipy. This does not collect stakeholder responses or prove
the hypotheses; it calculates exploratory results from the supplied observations.
"""
import json
import sys
import warnings
from collections import defaultdict

import numpy as np
from scipy import stats


def normal(values):
    values = np.asarray(values, dtype=float)
    if len(values) < 3 or np.ptp(values) == 0:
        return None
    return float(stats.shapiro(values).pvalue)


def analyze(path):
    data = json.load(open(path, encoding="utf-8"))
    rows = data["rows"]
    if any(r["status"] == "limit" for r in rows):
        raise ValueError("Incomplete trials exist. Rerun with a sufficient budget; do not silently exclude them.")
    grouped = defaultdict(list)
    for row in rows:
        grouped[(row["id"], row["algorithm"])].append(row)
    ids = sorted({r["id"] for r in rows})
    if any((i, a) not in grouped for i in ids for a in ("chronological", "heuristic")):
        raise ValueError("Every instance needs both algorithms.")
    if any(len({r['repeat'] for r in group}) != len(group) for group in grouped.values()):
        raise ValueError("Duplicate repeated observations found.")
    if any({r['repeat'] for r in grouped[(i, 'chronological')]} != {r['repeat'] for r in grouped[(i, 'heuristic')]} for i in ids):
        raise ValueError("Paired algorithms must have matching repetitions.")
    result = {"independent_instances": len(ids), "alpha": 0.05,
              "caution": "Exploratory unadjusted p-values. Confirm design, independence, distribution shape and multiple-testing policy with the adviser. Repetitions are averaged within an instance, not counted as independent samples.",
              "H1": {}, "H2": {}, "descriptive_by_condition": {}}
    metrics = ("elapsedMs", "cpuMs", "nodes", "backtracks")
    for metric in metrics:
        values = {a: np.array([np.mean([r[metric] for r in grouped[(i, a)]]) for i in ids]) for a in ("chronological", "heuristic")}
        difference = values["chronological"] - values["heuristic"]
        p_normal = normal(difference)
        if np.all(difference == 0):
            test, statistic, pvalue = "Identical pairs (no difference)", 0., 1.
        elif p_normal is not None and p_normal > .05:
            test = "Paired t-test"
            statistic, pvalue = stats.ttest_rel(values["chronological"], values["heuristic"])
        else:
            test = "Wilcoxon signed-rank (symmetry assumption still needs review)"
            statistic, pvalue = stats.wilcoxon(difference)
        result["H1"][metric] = {"difference_shapiro_p": p_normal, "test": test, "statistic": float(statistic), "p": float(pvalue)}
        for algorithm, y in values.items():
            for factor in ("densityRatio", "sharingProportion"):
                x = np.array([grouped[(i, algorithm)][0][factor] for i in ids])
                nx, ny = normal(x), normal(y)
                if np.ptp(x) == 0 or np.ptp(y) == 0:
                    correlation = {"test": "Undefined (constant variable)", "coefficient": None, "p": None}
                else:
                    use_pearson = nx is not None and ny is not None and nx > .05 and ny > .05
                    coefficient, p = (stats.pearsonr if use_pearson else stats.spearmanr)(x, y)
                    correlation = {"test": "Pearson" if use_pearson else "Spearman", "coefficient": float(coefficient), "p": float(p)}
                result["H2"][f"{algorithm}/{factor}/{metric}"] = {**correlation, "factor_shapiro_p": nx, "metric_shapiro_p": ny}
            for density in ("low", "medium", "high"):
                for conflict in ("low", "medium", "high"):
                    sample = [y[n] for n, i in enumerate(ids) if grouped[(i, algorithm)][0]["density"] == density and grouped[(i, algorithm)][0]["conflict"] == conflict]
                    if sample:
                        result["descriptive_by_condition"][f"{density}/{conflict}/{algorithm}/{metric}"] = {"n": len(sample), "mean": float(np.mean(sample)), "sample_sd": float(np.std(sample, ddof=1)) if len(sample) > 1 else None, "min": float(min(sample)), "max": float(max(sample))}
    return result


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python scripts/analyze-scheduling.py <results.json>")
    with warnings.catch_warnings():
        warnings.simplefilter("default")
        print(json.dumps(analyze(sys.argv[1]), indent=2, allow_nan=False))
