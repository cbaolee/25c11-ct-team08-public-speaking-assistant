"""Send the app's own emails over TLS: Schedule reminders and the Weekly Report Email."""

import html
import logging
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
        if all_day:
            subject = "Practice today (all day)" + (f": {length} min" if length else "")
        else:
            subject = "Practice in 30 minutes" + (f": {length} min" if length else "")
            subject += f" at {clock}"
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
            "preheader": subject,
        }
        url = ""
        if settings.app_url:
            value = quote(f"{occurrence['event_id']}@{day.isoformat()}", safe="@-")
            url = f"{settings.app_url.rstrip('/')}/?checkin={value}"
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
_LABEL = f"margin:0 0 8px;{_FONT}font-size:13px;line-height:1.5;font-weight:600;color:#5B6475;"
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


def _bars_html(rows: list[tuple[str, float, float | None]]) -> str:
    """Score Bars as plain tables: mail apps drop SVG and scripts but keep table widths."""
    if not rows:
        return ""
    out = [
        f'            <p style="{_LABEL}">Scores by part</p>\n',
        '            <table role="presentation" width="100%" cellpadding="0" cellspacing="0"'
        ' border="0" style="margin:0 0 24px;">\n',
    ]
    for label, value, change in rows:
        width = max(1, min(100, round(value)))
        rest = ""
        if width < 100:
            track = f"background-color:#E3E7EE;{_FILL}"
            rest = f'<td width="{100 - width}%" style="{track}">&nbsp;</td>'
        out.append(
            "              <tr>\n"
            f'                <td width="150" style="padding:5px 10px 5px 0;{_CELL}">'
            f"{html.escape(label)}</td>\n"
            '                <td style="padding:5px 0;"><table role="presentation" width="100%"'
            ' cellpadding="0" cellspacing="0" border="0"><tr>'
            f'<td width="{width}%" height="10" style="background-color:#1D4ED8;{_FILL}">&nbsp;</td>'
            f"{rest}</tr></table></td>\n"
            f'                <td width="80" align="right" style="padding:5px 0 5px 10px;{_CELL}'
            f'font-weight:600;white-space:nowrap;">{_number(value)}{html.escape(_signed(change))}'
            "</td>\n"
            "              </tr>\n"
        )
    out.append("            </table>\n")
    return "".join(out)


def _list_block(title: str, lines: list[str]) -> str:
    if not lines:
        return ""
    items = "".join(f'<li style="margin:0 0 6px;">{html.escape(line)}</li>' for line in lines)
    return (
        f'            <p style="{_LABEL}">{html.escape(title)}</p>\n'
        f'            <ul style="margin:0 0 24px;padding-left:20px;{_FONT}font-size:15px;'
        f'line-height:1.55;color:#1B2433;">{items}</ul>\n'
    )


def _text_block(title: str, lines: list[str]) -> str:
    if not lines:
        return ""
    return f"\n{title}:\n" + "".join(f"- {line}\n" for line in lines)


def weekly_report_values(report: dict, display_name: str | None) -> dict[str, str]:
    """The plain-text values of the Weekly Report Email (report: job.report_json())."""
    stats, text = report["stats"], report["narrative"] or {}
    start, end = date.fromisoformat(report["week_start"]), date.fromisoformat(report["week_end"])
    if report["basis"] == "last_week":
        period = f"Your practice from {_short_date(start)} to {_short_date(end)}."
    else:
        period = f"Based on your last {stats['sessions']} sessions, up to {_short_date(end)}."
    overall = (stats.get("scores") or {}).get("overall")
    change = (stats.get("change") or {}).get("overall")
    score = "No score yet" if overall is None else _number(overall)
    if overall is not None and change:
        score += f" ({'+' if change > 0 else '-'}{_number(abs(change))} since the last report)"
    return {
        "greeting": f"Hi {display_name}," if display_name else "Hi,",
        "heading": "Your weekly report",
        "preheader": text.get("summary") or period,
        "period": " ".join(x for x in (text.get("summary"), period) if x),
        "score": score,
        "went_well": text.get("went_well") or "",
        "needs_work": text.get("needs_work") or "",
    }


def send_weekly_report(to: str, report: dict, display_name: str | None) -> None:
    """Render and send one Weekly Report Email. The button opens /?weekly=<week_start>."""
    try:
        if not settings.smtp_host:
            if settings.app_env == "dev":
                local, _, domain = to.partition("@")
                logger.info("Weekly report would be sent to %s", f"{local[:1]}***@{domain}")
                return
            raise MailError("smtp not configured")
        values = weekly_report_values(report, display_name)
        practice = [item["text"] for item in (report["narrative"] or {}).get("practice_next", [])]
        rows = weekly_score_rows(report["stats"])
        plan_lines = weekly_plan_lines(report.get("plan"))
        url = ""
        if settings.app_url:
            url = f"{settings.app_url.rstrip('/')}/?weekly={quote(report['week_start'])}"
        text_values = {
            **values,
            "needs_work_line": f"Needs work: {values['needs_work']}\n"
            if values["needs_work"]
            else "",
            "bar_lines": _text_block(
                "Scores by part",
                [f"{label}: {_number(value)}{_signed(change)}" for label, value, change in rows],
            ),
            "practice_lines": _text_block("Practice next", practice),
            "plan_lines": _text_block("Plan for this week", plan_lines),
            "button": f"Open report: {url}\n" if url else "",
        }
        escaped = {key: html.escape(value) for key, value in values.items()}
        escaped["needs_work_row"] = (
            "              <tr>\n"
            f'                <td width="110" valign="top" style="padding:6px 0;{_FONT}'
            'font-size:13px;line-height:1.5;font-weight:600;color:#5B6475;">Needs work</td>\n'
            f'                <td valign="top" style="padding:6px 0;{_FONT}'
            f'font-size:15px;line-height:1.5;color:#1B2433;">{escaped["needs_work"]}</td>\n'
            "              </tr>\n"
            if values["needs_work"]
            else ""
        )
        escaped["bars_block"] = _bars_html(rows)
        escaped["practice_block"] = _list_block("Practice next", practice)
        escaped["plan_block"] = _list_block("Plan for this week", plan_lines)
        escaped["button"] = _button(url, "Open report") if url else ""
        msg = EmailMessage()
        msg["From"], msg["To"] = settings.smtp_from, to
        msg["Subject"] = "Your weekly practice report"
        msg.set_content(_template("txt", "weekly_report").substitute(text_values))
        msg.add_alternative(_template("html", "weekly_report").substitute(escaped), subtype="html")
        _deliver(msg)
    except Exception as exc:
        if isinstance(exc, MailError):
            raise
        raise MailError("weekly report delivery failed") from exc
