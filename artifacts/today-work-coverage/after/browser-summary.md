# Final local browser verification

Built web release and compiled AppModule served through a disposable loopback HTTPS proxy. Restored synthetic sales-demo database, ordinary Live clock, blocked all foreign browser origins and unauthorized request mutations. No production requests or test data changes outside the isolated clone.

| Account role | Work | Daily priorities | Now | Next | Mobile + desktop |
|---|---:|---:|---:|---:|---|
| owner | 3 | 1 | 1 | 11 | Passed |
| teacher | 7 | 2 | 0 | 23 | Passed |
| student | 8 | 2 | 0 | 18 | Passed |
| parent | 2 | 1 | 0 | 18 | Passed |
| admin | 1 | 0 | 1 | 10 | Passed |
| ops | 9 | 0 | 0 | 2 | Passed |
| reception | 2 | 0 | 0 | 4 | Passed |
| counsellor | 3 | 0 | 0 | 2 | Passed |

All eight accounts authenticated through the real browser UI and received the correct institution/actor-scoped current manifest. Verified exact priority identity set, counts, and civil horizon. Each role has Today and Work screenshots on 393×852 and 1280×800. No horizontal overflow, page errors, API errors, unauthorized mutations or foreign browser origins were observed in the final role run.

## Actual interactions

- Owner acknowledgement: opening the announcement retained the exact Work obligation. Acknowledge cleared it (3→2), created the exact completed receipt, and displayed the recorded acknowledgement in Completed. Evidence: acknowledgement-before.png, acknowledgement-recorded.png, acknowledgement-work-completed.png.
- Teacher Work: exact search, Area + Routine + due date, Urgent only, separate Waiting repair requests. Today More days expands connected events through the full horizon and Show fewer days collapses later days.
- Operations Work: Waiting + Resources and Routine; due-on date isolates Mathematics loan; added-on date isolates the three earlier-issued loans.
- Borrower and custodian return routes: teacher reaches exact Projector 004 loan with earlier-return claim but no Record return authority; operations reaches the same loan from Waiting and opens Record return. No loan return was submitted. The initial auxiliary navigation capture raced rendering and attempted the operations item in Needs me. Loaded detail and form verification subsequently passed and is recorded separately in return-actions-verified.json.

## Evidence files

- after.json — complete role, manifest, screenshot, and acknowledgement receipt.
- controls-verified.json — teacher and operations filter, Waiting, and agenda-expansion checks.
- return-actions-verified.json — loaded resource detail and form authority verification.
- contact-sheet-today-mobile.png, contact-sheet-work-mobile.png, contact-sheet-today-desktop.png, contact-sheet-work-desktop.png — visual review sheets.
- browser-run.log, controls-run.log, return-actions-run.log — current run results.

Native device and deployed release were outside this local browser run. The original historical demo data was not refreshed to match the wall-clock day, and only the one independently authorized acknowledgement changed the isolated fixture.
