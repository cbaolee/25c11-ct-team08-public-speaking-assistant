"""Send the app's own emails over TLS: Schedule reminders and the Weekly and Monthly Report
Email."""

import html
import logging
import re
import smtplib
import ssl
from datetime import date
from email.message import EmailMessage
from functools import lru_cache
from pathlib import Path
from string import Template
from urllib.parse import quote
from zoneinfo import ZoneInfo

from src.app.config import settings
from src.app.constants import CONSTANTS
from src.app.weekly import stats

logger = logging.getLogger(__name__)
_TEMPLATE_DIR = Path(__file__).resolve().parents[3] / "docs" / "email_templates"
_DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_FONT = "font-family:Inter,Arial,Helvetica,sans-serif;"
_CATEGORIES = {
    "any": "Any topic",
    "cinematography": "Cinematography",
    "gender_studies": "Gender Studies",
    "information_technology": "Information Technology",
    "learning_experiences": "Learning Experiences",
    "sports": "Sports",
    "wildlife": "Wildlife",
}


# Every email of the app starts its subject with this (the Auth emails too, set in Supabase)
SUBJECT_PREFIX = "Voxora Speaking Assistant - "


def app_url() -> str:
    """Origin of the email links: [email] app_url, else .env APP_URL ("": no button)."""
    return (CONSTANTS["email"]["app_url"] or settings.app_url).rstrip("/")


class MailError(Exception):
    """An email could not be sent."""


@lru_cache(maxsize=4)
def _template(extension: str, name: str = "practice_reminder") -> Template:
    path = _TEMPLATE_DIR / f"{name}.{extension}"
    return Template(path.read_text(encoding="utf-8-sig"))


def _deliver(msg: EmailMessage) -> None:
    """Send one message with the SMTP settings (465: TLS from the start, else STARTTLS)."""
    context = ssl.create_default_context()
    if settings.smtp_port == 465:
        client = smtplib.SMTP_SSL(
            settings.smtp_host, settings.smtp_port, timeout=20, context=context
        )
    else:
        client = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20)
    with client:
        if settings.smtp_port != 465:
            client.starttls(context=context)
        if settings.smtp_user:
            client.login(settings.smtp_user, settings.smtp_password)
        client.send_message(msg)


def _button(url: str, label: str) -> str:
    return (
        '            <table role="presentation" cellpadding="0" cellspacing="0" border="0" '
        'style="margin:0 0 20px;"><tr><td style="background-color:#1D4ED8;border-radius:10px;">'
        f'<a href="{html.escape(url, quote=True)}" '
        'style="display:inline-block;padding:12px 22px;'
        f"{_FONT}font-size:15px;line-height:1.2;font-weight:600;color:#FFFFFF;"
        f'text-decoration:none;">{html.escape(label)}</a></td></tr></table>'
    )


