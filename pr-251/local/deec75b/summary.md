# Local QA run at deec75b

Commit `deec75b992dd0aa907e3f6a19ef1dbe7e9f4340c`. 0 min on 2026-12-16T05:09:54.890Z.

| Step | Result | Time | Detail |
|---|---|---|---|
| gate | passed | 0s | gate 81/81 |
| checks | skipped | 0s | checks skipped (not in --only); not in --only |
| races | passed | 21s | races 32/32 |
| events | skipped | 0s | events skipped (not in --only); not in --only |
| venue | skipped | 0s | venue skipped (not in --only); not in --only |
| staging | skipped | 0s | staging skipped (not in --only); not in --only |


Specs run against the stand-in database, as in CI. The server path (RUNOUT_DATABASE_URL) is off: the race tests cover it on local Postgres and runout-dev's preview of dev covers it on staging.

For the sign-off:

```
Local run: deec75b992dd0aa907e3f6a19ef1dbe7e9f4340c gate 81/81, checks skipped (not in --only), races 32/32, events skipped (not in --only), venue skipped (not in --only), staging skipped (not in --only); 0 min
```

- Screens: https://github.com/sxnmit/runout/tree/screenshots/pr-251/deec75b
- QA walk-through (report.md, index.html, shots/): https://github.com/sxnmit/runout/tree/screenshots/pr-251/qa/deec75b
