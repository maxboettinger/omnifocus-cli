# superlite build report

projection: fixed forecast saved at lint 2026-12-13T10:45:45 (plan edited since); partial forecast: 1 of 14 tasks (only those compared; wall-clock and agents not compared)

                         Projected    Actual  Delta
wall-clock (min)               n/a      69.2  n/a
agent cost (USD, +rework)      0.71      0.73  +0.02 (+3%)
task-minutes                   2.3       4.7  +2.4 (+103%)
agents                         n/a        30  n/a
cost split: agents $11.75, rework $2.98, coordinator $11.19 (69 turns, context median 277.2k, peak 360.5k, 1 compaction, largest 370.1k tokens; session $18.84), coordinator per task $0.80 (target $1.00), total $25.92
concurrency: peak 5 at once (projected 1); critical path actual T1 T2 T3; projected T1 (2.3 min)
model mix: opus 1 tasks $3.50, sonnet 13 tasks $11.23, coordinator fable $11.19
quality: tests 318 passed, 0 failed; first-time pass 7/14 (50%); rework dispatches 6; open incidents 11

task  model      pred  actual  delta             cost
T1    sonnet      2.3     4.7  +2.4 (+103%)    $0.727
B1    opus        n/a    11.0  n/a             $3.502  first-time miss
C0    sonnet      n/a     0.5  n/a             $0.241
C2    sonnet      n/a     9.4  n/a             $0.197  first-time miss
C3    sonnet      n/a     1.5  n/a             $0.152
(+9 smaller misses; `sl report --json` lists all)

takeaway: partial forecast 1 of 14; cost 3% over; biggest miss T1; biggest cost miss T1 (+$0.02)
