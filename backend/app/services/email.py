import base64
import html
import logging
import re
import smtplib
import ssl
from datetime import datetime, timezone
from email.message import EmailMessage
from pathlib import Path
import httpx
from app.core.config import get_settings

logger = logging.getLogger(__name__)


def _layout(title: str, body_html: str) -> str:
    return f"""<!doctype html><html><body style="margin:0;background:#0d1117;font-family:Inter,Segoe UI,Arial,sans-serif;color:#f1f5f9">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#0d1117;padding:32px 12px"><tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#161b22;border:1px solid rgba(16,185,129,.28);border-radius:14px;overflow:hidden">
<tr><td style="padding:22px 28px;border-bottom:1px solid rgba(16,185,129,.22)"><span style="display:inline-block;background:#10b981;color:#0d1117;font-weight:700;border-radius:8px;padding:4px 9px">&#x1F6E1;</span>
<span style="font-weight:700;font-size:17px;margin-left:8px">Zol<span style="color:#10b981">Guard</span></span></td></tr>
<tr><td style="padding:28px"><h1 style="margin:0 0 14px;font-size:21px;color:#f8fafc">{html.escape(title)}</h1>{body_html}</td></tr>
<tr><td style="padding:18px 28px;border-top:1px solid rgba(148,163,184,.18);font-size:12px;color:#94a3b8">This is an automated security notification from ZolGuard. Never share verification codes with anyone.</td></tr>
</table></td></tr></table></body></html>"""


def _paragraph(text: str) -> str:
    return f'<p style="margin:0 0 14px;line-height:1.6;color:#d8cbc2">{html.escape(text)}</p>'


def code_email(title: str, intro: str, code: str, minutes: int) -> tuple[str, str]:
    body = _paragraph(intro) + (
        f'<div style="margin:18px 0;padding:16px;text-align:center;background:#0d1117;border:1px solid #10b981;border-radius:10px;'
        f'font-size:32px;letter-spacing:10px;font-weight:700;color:#22d3ee">{html.escape(code)}</div>'
    ) + _paragraph(f"This code expires in {minutes} minutes. If you did not request it, you can ignore this email; your account remains unchanged.")
    text = f"{title}\n\n{intro}\n\nYour code: {code}\n\nThis code expires in {minutes} minutes."
    return _layout(title, body), text


def alert_email(
    title: str,
    lines: list[str],
    action: str | None = None,
    *,
    map_url: str | None = None,
    coords_label: str | None = None,
) -> tuple[str, str]:
    body = "".join(_paragraph(line) for line in lines)
    if map_url:
        loc_chip = html.escape(coords_label) if coords_label else "Pinned coordinates"
        safe_url = html.escape(map_url, quote=True)
        body += (
            f'<div style="margin:16px 0;padding:14px 16px;background:#0d1117;border:1px solid rgba(34,211,238,.35);border-radius:10px">'
            f'<div style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#22d3ee;font-weight:700;margin-bottom:6px">Detection Location</div>'
            f'<div style="font-size:13px;color:#e2e8f0;margin-bottom:10px">GPS: {loc_chip}</div>'
            f'<a href="{safe_url}" target="_blank" rel="noopener noreferrer" '
            f'style="display:inline-block;padding:10px 16px;background:#10b981;color:#0d1117;font-weight:700;font-size:13px;text-decoration:none;border-radius:8px">'
            f'Open Detection Location on Google Maps</a>'
            f'</div>'
        )
    if action:
        body += f'<p style="margin:18px 0 0;padding:12px 14px;background:rgba(255,61,31,.12);border-left:3px solid #ff3d1f;color:#fff6ef">{html.escape(action)}</p>'
    map_text = f"\n\nLocation Map: {map_url}" if map_url else ""
    text = title + "\n\n" + "\n".join(lines) + map_text + (f"\n\n{action}" if action else "")
    return _layout(title, body), text


