"""Send schedule reminder emails over TLS."""

import html
import logging
import smtplib
import ssl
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
    """A reminder email could not be sent."""


@lru_cache(maxsize=2)
def _template(extension: str) -> Template:
    path = _TEMPLATE_DIR / f"practice_reminder.{extension}"
    return Template(path.read_text(encoding="utf-8-sig"))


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
        escaped["button"] = (
            '            <table role="presentation" cellpadding="0" cellspacing="0" border="0" '
            'style="margin:0 0 20px;"><tr><td style="background-color:#1D4ED8;border-radius:10px;">'
            f'<a href="{html.escape(url, quote=True)}" '
            'style="display:inline-block;padding:12px 22px;'
            f"{_FONT}font-size:15px;line-height:1.2;font-weight:600;color:#FFFFFF;"
            'text-decoration:none;">Open practice</a></td></tr></table>'
            if url
            else ""
        )
        msg = EmailMessage()
        msg["From"], msg["To"], msg["Subject"] = settings.smtp_from, to, subject
        msg.set_content(_template("txt").substitute(text_values))
        msg.add_alternative(_template("html").substitute(escaped), subtype="html")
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
    except Exception as exc:
        if isinstance(exc, MailError):
            raise
        raise MailError("reminder delivery failed") from exc
