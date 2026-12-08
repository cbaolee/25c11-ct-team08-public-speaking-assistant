# Email templates

The two emails Supabase Auth sends for this app, and the emails the app sends itself (the Schedule reminder, the Weekly Report Email and the Monthly Report Email). The two Auth emails show a 6-digit code that the user types into the app; neither has a link. Supabase can only use them when the project has its own SMTP server (see [architecture.md, 11.3 Email](../../architecture.md#113-email)).

| File | Supabase template | Subject |
| --- | --- | --- |
| `confirm_signup.html` | _Authentication → Email Templates → Confirm signup_ | `Voxora Speaking Assistant - Your verification code` |
| `reset_password.html` | _Authentication → Email Templates → Reset password_ | `Voxora Speaking Assistant - Your verification code` |

## How to update a template

1. Edit the file here and open it in a browser to check it.
2. In Supabase, open the template, set the subject from the table above, paste the whole file into _Message body_ and save.
3. Send yourself a test: sign up with a new address, or use _Forgot password?_ on Log in.

The file in this folder is the reference: change it here first, then paste it into Supabase.

## Variables

| Variable | Value |
| --- | --- |
| `{{ .Token }}` | The 6-digit code. Required in both templates: the app has no link to click. |
| `{{ .Email }}` | The address the email is sent to. |
| `{{ .Data.display_name }}` | The user's display name, copied from `profiles.display_name` to the account's user metadata at sign up and on every name change. Accounts made before the copy existed have none until they change their name, so the greeting falls back to "Hi,": `{{ if .Data.display_name }}Hi {{ .Data.display_name }},{{ else }}Hi,{{ end }}`. |
| `{{ .SiteURL }}` | The project's _Site URL_ (_Authentication → URL Configuration_). Not used by these templates. |

## Rules that must match the project settings

- **Code length:** _Authentication → Providers → Email → Email OTP Length_ must be 6, the same as `app_constants.toml` `[auth] otp_length`.
- **Expiry:** both templates say "This code expires in 60 minutes". Keep _Email OTP Expiration_ at 3600 seconds, or change the sentence in both files.

## Design

The emails follow the app's look (tokens in `src/web/static/css/base.css`):

- Page `#F7F8FA`, white card with a `#E3E7EE` hairline and 14 px corners, like the app panels.
- Dark top bar `#0B1020` like the Landing top bar, with the logo (blue square, white sound bars, one amber bar) built from table cells, since Gmail blocks SVG.
- Title in EB Garamond, other text in Inter, loaded from Google Fonts; mail apps that block web fonts use Georgia and Arial.
- The code sits in the soft blue panel of the app's code field (`#EAF0FE`, border `#BBD0FB`); the expiry line is a warn pill (`#FEF3C7` / `#92400E`).
- Tables and inline CSS only, at most 560 px wide, so the email looks the same in Gmail, Outlook and on phones.
- No tracking links and no images.

## Practice reminder (sent by the app)

`practice_reminder.html` and `practice_reminder.txt` are **not** pasted into Supabase. `src/app/schedule/mailer.py` reads them, fills them with `string.Template` and sends one multipart email (text + HTML) through the app's SMTP settings (`SMTP_*`, `APP_URL` in `.env`), separate from Supabase Auth.

| Subject | Preheader (first line in the inbox) | When |
| --- | --- | --- |
| `Voxora Speaking Assistant - You have a scheduled practice in 30 minutes` | `Practice in 30 minutes: 10 min at 19:30` (no length: `Practice in 30 minutes at 19:30`) | timed session |
| `Voxora Speaking Assistant - You have a scheduled practice today` | `Practice today (all day): 10 min` (no length: `Practice today (all day)`) | all-day session (sent at 08:00) |

Times are in the event's own time zone. Placeholders: `$greeting`, `$heading`, `$preheader`, `$when`, `$length`, `$category`, `$script`, `$note_row` (HTML) / `$note_line` (text), `$button`. The mailer escapes the display name, note and script title before they go into the HTML part. The **Open practice** button links to `{APP_URL}/?checkin=<event id>@<YYYY-MM-DD>`, which opens that day in Schedule after log in; without `APP_URL` there is no button. Same design rules as above; the session details sit in the soft blue panel.

## Weekly and Monthly Report Email (sent by the app)

`weekly_report.html` and `weekly_report.txt` are also filled by `src/app/schedule/mailer.py` (`send_weekly_report`, `send_monthly_report`) and sent through the same SMTP settings. Each cron job sends its email once, when the report is stored, and only to users who turned on **Report email** in Settings (`preferences.email_weekly_report`, off by default). The Overview Report has no email.

Subjects: `Voxora Speaking Assistant - Your last week report`, `Voxora Speaking Assistant - Your last month report`. The HTML part has the same order as the Report Card in the app: average score with its change (`$score_block`), the summary with its numbers marked (`$summary_block`), Scores by part (`$charts_block`; no Trend Chart, since mail apps drop SVG), ★ Went well and ❗ Needs work (`$lines_block`), Practice next | Recommended plan (`$foot_block`), `$button`, `$footer`. The two columns are inline blocks, so they stack on a narrow screen. The text part uses `$period`, `$score`, `$summary_line`, `$went_well_line`, `$needs_work_line`, `$bar_lines`, `$practice_lines`, `$plan_lines`. Every text is escaped before it goes into the HTML part. The **Open report** button links to `<app url>/?weekly=<week start>` or `<app url>/?monthly=<month start>`, where the app url is `app_constants.toml` `[email] app_url` (change it after a new deploy), or `.env` `APP_URL` when that is empty, which opens the latest report of that kind in the report card at the top of Home after log in; without `APP_URL` there is no button.
