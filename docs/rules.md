# Comparison rules

These are the current behaviours that should not be changed accidentally. They are product behaviour, not universal clinical guidance.

## Input and scope

- Reads Canon Aquilion EP Export `ProtocolSummary.html` files in the browser.
- Compares **User** protocols by default. The **List** switch in the options bar changes this to the **Service** protocols (QA, physics and engineer scans) instead; the two lists are never mixed, and factory Default protocols are never compared. In Service mode the Paediatric, Trauma, Subtraction and QA / non-clinical toggles do not apply (and are hidden), S&V, S&S and SureStart series count as scans rather than monitoring scans, and SureExposure is resolved from the Adult presets. SureExposure and SureIQ preset comparisons always use the User presets.
- Each series is recognised by the series-type icon in its header. Where the export leaves the icon blank (e.g. the shuttle helical `Sh-Helical` used for perfusion), the header text gives the series type, so the series is not lost.
- Shuttle helical rows leave out the cell for their blank Mode setting; the parser spots this (a collimation where Mode should be) and keeps the later values in their own columns.
- The exports panel's **Not compared** button lists, for each scanner, the protocols from the chosen list left out for a reason other than the protocol toggles (currently: no diagnostic series). Protocols left out by the Paediatric, Trauma, Subtraction or QA / non-clinical toggles are not listed there.
- Scanner labels are inferred from folder names because the export itself does not contain a reliable scanner name; users can correct them.
- Current tested scope is Aquilion Prime SP and Aquilion ONE 320, software V10.x.
- Real exports remain on the user's device and are not uploaded by the app.

## Default filtering

- Paediatric protocols are included.
- Trauma protocols are excluded by default.
- Subtraction protocols (name contains "subtract") are included by default and can be excluded with the Subtraction toggle.
- QA/non-clinical protocols are excluded by default.
- Protocols with no diagnostic series are excluded.
- With only one scanner loaded nothing is compared, so every series and setting is shown on the protocol cards and in the side-by-side view, and the Series, Scan and Recon toggles are hidden.
- Optional toggles add SPRs (scan projection radiographs), monitoring scans (SureStart, S&S and S&V series), injector details (including the injector protocol linked to each series), scan timing/delays, scan direction (scans and SPRs), CFOV, cardiac/ECG settings, start/end positions, voice prompts, and reconstruction details, including D-FOV.
- With the monitoring toggle on, every compared setting on a monitoring scan is listed: kV, mA, collimation, pitch, rotation time and, for SureStart, mode, intermittent interval, intermittent start ROI 1, threshold start ROI 1/2 and ROI mode.
- The cardiac/ECG toggle (on by default) compares ECG mode, phase, heart rate, beat, time resolution and cardiac recon mode (e.g. Segment), and the cardiac phases reconstructed on each series (e.g. CTA (75%), PhaseXact), compared as one set per series.
- Small differences in two timing settings are not differences: time resolution within 1 ms and wait time within 1 s (inclusive) count as the same value, in the review lists, agreement figures, matrix and side-by-side view. Close values are grouped around the most common one, which is shown as the target; each scanner's own value is still shown as set.
- The start / end positions toggle (off by default, because these are usually set per patient) compares start and end positions for scans and SPRs, and on each recon (as a Tidy-up reconstruction difference).
- Recon settings are switched on in groups: Kernel (the FC kernel on each recon); SureIQ / process (the SureIQ preset, recon process and filter, e.g. UE0, on each recon; the filter comes from the SureIQ preset); Artefact reduction (SEMAR, BHC, OSR); and Slice thickness / interval. A recon's SureIQ is compared by what the preset does (FC, recon process, Boost3D, OSR, filter, BHC), not its name.
- The SureIQ preset comparison compares FC, recon process, Boost3D, OSR, filter, BHC and the window settings.
- The recon D-FOV toggle (off by default, because D-FOV is often adjusted per patient) compares the display field of view on each recon, as a Tidy-up reconstruction difference.
- The voice prompts toggle (off by default) compares pre-scan and post-scan voice prompts on scans and SPRs, and SureStart voice timing, as Tidy-up items, since they do not change the scan.
- The scan start toggle (off by default) compares whether each scan starts on a manual button press (P) or automatically (A), as a Tidy-up item.
- Less often used options (Subtraction, QA / non-clinical, timing/delays, direction, start/end positions, voice prompts, scan start, recon D-FOV) sit under More options, whose button shows how many are changed from their default.
- On the review lists, SureExposure preset differences (shown by default) and SureIQ preset differences (left out by default, together with recon SureIQ differences) are switched on and off at the top of their own section. This changes only the review lists and their downloads, not the comparison tables.
- These fields in the export are never compared:
  - calculated by the scanner from other settings: CTDIvol, DLP (including DLP ProspON / ProspOFF), breath-hold time, total scan time, and range on scans, SPRs and recons, including vHP per-phase range (calculated from start and end positions);
  - do not change the scan: image transfer, SPR comment (a free-text label);
  - scan focus (Small / Large), slice mode and the scan's preset field;
  - SureStart intermittent, lock position and ROI condition;
  - recon interpolation (Interp, e.g. TCOT+, V-TCOT, ConeXact), application type (e.g. VOLUME, CTA, CaScore), Xact+ and time interval;
  - SPR display filter (e.g. FL03, FL04);
  - MultiView MIP/MinIP rendering.

