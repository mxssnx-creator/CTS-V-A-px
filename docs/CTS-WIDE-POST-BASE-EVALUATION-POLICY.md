# CTS-wide post-Base evaluation policy

Applies to every CTS-* trading project and every backtest, replay, and execution report.

## Performance interpretation

- The pre-Base candidate pool contains unvalidated signal and configuration lanes. Its pooled PF may be low and is
  diagnostic only; it is not evidence about the performance of validated or executed trades.
- Evaluate Base qualification separately. A lane advances only after its configured closed-sample, minimum-PF,
  net, drawdown, recency, and other enabled gates pass.
- Post-Base stage results count only closed positions opened while that lane was valid. Report Main, Real, Exec,
  and the selected execution book separately. Do not mix unvalidated pool results into those PF values.
- Each next-stage set receives entries only from its validated parent lane. Evals use closed positions only.
- Before execution, require the exact latest 25 closed results and enforce PF greater than 1 and at least the
  configured stage, range, and bracket floor. A lane that lacks 25 closes or fails that PF check contributes no
  execution entry.
- Report PF as unavailable when a result has no closed trades. Zero executions or too few samples is incomplete
  evidence; do not describe it as a profitable or successful result.

## Required report fields

For each stage and for the selected execution book, include validated lane counts, closed sample counts, PF, net
result, drawdown, entries or executions, and the gate floors used. Keep the candidate-pool summary separate from
post-Base results. Show the final Last-25 pass, PF-rejection, insufficient-sample, and selected counts. Any CTS
port must preserve these distinctions in its UI, logs, tests, and HTML reports.