def send_reminder(to: str, occurrence: dict, display_name: str | None) -> None:
    """Render and send one reminder."""
    try:
        if not settings.smtp_host:
            if settings.app_env == "dev":
                local, _, domain = to.partition("@")
                logger.info("Schedule reminder would be sent to %s", f"{local[:1]}***@{domain}")
                return
            raise MailError("smtp not configured")
        local_start = occurrence["start"].astimezone(ZoneInfo(occurrence["timezone"]))
        day = occurrence["day"]
        # Fixed English names: strftime %a/%b follow the server locale.
        date_label = (
            f"{_DAYS[local_start.weekday()]}, {local_start.day} "
            f"{_MONTHS[local_start.month - 1]} {local_start.year}"
        )
        all_day = occurrence["all_day"]
        length = occurrence.get("duration_min")
        clock = local_start.strftime("%H:%M")
        # The subject is fixed per kind; the preheader (first line in the inbox) has the details
        if all_day:
            subject = f"{SUBJECT_PREFIX}You have a scheduled practice today"
            preheader = "Practice today (all day)" + (f": {length} min" if length else "")
        else:
            subject = f"{SUBJECT_PREFIX}You have a scheduled practice in 30 minutes"
            preheader = "Practice in 30 minutes" + (f": {length} min" if length else "")
            preheader += f" at {clock}"
        script_kind = occurrence.get("script_kind")
        script = (
            occurrence.get("script_title") or ""
            if script_kind == "saved"
            else "AI script, written when you check in"
            if script_kind == "ai"
            else "Free choice"
        )
        values = {
            "greeting": f"Hi {display_name}," if display_name else "Hi,",
            "when": date_label + (", All day" if all_day else f", {clock}"),
            "length": f"{length} min" if length else "Any length",
            "category": _CATEGORIES[occurrence["category"]],
            "script": script,
            "note": occurrence.get("note") or "",
            "heading": "Practice today" if all_day else f"Practice at {clock}",
            "preheader": preheader,
        }
        url = ""
        if app_url():
            value = quote(f"{occurrence['event_id']}@{day.isoformat()}", safe="@-")
            url = f"{app_url()}/?checkin={value}"
        text_values = {
            **values,
            "note_line": f"Note: {values['note']}\n" if values["note"] else "",
            "button": f"Open practice: {url}\n" if url else "",
        }
        escaped = {key: html.escape(str(value)) for key, value in values.items()}
        escaped["note_row"] = (
            "              <tr>\n"
            f'                <td width="96" valign="top" style="padding:6px 0;{_FONT}'
            'font-size:13px;line-height:1.5;font-weight:600;color:#5B6475;">Note</td>\n'
            f'                <td valign="top" style="padding:6px 0;{_FONT}'
            f'font-size:15px;line-height:1.5;color:#1B2433;">{escaped["note"]}</td>\n'
            "              </tr>\n"
            if values["note"]
            else ""
        )
        escaped["button"] = _button(url, "Open practice") if url else ""
        msg = EmailMessage()
        msg["From"], msg["To"], msg["Subject"] = settings.smtp_from, to, subject
        msg.set_content(_template("txt").substitute(text_values))
        msg.add_alternative(_template("html").substitute(escaped), subtype="html")
        _deliver(msg)
    except Exception as exc:
        if isinstance(exc, MailError):
            raise
        raise MailError("reminder delivery failed") from exc


def _short_date(day: date) -> str:
    return f"{day.day} {_MONTHS[day.month - 1]} {day.year}"


def _number(value: float) -> str:
    return f"{value:.1f}".rstrip("0").rstrip(".")


_PARTS = (
    ("accuracy", "Accuracy"),
    ("fluency", "Fluency and pacing"),
    ("pronunciation", "Clarity and intonation"),
    ("semantic", "Meaning match"),
)
_LABEL = f"margin:0 0 10px;{_FONT}font-size:16px;line-height:1.4;font-weight:700;color:#1B2433;"
_CELL = f"{_FONT}font-size:13px;line-height:1.4;color:#1B2433;"
_FILL = "font-size:0;line-height:0;"


def weekly_score_rows(stats: dict) -> list[tuple[str, float, float | None]]:
    """(label, this report's average, change since the last report) of each scored part."""
    scores, change = stats.get("scores") or {}, stats.get("change") or {}
    return [
        (label, scores[key], change.get(key))
        for key, label in _PARTS
        if scores.get(key) is not None
    ]


def weekly_plan_lines(plan: dict | None) -> list[str]:
    """The suggested sessions as short lines, for example 'Tue 8 Dec at 19:00, 10 min'."""
    lines = []
    for item in (plan or {}).get("items") or []:
        day = date.fromisoformat(item["date"])
        when = f"{_DAYS[day.weekday()]} {day.day} {_MONTHS[day.month - 1]}"
        lines.append(f"{when} at {item['time']}, {item['duration_min']} min")
    return lines


def _signed(change: float | None) -> str:
    if change is None or abs(change) < 0.5:
        return ""
    return f" ({'+' if change > 0 else '-'}{_number(abs(change))})"


