"""
Check the results. Reads wards.csv, never writes to it.

Two kinds of check, kept apart on purpose:

  External agreement  - do our numbers point the same way as published Bengaluru studies?
  Internal robustness - does the ranking survive changes to our own choices? (Not validation.)

Why there is no ward-by-ward comparison with the DST assessment [6]: its finest unit is
the district (Part II, district-level profile). Bengaluru Urban is one district, so it can
place Bengaluru within Karnataka but cannot confirm or refute a ranking of wards inside it.
(The Bengaluru Urban entry itself has not been read yet: the DST PDF link returned 404.)

What the external check can and cannot claim: [3] Kanga et al. 2022 compares urban with
non-urban sites over time using MODIS (Abstract: 0.34 vs 0.14 C/yr). It reports no
LST-NDBI or LST-NDVI correlation across wards, so our signs are only "consistent with" it,
and most cities would pass. The only independent quantitative ward-level check would be
MODIS LST per ward (the sensor [3] used); that costs Earth Engine quota, so it is not run here.

Run: python src/validate.py
"""

import pandas as pd

from build_index import pct
from config import PROCESSED, WARDS_CSV

TOP = 20


def risk_rank(df, parts):
    """Rank wards by hazard * exposure * mean(vulnerability parts), as build_index does."""
    vuln = sum(parts.values()) / len(parts)
    # From raw columns: wards.csv rounds hazard/exposure to 4 dp, which reorders near-ties.
    score = pct(df["lst_c"]) * pct(df["pop_density"]) * vuln
    return score.rank(ascending=False, method="first").astype(int)


def compare(df, base, other):
    top_base = set(df.loc[base <= TOP, "ward_id"])
    top_other = set(df.loc[other <= TOP, "ward_id"])
    return {"spearman": base.corr(other, method="spearman"), f"top{TOP}_kept": len(top_base & top_other)}


def external(df):
    # [3] Kanga et al. 2022 (read): urbanised sites heat faster than non-urbanised ones.
    # [2] Ramachandra & Kumar 2009: cited in our Review 1 report, NOT re-read for this
    # check (the IISc page failed to load). Re-read before quoting it as agreement.
    rho_ndbi = df["lst_c"].corr(df["ndbi"], method="spearman")
    rho_ndvi = df["lst_c"].corr(df["ndvi"], method="spearman")
    return pd.DataFrame([
        {"check": "LST vs built-up (NDBI)", "expected": "positive, consistent with [3]", "spearman": rho_ndbi, "agrees": rho_ndbi > 0},
        {"check": "LST vs green cover (NDVI)", "expected": "negative, [2] not re-read", "spearman": rho_ndvi, "agrees": rho_ndvi < 0},
    ])


def robustness(df):
    parts = {
        "low green": pct(-df["ndvi"]),
        "built-up": pct(df["ndbi"]),
        "housing": pct(df["housing_vuln"]),
    }
    base = df["risk_rank"]
    # Rebuilding with all three parts must reproduce build_index.py exactly.
    assert (risk_rank(df, parts) == base).all(), "validate.py and build_index.py disagree on risk_rank"

    rows = [{"variant": "add instead of multiply", **compare(df, base, df["risk_rank_add"])}]
    for drop in parts:
        kept = {k: v for k, v in parts.items() if k != drop}
        rows.append({"variant": f"drop '{drop}' from vulnerability", **compare(df, base, risk_rank(df, kept))})
    return pd.DataFrame(rows)


def main():
    df = pd.read_csv(WARDS_CSV)

    ext = external(df)
    print("EXTERNAL AGREEMENT (direction vs published Bengaluru studies)")
    print(ext.round(2).to_string(index=False))
    print("Sign check only: [3] gives no cross-ward correlation to compare numbers with.")

    rob = robustness(df)
    print(f"\nINTERNAL ROBUSTNESS (rank vs the published risk_rank, {len(df)} wards)")
    print(rob.round(2).to_string(index=False))
    print("Model accuracy on unseen regions: see the spatial cross-validation in model.py.")

    out = PROCESSED / "validation.csv"
    pd.concat([ext.assign(kind="external"), rob.assign(kind="robustness")]).round(3).to_csv(out, index=False)
    print(f"\nWrote {out}")


if __name__ == "__main__":
    main()
