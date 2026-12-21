# Shift Hours

Check your payslip. Shift Hours works out each month's night, weekend, bank holiday, additional and overtime hours from your shifts, so you can compare them with the units on your payslip.

Everything you enter stays in the app on your phone; none of it is sent to me or anyone else. The app does contact two places: Quinyx, to fetch your calendar when you ask, and GitHub, once a day, to check for a new version (you can switch that off). If your phone backs up apps to your Google account, the app's data is included, so it comes back on a new phone. **Settings → Your data** spells this out.

<img src="docs/images/4-calendar.jpg" width="260" alt="The calendar, with the month's hours underneath">

## 1. Install

1. On your Android phone, open the [latest release](https://github.com/Risquu/shift-app/releases/latest) and download the `.apk` file.
2. Open it. Your phone will ask you to allow installs from your browser or files app: allow it, then tap **Install**.

When there's a new version, the app tells you and offers the download. Install it over the old one: nothing is lost.

## 2. Set up

<img src="docs/images/1-setup.jpg" width="260" align="right" alt="The setup buttons on the calendar">

Choose one:

- **Build my own rota**: fill in your repeating rota from the rota book. Tap a day in the grid and pick the shift.
- **3 on, 3 off**: for night staff. Pick the first night of any block of three.
- **Import a calendar**: bring your shifts in from Quinyx (below). Good if your rota doesn't repeat; import again each month.

On the **Rota** screen, set your **contracted hours** (37 unless yours differ). The app checks your rota averages to them.

<br clear="right">

## 3. Your Quinyx calendar link

<img src="docs/images/quinyx-link.png" width="260" align="right" alt="Quinyx, MyPage, Web Calendar">

1. In the Quinyx app, open the menu, then **MyPage** → **Web Calendar**.
2. Turn on **Enabled** and **Scheduled shifts**.
3. Tap **Generate**, then **Copy link**.
4. In Shift Hours, tap **Import** (top of the calendar), paste the link and tap **Fetch my shifts**.

The app compares Quinyx with your calendar minute by minute and asks what happened wherever they differ: a shift only in Quinyx, one missing from it, or times that differ (you stayed an hour late, say, or Quinyx has you finishing earlier). You can add a note to any day as you go. Differences you keep (for example, time you worked that Quinyx doesn't show) are listed at the bottom, with a button to share the list, so you can ask for your timesheet to be corrected.

**Keep the link private:** anyone who has it can see your rota.

<br clear="right">

## 4. Day to day

<img src="docs/images/5-day.jpg" width="260" align="right" alt="A day's details">

Tap any day on the calendar to:

- **Add a shift**: a swap, an extra shift, or extra time as TOIL
- record that you **came in early or stayed late**, paid or as TOIL
- record that you **left early or started late**: owed (made up later) or taken as TOIL
- **Take as TOIL**: a rostered shift you took off
- **Edit** times, or **Remove** a shift you swapped away
- write **notes** for the day (a small blue dot marks days with a note)

Changed days are underlined in orange. If a change leaves you short of your rota (a shift removed or cut short and not made up with a swap), the day and the Summary show the **hours owed**. Your basic pay stays the same; the figure is for you and your manager, who fills owed hours before giving out extra hours. Changed something by mistake? Tap **Undo** in the bar that appears.

<br clear="right">

## 5. Check your payslip

<img src="docs/images/6-summary.jpg" width="260" align="right" alt="The monthly summary">

Open **Summary** for the month. It lists the hours for each enhancement, ready to compare with the units on the payslip that pays for that month (the 26th of the next month).

- **Check against my payslip:** type in the payslip's units. Each line that matches gets a tick; any difference is shown.
- **Share** (top right): tick what to include, then send it with **By app** (Gmail, WhatsApp or any other app on your phone), copy it, or save it:
  - as a **message**, full or short (short: dates like 4/12, rostered shifts unmarked)
  - as a **timesheet**: PDF, Excel (opens in Google Sheets too) or Word, sent, saved or printed

  Hours only, never pay; notes only if you tick them.
- **Shifts to your calendar:** Share → Add my shifts to a calendar app makes a calendar file of your shifts between two dates. Samsung Calendar, Outlook and Apple Calendar open it; for Google Calendar, import it on calendar.google.com (Settings, Import and export), since Google's phone app can't import files.

Only want the hours? Just leave your pay out of Settings.

**No night, weekend or bank-holiday rates on your contract?** In **Settings → Pay and enhancements**, choose **Pay without enhancements**: the app leaves those lines out and still works out extra hours and your pay.

To see your next take-home pay, fill in **Settings**:
- **Pay:** your hourly rate, the salary for your hours, or the full-time salary.
- **Deductions:** your tax code, pension (LGPS or other), any student loan, and anything else taken from your pay, such as a salary sacrifice scheme.

It's an estimate, so check it against your payslip.

<br clear="right">

## Good to know

- **Back up** in Settings before changing phones: it saves a file you can restore. The file holds everything you've entered, pay included, so keep it to yourself. Your Quinyx link is left out unless you tick it.
- **A new rota?** Change it on the Rota screen and choose when it starts: today, a date of your choice (next month, say), or everywhere to fix a mistake. If you change a new rota before it starts, the old one still covers the days until then.
- **Christmas, Boxing Day or New Year at a weekend:** the weekend day pays the weekend rate and the weekday after it the bank-holiday rate. If your employer pays both, tick the box in Settings → Bank holidays.
- **TOIL** keeps your balance: time banked from the calendar plus anything you add on the TOIL screen.
- **Just a rota calendar?** In Settings → Pay and enhancements, choose **Nothing**: shifts and TOIL only, no Summary.
- Bank holidays are filled in automatically.
- **When the clocks change**, a night counts by its clock times (21:45 to 07:45 is always 10 h), as payroll counts it.

Free and open source under the [MIT licence](LICENSE). For developers: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).