def _chip(text: str, background: str, color: str) -> str:
    return (
        f'<span style="display:inline-block;margin:0 6px 6px 0;padding:4px 10px;'
        f"border-radius:999px;background-color:{background};color:{color};{_FONT}"
        f'font-size:13px;line-height:1.4;font-weight:600;">{html.escape(text)}</span>'
    )


def _keys_html(keys: list[dict]) -> str:
    """Practice next as keys: a blue chip with the label, then orange chips with the missed words
    or the plain value (for example "122.5 -> 130 wpm")."""
    if not keys:
        return ""
    rows = []
    for key in keys:
        parts = _chip(key["label"], "#EAF0FE", "#1D4ED8")
        parts += "".join(_chip(word, "#FFEDD5", "#9A3412") for word in key.get("words", []))
        if key.get("value"):
            parts += f'<span style="{_CELL}font-weight:600;">{html.escape(key["value"])}</span>'
        rows.append(f'<div style="margin:0 0 4px;">{parts}</div>')
    return f'<p style="{_LABEL}">Practice next</p><div>{"".join(rows)}</div>'


def _key_lines(keys: list[dict]) -> list[str]:
    return [
        f"{key['label']}: {', '.join(key['words'])}"
        if key.get("words")
        else f"{key['label']}: {key['value']}"
        if key.get("value")
        else key["label"]
        for key in keys
    ]


_INK = "#1B2433"
_MUTED = "#5B6475"


def _col(inner: str) -> str:
    """One of two columns side by side; on a narrow screen the second one wraps under it."""
    return (
        '<div style="display:inline-block;width:100%;max-width:232px;vertical-align:top;'
        f'margin:0 0 20px;">{inner}</div>'
    )


def _two_cols(left: str, right: str) -> str:
    if not (left and right):
        return f"            <div>{left or right}</div>\n" if left or right else ""
    gap = '<div style="display:inline-block;width:16px;"></div>'
    return f'            <div style="font-size:0;">{_col(left)}{gap}{_col(right)}</div>\n'


def _score_block(overall: float | None, change: float | None) -> str:
    """Big average score with its change pill, like .wk-score in the app."""
    number = "–" if overall is None else _number(overall)
    pill = ""
    if change is not None and abs(change) >= 0.5:
        up = change > 0
        background, color = ("#DCFCE7", "#166534") if up else ("#FEF3C7", "#92400E")
        sign = "+" if up else "-"
        pill = (
            f'<span style="display:inline-block;margin-left:10px;padding:3px 10px;'
            f"border-radius:999px;"
            f"background-color:{background};color:{color};{_FONT}font-size:13px;font-weight:600;"
            f'vertical-align:middle;">{sign}{_number(abs(change))} since the last report</span>'
        )
    return (
        '            <p style="margin:18px 0 6px;">'
        f"<span style=\"font-family:'EB Garamond',Garamond,Georgia,serif;font-size:40px;"
        f'line-height:1;font-weight:600;color:{_INK};">{number}</span>'
        f'<span style="{_FONT}font-size:14px;color:{_MUTED};margin-left:8px;">average score</span>'
        f"{pill}</p>\n"
    )


def _summary_block(summary: str) -> str:
    """The summary with its numbers lightly marked, like .rc-num in the app."""
    if not summary:
        return ""
    marked = re.sub(
        r"\d+(?:\.\d+)?",
        lambda m: (
            f'<span style="background-color:#EAF0FE;font-weight:600;padding:0 3px;'
            f'border-radius:4px;">{m.group(0)}</span>'
        ),
        html.escape(summary),
    )
    return (
        f'            <p style="margin:0 0 20px;{_FONT}font-size:15px;line-height:1.6;'
        f'color:{_INK};">{marked}</p>\n'
    )


