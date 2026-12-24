# Failure test results

## Local exercise, 22 December 2026

`backend/scripts/failover-exercise.mjs` builds the whole system on one computer (two copies of ExecUI, a leader and a standby PostgreSQL 18, Redis, file storage) and breaks it while six simulated people use it. It was run six times.

**What this proves and what it doesn't.** It measures how ExecUI behaves when something fails. The router and promotion rule are stand-ins for Railway's HAProxy and Patroni. Failover on Railway hasn't been tested yet, so its times aren't known.

| # | Test | Result |
|---|---|---|
| 1 | An application server crashes | Up to 1 second of errors (1–21 failed requests), until the load balancer notices. No changes lost, nobody signed out |
| 2 | Planned restart of both servers | No failed requests in the last three runs. An earlier run failed 21; servers now keep accepting for 4 seconds after being told to stop |
| 3 | The server running a job dies | Another took over when the lease ran out (3 seconds in the test, 2 minutes in production). The job ran once |
| 4 | Redis hangs | No failures. Slowest request 0.6 seconds |
| 5 | File storage stops | Uploads refused with a clear message, no broken records. Earlier files fine afterwards |
| 6 | Network to the database lost for 6 seconds | No failover, no failures. Requests waited up to 6.6 seconds |
| 7 | Replication stops | Reported as critical. Caught up within a second of returning |
| 8 | The leading database crashes | Standby promoted after about 2 seconds. No failed requests; slowest 2.6 seconds. **One confirmed change was lost in one of the six runs** |
| 9 | The old leader returns | Rejoined as a standby, refused changes, overwrote nothing |
| 10 | Planned failback | No changes lost, no failed requests; slowest 1.5 seconds |
| 11 | Backup and restore | All 144 tables matched after restoring on another server. A damaged backup was refused. The "Railway is lost" scripts rebuilt the database and files |

**About the lost change.** With ordinary streaming replication the leader confirms a save a moment before the standby has it. If it crashes in that moment, the change is gone. This is well inside the one-minute target, but it isn't zero. Only synchronous replication removes it, and that makes every save slower.

## On Railway

Run each in the rehearsal environment before production, and fill this in.

| Test | How | Date | Service down for | Changes lost |
|---|---|---|---|---|
| ExecUI copy crashes | Restart one replica under load | | | |
| Leader crashes | Stop the leading Postgres service | | | |
| Planned switchover | Make primary on a standby | | | |
| Failback | Make primary on the original | | | |
| Standby lost | Stop one standby, look for the alert | | | |
| Point-in-time restore | Restore to 10 minutes ago | | | |
| Outside backup | Runbook, "Railway is lost", steps 1–6 | | | |
