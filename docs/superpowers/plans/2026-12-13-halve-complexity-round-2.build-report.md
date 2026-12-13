# superlite build report

projection: fixed forecast saved at lint 2026-12-13T15:04:00

                         Projected    Actual  Delta
wall-clock (min)               n/a     130.7  n/a
agent cost (USD, +rework)       n/a     22.53  n/a
task-minutes                   n/a      78.2  n/a
agents                         n/a        38  n/a
cost split: agents $17.10, rework $5.43, coordinator $16.82 (178 turns, context median 200.2k, peak 367.0k, 1 compaction, largest 367.6k tokens; session $33.33), coordinator per task $16.82 (target $1.00), total $39.35
concurrency: peak 1 at once (projected 5); critical path actual T3; projected P1 > S1 > S3 > X3 > D1 (15.8 min)
model mix: sonnet 1 tasks $22.53, coordinator fable $16.82
quality: tests 316 passed, 0 failed; first-time pass 0/1 (0%); rework dispatches 7; open incidents 8

task  model      pred  actual  delta             cost
T3    sonnet      n/a    78.2  n/a            $22.532  first-time miss

takeaway: no projection to compare against