def _parse_sender(raw: str, default_name: str) -> tuple[str, str]:
    from email.utils import parseaddr
    cleaned = (raw or "").strip().strip("'\"")
    name, addr = parseaddr(cleaned)
    if not addr or "@" not in addr:
        found = re.search(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", cleaned)
        addr = found.group(0) if found else ""
    return (name or default_name).strip(), addr.strip()


def send_email_detailed(to: list[str] | str, subject: str, html_body: str, text_body: str,
                        attachments: list[tuple[str, bytes, str]] | None = None) -> tuple[bool, str]:
    """Send an email via Brevo HTTPS API, Resend HTTPS API, or SMTP. Returns (ok, detail).
    Falls back to writing a local .eml outbox file in development."""
    settings = get_settings()
    recipients = sorted({address.strip() for address in ([to] if isinstance(to, str) else to) if address and address.strip()})
    if not recipients:
        return False, "No recipient email address."

    full_subject = f"[{settings.app_name}] {subject}"
    from_raw = settings.effective_from or f"{settings.app_name} <no-reply@sentinelai.local>"
    last_error = ""

    # 1. Brevo HTTPS Email API (works reliably on Render Free Plan without SMTP port blocks)
    if settings.brevo_api_key and settings.effective_from:
        sender_name, sender_email = _parse_sender(from_raw, settings.app_name)
        # Attempt 1: full attachments (up to ~7 MB raw -> ~9.5 MB Base64); Attempt 2: small images only; Attempt 3: text + map link only
        attempt_plans: list[list[tuple[str, bytes, str]] | None] = []
        if attachments:
            total_raw = sum(len(d) for _, d, _ in attachments)
            if total_raw <= 7_000_000:
                attempt_plans.append(attachments)
            small_imgs = [(fn, d, ct) for fn, d, ct in attachments if ct.startswith("image/") and len(d) <= 3_500_000]
            if small_imgs and small_imgs != attachments:
                attempt_plans.append(small_imgs)
            attempt_plans.append(None)
        else:
            attempt_plans.append(None)

        for plan_atts in attempt_plans:
            try:
                payload: dict = {
                    "sender": {"name": sender_name, "email": sender_email},
                    "to": [{"email": r} for r in recipients],
                    "subject": full_subject,
                    "htmlContent": html_body,
                    "textContent": text_body,
                }
                if plan_atts:
                    payload["attachment"] = [
                        {"name": fn, "content": base64.b64encode(data).decode("ascii")}
                        for fn, data, _ in plan_atts
                    ]
                resp = httpx.post(
                    "https://api.brevo.com/v3/smtp/email",
                    headers={"api-key": settings.brevo_api_key, "Content-Type": "application/json"},
                    json=payload,
                    timeout=httpx.Timeout(45.0, connect=10.0),
                )
                if 200 <= resp.status_code < 300:
                    logger.info("Brevo email '%s' sent to %s (attachments=%d)", subject, recipients, len(plan_atts or []))
                    return True, "sent"
                last_error = f"Mail provider rejected delivery ({resp.status_code}): {resp.text[:160]}"
                logger.error("Brevo email failed (%s, atts=%d): %s", resp.status_code, len(plan_atts or []), resp.text[:300])
                # Do not retry if auth/quota error (401/402/403/429)
                if resp.status_code in {401, 402, 403, 429}:
                    break
            except Exception as error:
                last_error = f"Mail provider request failed: {error}"
                logger.error("Brevo delivery error for '%s' (atts=%d): %s", subject, len(plan_atts or []), error)

    # 2. Resend HTTPS Email API
    if settings.resend_api_key:
        try:
            resend_from = settings.effective_from or f"{settings.app_name} <onboarding@resend.dev>"
            payload = {
                "from": resend_from,
                "to": recipients,
                "subject": full_subject,
                "html": html_body,
                "text": text_body,
            }
            if attachments:
                payload["attachments"] = [
                    {"filename": fn, "content": base64.b64encode(data).decode("ascii")}
                    for fn, data, _ in attachments
                ]
            resp = httpx.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {settings.resend_api_key}", "Content-Type": "application/json"},
                json=payload,
                timeout=15.0,
            )
            if 200 <= resp.status_code < 300:
                logger.info("Resend email '%s' sent to %s", subject, recipients)
                return True, "sent"
            last_error = f"Mail relay error ({resp.status_code}): {resp.text[:160]}"
            logger.error("Resend email failed (%s): %s", resp.status_code, resp.text[:300])
        except Exception as error:
            last_error = f"Mail relay request failed: {error}"
            logger.error("Resend delivery error for '%s': %s", subject, error)

    # 3. Standard SMTP fallback
    message = EmailMessage()
    message["Subject"] = full_subject
    message["From"] = from_raw
    message["To"] = ", ".join(recipients)
    message.set_content(text_body)
    message.add_alternative(html_body, subtype="html")
    for filename, data, content_type in attachments or []:
        maintype, _, subtype = content_type.partition("/")
        message.add_attachment(data, maintype=maintype or "application", subtype=subtype or "octet-stream", filename=filename)

    if settings.smtp_host and settings.effective_from:
        try:
            if settings.smtp_use_ssl or settings.smtp_port == 465:
                with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, context=ssl.create_default_context(), timeout=20) as client:
                    if settings.smtp_user: client.login(settings.smtp_user, settings.smtp_password)
                    client.send_message(message)
            else:
                with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20) as client:
                    client.starttls(context=ssl.create_default_context())
                    if settings.smtp_user: client.login(settings.smtp_user, settings.smtp_password)
                    client.send_message(message)
            logger.info("SMTP email '%s' sent to %s", subject, recipients)
            return True, "sent"
        except Exception as error:
            last_error = f"SMTP delivery failed: {error}"
            logger.error("SMTP delivery failed for '%s': %s", subject, error)

    outbox = Path(settings.outbox_dir)
    outbox.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-%f")
    (outbox / f"{stamp}.eml").write_bytes(bytes(message))
    logger.warning("Email provider not configured/failed: email '%s' for %s saved to %s", subject, recipients, outbox)
    return False, last_error or "Email provider not configured."


def send_email(to: list[str] | str, subject: str, html_body: str, text_body: str,
               attachments: list[tuple[str, bytes, str]] | None = None) -> bool:
    ok, _ = send_email_detailed(to, subject, html_body, text_body, attachments)
    return ok
