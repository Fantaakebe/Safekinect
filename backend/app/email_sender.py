"""Sends verification-code emails. Prints to the terminal when SMTP isn't configured."""

import asyncio
import smtplib
from email.message import EmailMessage
from typing import Annotated, Protocol

from fastapi import Depends

from app.config import Settings, get_settings


class EmailSendFailed(Exception):
    pass


class EmailSender(Protocol):
    async def send(self, to: str, subject: str, body: str) -> None: ...


class ConsoleEmailSender:
    """Development only: shows the email in the backend terminal instead of sending it."""

    async def send(self, to: str, subject: str, body: str) -> None:
        print(f"\n[DEV EMAIL — not actually sent]\nTo: {to}\nSubject: {subject}\n\n{body}\n", flush=True)


class SmtpEmailSender:
    def __init__(self, settings: Settings):
        self._s = settings

    def _send_blocking(self, message: EmailMessage) -> None:
        with smtplib.SMTP(self._s.smtp_host, self._s.smtp_port, timeout=15) as smtp:
            smtp.starttls()
            if self._s.smtp_username:
                smtp.login(self._s.smtp_username, self._s.smtp_password or "")
            smtp.send_message(message)

    async def send(self, to: str, subject: str, body: str) -> None:
        message = EmailMessage()
        message["From"] = self._s.email_from
        message["To"] = to
        message["Subject"] = subject
        message.set_content(body)
        try:
            await asyncio.to_thread(self._send_blocking, message)
        except (smtplib.SMTPException, OSError) as e:
            raise EmailSendFailed(str(e)) from e


def get_email_sender(settings: Annotated[Settings, Depends(get_settings)]) -> EmailSender:
    return SmtpEmailSender(settings) if settings.smtp_host else ConsoleEmailSender()
