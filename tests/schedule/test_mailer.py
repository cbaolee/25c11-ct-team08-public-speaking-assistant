from datetime import UTC, date, datetime
from types import SimpleNamespace
from uuid import UUID

import pytest

from src.app.schedule import mailer


class FakeSMTP:
    instances = []

    def __init__(self, *args, **kwargs):
        self.calls = []
        self.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass

    def starttls(self, **kwargs):
        self.calls.append("tls")

    def send_message(self, message):
        self.message = message


@pytest.mark.parametrize(
    ("all_day", "length", "subject"),
    [
        (False, 10, "Voxora Speaking Assistant - You have a scheduled practice in 30 minutes"),
        (False, None, "Voxora Speaking Assistant - You have a scheduled practice in 30 minutes"),
        (True, 10, "Voxora Speaking Assistant - You have a scheduled practice today"),
        (True, None, "Voxora Speaking Assistant - You have a scheduled practice today"),
    ],
)
def test_reminder(monkeypatch, all_day, length, subject):
    monkeypatch.setattr(
        mailer,
        "settings",
        SimpleNamespace(
            smtp_host="example",
            smtp_port=587,
            smtp_user="",
            smtp_password="",
            smtp_from="a@b",
            app_url="https://example.org/",
            app_env="dev",
        ),
    )
    monkeypatch.setattr(mailer.smtplib, "SMTP", FakeSMTP)
    event_id = UUID("00000000-0000-0000-0000-000000000001")
    occurrence = dict(
        start=datetime(2026, 12, 1, 12, 30, tzinfo=UTC),
        day=date(2026, 12, 1),
        timezone="Asia/Ho_Chi_Minh",
        all_day=all_day,
        duration_min=length,
        category="sports",
        script_kind="saved",
        script_title="<script>",
        note="<script>",
        event_id=event_id,
    )
    mailer.send_reminder("user@example.org", occurrence, "<script>")
    client = FakeSMTP.instances[-1]
    assert client.calls == ["tls"]
    assert client.message["Subject"] == subject
    assert client.message["To"] == "user@example.org"
    assert client.message["From"] == "a@b"
    body = client.message.get_body(preferencelist=("html",)).get_content()
    assert body.count("&lt;script&gt;") == 3
    assert f"?checkin={event_id}@2026-12-01" in body


def test_no_host_and_transport_errors(monkeypatch, caplog):
    import logging
    import smtplib

    settings = SimpleNamespace(smtp_host="", app_env="dev")
    monkeypatch.setattr(mailer, "settings", settings)
    with caplog.at_level(logging.INFO):
        mailer.send_reminder("person@example.org", {}, "Name")
    assert "p***@example.org" in caplog.text
    assert "person@example.org" not in caplog.text
    settings.app_env = "production"
    with pytest.raises(mailer.MailError, match="smtp not configured"):
        mailer.send_reminder("person@example.org", {}, None)

    settings.smtp_host = "smtp.example.org"
    settings.smtp_port = 587
    settings.smtp_user = ""
    settings.smtp_password = ""
    settings.smtp_from = "sender@example.org"
    settings.app_url = ""
    occurrence = dict(
        start=datetime(2026, 12, 1, 12, 30, tzinfo=UTC),
        day=date(2026, 12, 1),
        timezone="UTC",
        all_day=False,
        duration_min=None,
        category="any",
        script_kind="free",
        note="",
        event_id=UUID("00000000-0000-0000-0000-000000000001"),
    )
    for error in (OSError("failure"), smtplib.SMTPException("failure")):

        def fail(*args, error=error, **kwargs):
            raise error

        monkeypatch.setattr(mailer.smtplib, "SMTP", fail)
        with pytest.raises(mailer.MailError):
            mailer.send_reminder("person@example.org", occurrence, None)


def test_ssl_transport(monkeypatch):
    monkeypatch.setattr(
        mailer,
        "settings",
        SimpleNamespace(
            smtp_host="example",
            smtp_port=465,
            smtp_user="",
            smtp_password="",
            smtp_from="a@b",
            app_url="",
            app_env="dev",
        ),
    )
    monkeypatch.setattr(mailer.smtplib, "SMTP_SSL", FakeSMTP)
    occurrence = dict(
        start=datetime(2026, 12, 1, 12, 30, tzinfo=UTC),
        day=date(2026, 12, 1),
        timezone="UTC",
        all_day=True,
        duration_min=None,
        category="any",
        script_kind="free",
        note="",
        event_id=UUID("00000000-0000-0000-0000-000000000001"),
    )
    mailer.send_reminder("user@example.org", occurrence, None)
    assert FakeSMTP.instances[-1].calls == []
