# Validation summary

The tool has been checked against real Canon Aquilion protocol exports from nine scanners. The export files are deliberately not stored in Git.

## Established baseline

The JavaScript parser was cross-checked on **18 real PRE/POST exports** and produced identical parsed output to the original independent reference implementation on all 18.

The comparison engine reproduced the established benchmark figures:

| Dataset | Pairwise identical acquisition | Same-named SureExposure presets |
|---|---:|---:|
| PRE | 43.9% (1,558 pairs) | 36.3% (738 pairs) |
| POST | 86.6% (3,688 pairs) | 87.3% (1,064 pairs) |

These figures use the default options (no recon or monitoring-scan comparison), which later changes to what the recon and monitoring toggles count have not altered.

The tool has also been exercised in-browser across the nine-scanner POST set, including comparison views, review lists, manual rules, spelling handling, reference mode and one-scanner view.

## What this does not prove

- Majority does not mean clinically correct.
- Review-list correctness has not been independently verified against every scanner console value.
- Other vendors and other Canon model/software generations have not been validated.
- A single export with nothing else to compare has not been a primary use case.

## Development rule

Ordinary UI changes need a build/syntax check and a quick browser check of the affected behaviour. Changes to parsing or comparison logic should be checked against representative real exports before being treated as complete.