def _cols_html(rows: list[tuple[str, float, float | None]]) -> str:
    """Score Bars as 4 columns A / F / C / M with the average on top, like the app."""
    if not rows:
        return ""
    letters = {"Accuracy": "A", "Fluency and pacing": "F", "Clarity and intonation": "C"}
    letters["Meaning match"] = "M"
    cells, marks = [], []
    for label, value, _change in rows:
        height = max(2, round(value * 1.1))
        cells.append(
            f'<td valign="bottom" align="center" style="padding:0 8px;{_CELL}font-weight:600;">'
            f'{_number(value)}<div style="width:26px;height:{height}px;margin:4px auto 0;'
            f'background-color:#1D4ED8;border-radius:6px 6px 3px 3px;{_FILL}">&nbsp;</div></td>'
        )
        marks.append(
            f'<td align="center" style="padding:4px 8px 0;{_CELL}font-weight:700;">'
            f"{letters.get(label, label[:1])}</td>"
        )
    key = " · ".join(f"{letters.get(label, label[:1])} = {label}" for label, _v, _c in rows)
    return (
        f'<p style="{_LABEL}">Scores by part</p>'
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0">'
        f'<tr style="height:120px;">{"".join(cells)}</tr><tr>{"".join(marks)}</tr></table>'
        f'<p style="margin:8px 0 0;{_FONT}font-size:12px;line-height:1.5;color:{_MUTED};">'
        f"{html.escape(key)}</p>"
    )


def _lines_html(went_well: str, needs_work: str) -> str:
    """Went well and Needs work with the app's icons."""
    out = ""
    for icon, color, title, text in (
        ("\u2605", "#D97706", "Went well:", went_well),
        ("\u2757", "#B91C1C", "Needs work:", needs_work),
    ):
        if text:
            out += (
                f'            <p style="margin:0 0 10px;{_FONT}font-size:15px;line-height:1.55;'
                f'color:{_INK};"><span style="color:{color};margin-right:6px;">{icon}</span>'
                f"<b>{title}</b> {html.escape(text)}</p>\n"
            )
    return out + ('            <div style="height:10px;"></div>\n' if out else "")


def _plan_html(plan: dict | None) -> str:
    """Recommended plan: the line and one chip per suggested day, like the app."""
    items = (plan or {}).get("items") or []
    if not items:
        return ""
    first = items[0]
    count = "1 session" if len(items) == 1 else f"{len(items)} sessions"
    line = f"{count} at {first['time']}, {first['duration_min']} min each"
    days = []
    for item in items:
        day = date.fromisoformat(item["date"])
        days.append(f"{_DAYS[day.weekday()]} {day.day} {_MONTHS[day.month - 1]}")
    chips = "".join(_chip(d, "#F7F8FA", _INK) for d in days)
    return (
        f'<p style="{_LABEL}">Recommended plan</p>'
        f'<p style="margin:0 0 8px;{_FONT}font-size:14px;color:{_MUTED};">{html.escape(line)}</p>'
        f"<div>{chips}</div>"
    )


def _text_block(title: str, lines: list[str]) -> str:
    if not lines:
        return ""
    return f"\n{title}:\n" + "".join(f"- {line}\n" for line in lines)


_MONTH_NAMES = (
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
)


def _period_line(report: dict) -> str:
    """The period under the heading, for the Weekly or Monthly Report Email."""
    stats = report["stats"]
    if report.get("kind") == "monthly":
        start = date.fromisoformat(report["period_start"])
        return f"Your practice in {_MONTH_NAMES[start.month - 1]} {start.year}."
    start, end = date.fromisoformat(report["week_start"]), date.fromisoformat(report["week_end"])
    if report["basis"] == "last_week":
        return f"Your practice from {_short_date(start)} to {_short_date(end)}."
    return f"Based on your last {stats['sessions']} sessions, up to {_short_date(end)}."


