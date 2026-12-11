# Shift Hours: for developers

## Pay rules

These are the defaults; the rates, night hours, contract and pay day are settings.

- Every hour of a shift is paid (no unpaid breaks). Rostered hours are covered by salary.
- Clock changes are ignored, as payroll ignores them: a shift counts by its clock times, so a night is always 10 h (`dates.js` has no time zones).
- Bonuses stack, per hour: night (20:00 to 06:00) +0.33, weekend (Saturday 00:00 to Monday 00:00) +0.5, bank holiday +1. A contract without enhancements (a setting) has none of these.
- In the forecast, each line's rate is rounded to the penny before it is multiplied by the hours, as payroll does: on £16.0795 an hour, nights are paid at £5.31, so 132 h is £700.92 (checked against a real payslip, 11 Dec 2026).
- Extra hours are judged over the rota cycle (6 weeks by default): on a contract under 37 hours, the first (37 − contract) × 6 extra hours are additional hours at 1×, and the rest is overtime at 1.5×. Bonuses still apply on top.
- Hours belong to the month they're worked in, so a night shift on the 31st is split at midnight. A month's enhancements are paid on the 26th of the next month, or the last working day before it.
- Bank holidays for England and Wales are worked out each year. When Christmas, Boxing Day or New Year's Day falls at a weekend, only the substitute weekday pays the bank-holiday rate; the weekend day pays the weekend rate (the rota showed this for Boxing Day 2026). A setting pays both. Data from before 0.4.0 (schema 1) is moved to the new default once.
- TOIL: extra time can be banked instead of paid. A rostered shift taken as TOIL is paid as if worked, enhancements included.
- Sleep-ins are counted separately and are not part of the hourly totals. For the forecast they are paid a set amount a night or a rate an hour asleep (a setting).
- Hours owed: in each rota period, what the rota planned (an older rota's shifts for days frozen by a rota change) minus the rostered time (rota, swaps, shifts taken as TOIL). Shown, not deducted: basic pay is the same every month, and the manager fills owed hours before giving out additional hours or overtime, so extra hours marked as such are paid as such.

## Deductions

`web/js/deductions.js` turns gross pay into take-home: income tax (rest of UK, and Scottish codes), Class 1 National Insurance, student and postgraduate loans, LGPS or another pension, and the user's own deductions. It works month by month, as an M1 tax code would, so a cumulative payslip can differ slightly. Unless the user types their LGPS rate, the band comes from yearly pensionable pay (salary plus the last 12 months' enhancements, extra hours and sleep-ins), as employers set it for the year, not from one month's pay.

The figures live in a table per tax year, with their sources in the file's header. **Add the next year's entry before each April**, from GOV.UK's "Rates and thresholds for employers" and the LGPS bands at lgpsmember.org. Until then the app uses the latest year it has and says so on the forecast.

## Layout

- `web/`: the app itself, plain HTML, CSS and JavaScript with no build step.
  - `js/engine.js`: shifts, the rota, cutting shifts at every rate boundary, monthly and rota-period totals, the pay forecast.
  - `js/holidays.js`: bank holidays for England and Wales.
  - `js/deductions.js`: tax, NI, pension, student loans and other deductions.
  - `js/ical.js`: reading a calendar feed and comparing it with the calendar, as blocks of time (so a shift an hour longer is an hour's difference), and only within the feed's window (a shift cut by its edge is compared on the inside only).
  - `js/export.js`: the month as a timesheet (.pdf, .xlsx, .docx, or a page to print) or as text (full or short), and shifts as a calendar file (.ics). All written directly, with no library: .xlsx and .docx are zips of XML; the PDF uses the standard Helvetica fonts, with their character widths in the file for laying out columns.
  - `js/store.js`: saving, backups and migrating old data. `js/platform.js`: the bridge to the Android app, sharing, and the update check.
  - `js/ui/`: the interface, one file per screen. `core.js` holds the shared parts (state, helpers, sheets, undo, event handling) and the registries each screen adds to: `VIEWS`, `SHEETS`, and the handlers for `data-act` (clicks), `data-ch` (changes) and `data-form` (submits). `main.js` starts the app and is loaded last.
  - `tests/`: `index.html` runs the engine tests, each checked against hours worked out by hand; `ui.html` drives the real interface (taps, typing, forms) through the main journeys.
- `android/`: a small Java shell that shows the web app in a WebView, fetches the feed, saves backups and exports, prints, shares text and files through Android's share sheet (`SharedFiles` hands the latest shared file over read-only), copies text and opens update downloads.
- `tools/`: `test.sh` runs both test pages in a headless browser (Edge on Windows, Chrome on Linux) and fails if any test does; `build-apk.sh` builds the APK with the Android SDK's own tools (no Gradle), on Windows or Linux.

## Privacy

Nothing the user enters is sent to the developer: there is no server, analytics or crash reporting. What leaves the phone is listed in Settings → Your data: the calendar feed (fetched from Quinyx on request), the daily update check against GitHub (can be switched off), Android's own backup to the user's Google account (`allowBackup="true"`, kept so data survives a new phone), and whatever the user shares or saves. Backups leave out the calendar link unless the user ticks it. Shared summaries, timesheets and calendar files never include pay; notes only when ticked. Shared files are written to the app's cache, one at a time. Keep it this way: adding anything that sends data to the developer would make them a data controller for colleagues' data.

## Building

In Git Bash, with Android Studio installed (for its SDK and Java):

```sh
sh tools/test.sh        # engine and interface tests
sh tools/build-apk.sh   # android/build/shift-hours-<version>.apk
```

## Releasing

1. Raise `SA.VERSION` in `web/js/platform.js` and the `?v=` tags in `web/index.html` (they make browsers fetch every file afresh). Android only installs an update with a higher version, signed with the same key.
2. Commit and push. GitHub Actions runs the tests on every push (`.github/workflows/test.yml`).
3. Tag with the release notes as the message, and push the tag:
   ```sh
   git tag -a v1.2.3 -F notes.md
   git push origin v1.2.3
   ```
   `.github/workflows/release.yml` then runs the tests, checks the tag matches the version, builds and signs the APK, and publishes the release with the APK attached.

The workflow needs two repository secrets (Settings, then Secrets and variables, then Actions): `KEYSTORE_BASE64`, the release keystore encoded as base64, and `KEYSTORE_PASSWORD`, its password. Anyone who can push a tag to this repository can publish a signed update, so keep the account secure (two-factor sign-in).

## Updates

The app checks this repository's latest GitHub release once a day and offers its APK when the version is newer. Installing it over the old one keeps all data.
