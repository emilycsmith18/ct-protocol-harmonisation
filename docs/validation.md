# Validation summary

The tool has been checked against real Canon Aquilion protocol exports from nine scanners. The export files are deliberately not stored in Git.

## Established baseline

The JavaScript parser was cross-checked on **18 real PRE/POST exports** and produced identical parsed output to the original independent reference implementation on all 18.

The comparison engine reproduced the established benchmark figures:

| Dataset | Pairwise identical acquisition | Same-named SureExposure presets |
|---|---:|---:|
| PRE | 43.9% (1,558 pairs) | 36.3% (738 pairs) |
| POST | 86.6% (3,688 pairs) | 87.3% (1,064 pairs) |

These figures were produced on 19 November 2026 with the default options of the time (no recon or monitoring-scan comparison). Since then the defaults also compare cardiac/ECG settings, and treat time resolution within 1 ms and wait time within 1 s as matching, so the current version's figures on this dataset may differ. They have not yet been re-run.

Later comparison changes (for example recon pairing, matching tolerances and the fields that are never compared) were checked on a smaller set of four real exports: before/after review lists were compared item by item, and deliberate single-setting changes were confirmed to produce exactly the expected items.

The tool has also been exercised in-browser across the nine-scanner POST set, including comparison views, review lists, manual rules, spelling handling, reference mode and one-scanner view.

## What this does not prove

- Majority does not mean clinically correct.
- Review-list correctness has not been independently verified against every scanner console value.
- Other vendors and other Canon model/software generations have not been validated.
- A single export with nothing else to compare has not been a primary use case.

## Development rule

Ordinary UI changes need a build/syntax check and a quick browser check of the affected behaviour. Changes to parsing or comparison logic should be checked against representative real exports before being treated as complete.