def weekly_report_values(report: dict, display_name: str | None) -> dict[str, str]:
    """The plain-text values of the Weekly or Monthly Report Email (report: job.report_json()
    or period.report_json())."""
    stats, text = report["stats"], report["narrative"] or {}
    period = _period_line(report)
    overall = (stats.get("scores") or {}).get("overall")
    change = (stats.get("change") or {}).get("overall")
    score = "No score yet" if overall is None else _number(overall)
    if overall is not None and change:
        score += f" ({'+' if change > 0 else '-'}{_number(abs(change))} since the last report)"
    monthly = report.get("kind") == "monthly"
    return {
        "greeting": f"Hi {display_name}," if display_name else "Hi,",
        "heading": "Your monthly report" if monthly else "Your weekly report",
        "preheader": text.get("summary") or period,
        "period": period,
        "summary": text.get("summary") or "",
        "score": score,
        "went_well": text.get("went_well") or "",
        "needs_work": text.get("needs_work") or "",
        "footer": "You get one report email a week and one a month. "
        "Turn them off in Settings > Report email.",
    }


def send_weekly_report(to: str, report: dict, display_name: str | None) -> None:
    """Render and send one Weekly Report Email. The button opens /?weekly=<week_start>."""
    _send_report(to, report, display_name, "weekly", report["week_start"])


def send_monthly_report(to: str, report: dict, display_name: str | None) -> None:
    """Render and send one Monthly Report Email. The button opens /?monthly=<month start>."""
    _send_report(to, report, display_name, "monthly", report["period_start"])


def _send_report(to: str, report: dict, display_name: str | None, kind: str, start: str) -> None:
    try:
        if not settings.smtp_host:
            if settings.app_env == "dev":
                local, _, domain = to.partition("@")
                logger.info("%s report would be sent to %s", kind, f"{local[:1]}***@{domain}")
                return
            raise MailError("smtp not configured")
        values = weekly_report_values(report, display_name)
        keys = stats.practice_keys(report["stats"])
        rows = weekly_score_rows(report["stats"])
        plan_lines = weekly_plan_lines(report.get("plan"))
        url = ""
        if app_url():
            url = f"{app_url()}/?{kind}={quote(start)}"
        text_values = {
            **values,
            "summary_line": f"{values['summary']}\n\n" if values["summary"] else "",
            "went_well_line": f"Went well: {values['went_well']}\n" if values["went_well"] else "",
            "needs_work_line": f"Needs work: {values['needs_work']}\n"
            if values["needs_work"]
            else "",
            "bar_lines": _text_block(
                "Scores by part",
                [f"{label}: {_number(value)}{_signed(change)}" for label, value, change in rows],
            ),
            "practice_lines": _text_block("Practice next", _key_lines(keys)),
            "plan_lines": _text_block("Recommended plan", plan_lines),
            "button": f"Open report: {url}\n" if url else "",
        }
        escaped = {key: html.escape(value) for key, value in values.items()}
        scores, change = report["stats"].get("scores") or {}, report["stats"].get("change") or {}
        escaped["score_block"] = _score_block(scores.get("overall"), change.get("overall"))
        escaped["summary_block"] = _summary_block(values["summary"])
        escaped["charts_block"] = _two_cols("", _cols_html(rows))  # no Trend: mail apps drop SVG
        escaped["lines_block"] = _lines_html(values["went_well"], values["needs_work"])
        escaped["foot_block"] = _two_cols(_keys_html(keys), _plan_html(report.get("plan")))
        escaped["button"] = _button(url, "Open report") if url else ""
        msg = EmailMessage()
        msg["From"], msg["To"] = settings.smtp_from, to
        period = "week" if kind == "weekly" else "month"
        msg["Subject"] = f"{SUBJECT_PREFIX}Your last {period} report"
        msg.set_content(_template("txt", "weekly_report").substitute(text_values))
        msg.add_alternative(_template("html", "weekly_report").substitute(escaped), subtype="html")
        _deliver(msg)
    except Exception as exc:
        if isinstance(exc, MailError):
            raise
        raise MailError(f"{kind} report delivery failed") from exc