## Matching

- Protocol matching is based on patient type + a normalised protocol name.
- Normalisation ignores case, spacing and most punctuation, but does **not** guess that differently named protocols are renames of one another.
- Repeated protocol names are matched in occurrence order.
- Reconstruction entries are matched by recon type + slice thickness, then the closest relevant settings. The side-by-side protocol view and the protocol matrix hover line recons up the same way, including pairing a recon whose slice thickness was changed with the recon it replaced (with the slice thickness / interval toggle on, see below), and compare each recon only between scanners that have it.
- With the slice thickness / interval toggle on, a recon set (type + thickness) present on at least half the scanners that have that series, but missing on a scanner, is listed for that scanner as a Tidy-up item. Sets are counted, so a scanner with one 0.5 mm Volume recon where at least half have two is listed too, and slice interval differences are listed too. When the scanner is short of a set but has a spare recon of the same type at a thickness most scanners don't have (typically a recon whose slice thickness was changed), the two are paired: the spare is compared as that recon, so the slice thickness change and any other setting changes are listed as Reconstruction differences rather than as a missing recon. MultiView reformats are compared as a setting of the volume they are made from (planes and thickness/interval; MIP/MinIP rendering is ignored), so the review item names the volume, e.g. `Recon Volume1 · 0.5 mm · Bone AiCE Sharp: MultiView`. The export lists a series' MultiViews without naming their volume; MultiView1 is taken to be made from Volume1, MultiView2 from Volume2, and so on (no series has more MultiViews than volumes, and one with only MultiView2 has it beside Volume2). A volume without a MultiView reads `No MultiView`. When a whole volume is missing, the Missing recon item covers its MultiView too.
- When several recons share a type and thickness, they are paired one to one with that scanner's recons of the same type and thickness, choosing the pairing that agrees on the most compared settings. Console order doesn't matter, so recons that are all present but in a different order give no items, and two recons are never both compared with the same one (which could miss a change or list one that isn't there).
- Series numbers on the review lists, their downloads, the protocol cards and the side-by-side protocol view are the console's: each SPR counts as its own series, and series the comparison leaves out (e.g. SPRs or monitoring scans with those toggles off) are still counted, so `Series 3` is the third series on the scanner. The cards and side-by-side view show each SPR as its own numbered series (SPR 1 is Series 1, SPR 2 is Series 2); where scanners number a series differently, each number is shown (e.g. `Series 4 / 5`).
- Each reconstruction item names the recon by this scanner's console name (e.g. `Volume2`) with its slice thickness, kernel and SureIQ, so it can be found on the scanner. A missing-recon item lists the recons of that type the scanner does have.
- SPRs (scouts) are compared scout-for-scout in scan order (SPR 1 with SPR 1, and so on), like other settings: tube angle, kV, mA and, with those toggles on, direction and positions. Tube angle is compared as the view, so 90° and 270° both count as lateral. If a scanner has the same views as most scanners but in a different scan order, and "swap the order, then change what's left" is fewer steps than listing the changes, it is listed as an SPR order swap (plus any remaining changes). Each protocol's SPR differences are combined into one Tidy-up instruction.

## Comparison basis

The default basis is **majority of scanners**.

- A protocol is common when present on at least half the included scanners.
- A setting has a majority only when there is a strict mode; ties are shown as **Needs a decision**.
- Reference-scanner mode is also available when a deliberate master is required.
- The headline agreement figure is pairwise scanner-to-scanner identical acquisition and is independent of the selected comparison basis.
- The agreement figures and protocol matrix are worked out by the same comparison that builds the review lists, so they only count what a review list would show under the current options (manual rules are not applied; protocol names, missing and uncommon protocols are counted separately).
  - Matrix: a protocol shows as differing on a scanner when that scanner's review list would have an item on it (or the difference is listed under its SureExposure preset), and as needing a decision when its only items are ties.
  - Agreement: two scanners count as identical on a protocol only when comparing them directly, both ways, turns up nothing to list. With the slice thickness / interval toggle on, a recon set one of the two has and the other lacks counts as a difference only when most scanners with that series have it (or, in reference-scanner mode, the reference has it); an extra recon set is not a difference.

## Core acquisition fields

Diagnostic series always compare:

- series type
- kV
- mA / SureExposure behaviour
- collimation
- pitch (the export gives pitch as a type, e.g. Standard or Detail; vHP scans give one per phase, e.g. Standard/Detail, compared as their pitch)
- rotation time

SureExposure and SureIQ presets are compared separately as well as being resolved where needed for protocol comparison. A series' SureExposure value is split into phases only at a spaced slash (`All Angio / ECG TAVI`), so preset names containing a slash (`Large Pt/Chest`, `Colon/KUB`) are kept whole: their SD is checked, and the protocols using them are counted.

## Harmonisation review priorities

- **Urgent:** only an SD/noise-target difference greater than 20% from the target.
- **Important:** other acquisition/dose-relevant differences such as kV, mA/AEC, preset swaps, collimation, pitch, rotation, series structure/type, preset setting differences and, when switched on, scan timing/delays, scan direction, CFOV, cardiac/ECG settings and the linked injector protocol. kV and mA on monitoring scans are at most Important.
- **Tidy-up:** naming/spelling, missing/uncommon items, reconstruction and reformat differences, SPR tasks, start/end positions, voice prompts, monitoring-scan settings other than kV and mA, and different preset names with equivalent settings.

Exactly 20% is currently not treated as Urgent.

## Manual rules

Manual rules allow local standards or accepted differences to override majority behaviour without hard-coding those choices into the product.

Rules can target:

- SureExposure presets
- protocol series
- protocol SPRs

A rule can:

- require a value or a condition: an exact value (`120`, `Standard`), `>x`, `>=x`, `<x`, `<=x`, an inclusive range (`80-100`, `80 to 100`, `between 80 and 100`), or alternatives joined by `or` or commas (`100 or 120`). Numeric conditions need a number (units such as `mm` are ignored), so a SureExposure preset name in the mA field does not meet `<300`. A setting that doesn't meet the rule is listed as a Manual rule item;
- allow a percentage difference from the comparison target (most scanners, or the reference scanner in reference mode): a difference within that percentage is left off the review list, and a larger one is listed as usual. This applies only where both values are the same apart from one number (e.g. `fixed 210 mA` and `fixed 200 mA`, or SD `2.41` and `1.85`); other differences, such as a different preset name or a tie, stay listed;
- explicitly allow any value.

Series rules apply to diagnostic series, not monitoring scans. Rules are stored in the user's browser and do not change the headline agreement figures.

## Guardrails for changes

- Do not turn a local preference into a universal clinical rule.
- Fix underlying matching/comparison logic rather than special-casing a reported scanner or protocol.
- Changes to parsing, matching, majority logic or priority tiers need stronger checking than ordinary UI changes.
