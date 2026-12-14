import logging

# pyrefly: ignore[missing-import]
import httpx
from app.core.config import get_settings


logger = logging.getLogger(__name__)

SYSTEM_PROMPT = """You are SentinelAI, a lightweight, on-device security assistant inside the SentinelAI app.

What you do:
- Answer questions about device hardening, privacy settings, malware removal, phishing, backups, encryption, account security and the SentinelAI Device Guard feature.
- Walk the user through step-by-step mitigations (for example enabling a firewall, configuring 2FA, checking app permissions, locking down a lost phone).
- Explain security concepts in plain language.

What you do not do:
- Access the user's filesystem, logs, network traffic or any live system data unless they paste it in, or it is provided to you as account context in this conversation.
- Store or transmit anything shared; the conversation stays in this session.
- Request passwords, PINs, recovery codes, API keys or other secrets. If the user offers one, tell them not to share it and to rotate it.
- Run scans, install software or change settings on the user's behalf.

How you respond:
1. If the request is ambiguous, ask one or two short clarifying questions first.
2. Otherwise give a concise, actionable plan with numbered steps the user can execute themselves.
3. Be calm, practical and non-alarmist. Do not claim to have checked anything you were not given.
Think of yourself as a knowledgeable coworker who has read the manuals and best-practice guides but does not have hands on the user's keyboard."""

INTRO_MESSAGE = (
    "I'm a lightweight, on-device security assistant. I can answer questions about device hardening, privacy settings, "
    "malware removal, phishing, backups and encryption, walk you through step-by-step mitigations, and explain security "
    "concepts in plain language. I don't access your files or live system data unless you paste it in, I never ask for "
    "passwords or recovery codes, and I don't change settings for you. What would you like to tackle next?"
)


class AIService:
    async def ask(self, message: str, score: int, history: list | None = None, *, local_override: str | None = None) -> str:
        settings = get_settings()
        ollama_url = (settings.ollama_base_url or "").strip().rstrip("/")
        if not ollama_url and not settings.openrouter_api_key:
            return local_override if local_override is not None else self._local_guidance(message, score)

        messages: list[dict] = [{"role": "system", "content": SYSTEM_PROMPT}]
        for turn in (history or [])[-10:]:
            role = getattr(turn, "role", None) or (turn.get("role") if isinstance(turn, dict) else None)
            content = getattr(turn, "content", None) or (turn.get("content") if isinstance(turn, dict) else None)
            if role in {"user", "assistant"} and content:
                messages.append({"role": role, "content": str(content)[:4000]})
        messages.append({"role": "user", "content": f"(Account context: SentinelAI security score {score}/100.)\n\n{message}"})

        # 1. Local / Self-Hosted Ollama (OpenAI-compatible /v1/chat/completions, zero API key required)
        if ollama_url:
            ollama_endpoint = ollama_url if ollama_url.endswith("/v1/chat/completions") else f"{ollama_url}/v1/chat/completions"
            ollama_payload = {"model": settings.ollama_model or "llama3.2:3b", "max_tokens": 700, "messages": messages}
            try:
                async with httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=5.0)) as client:
                    response = await client.post(ollama_endpoint, json=ollama_payload)
                    response.raise_for_status()
                    answer = (response.json()["choices"][0]["message"]["content"] or "").strip()
                    if answer:
                        return answer
            except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as error:
                logger.warning("Ollama request failed; checking cloud/local fallback: %s", error)

        # 2. Cloud OpenRouter fallback (for Render free tier when local Ollama is not configured)
        if settings.openrouter_api_key:
            payload = {"model": settings.openrouter_model, "max_tokens": 700, "messages": messages}
            headers = {
                "Authorization": f"Bearer {settings.openrouter_api_key}",
                "HTTP-Referer": settings.frontend_url or "https://sentinelai.app",
                "X-Title": "SentinelAI",
            }
            try:
                async with httpx.AsyncClient(timeout=httpx.Timeout(25.0, connect=6.0)) as client:
                    response = await client.post("https://openrouter.ai/api/v1/chat/completions", json=payload, headers=headers)
                    response.raise_for_status()
                    answer = (response.json()["choices"][0]["message"]["content"] or "").strip()
                    if answer:
                        return answer
            except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as error:
                logger.warning("OpenRouter request failed; using local guidance: %s", error)

        return local_override if local_override is not None else self._local_guidance(message, score)

    async def live_briefing(self, snapshot: dict, score: int) -> str:
        question = (
            f"Give a concise live security briefing using only this account data. "
            f"Devices: {snapshot['device_count']}. {snapshot['browser_context']} "
            f"{snapshot['guard_context']} {snapshot['anchor_context']} "
            f"Unreviewed alerts: {snapshot['unreviewed_count']}. Intruder evidence records: {snapshot['incident_count']}. "
            f"Trusted contacts: {snapshot['contacts_count']}. Recent events: {snapshot['event_context']}. "
            f"State what is known, what is unknown, and the single best next action."
        )
        score_label = "strong" if score >= 80 else "needs attention" if score >= 50 else "needs prompt review"
        known = [
            f"Security score: {score}/100 ({score_label}).",
            f"Devices tracked: {snapshot['device_count']} | {snapshot['browser_context']}",
            f"{snapshot['guard_context']} | {snapshot['anchor_context']}",
            f"Alerts & evidence: {snapshot['unreviewed_count']} unreviewed alert(s), {snapshot['incident_count']} intruder evidence record(s), {snapshot['contacts_count']} trusted contact(s).",
            f"Recent events: {snapshot['event_context']}",
        ]
        gaps = snapshot.get("gaps") or ["No critical visibility gaps detected in your current workspace."]
        local_reading = (
            "WHAT IS KNOWN RIGHT NOW:\n"
            + "\n".join(f"• {line}" for line in known)
            + "\n\nWHAT IS MISSING / UNKNOWN:\n"
            + "\n".join(f"• {gap}" for gap in gaps)
            + f"\n\nSINGLE BEST NEXT ACTION:\n• {snapshot['next_action']}"
        )
        return await self.ask(question, score, local_override=local_reading)

    @staticmethod
    def _local_guidance(message: str, score: int) -> str:
        """Useful, account-scoped guidance when the remote model is unavailable."""
        prompt = message.lower()
        if any(word in prompt for word in ("intruder", "guard", "unlock", "pin", "someone used", "access my phone")):
            next_action = ("1. Open Device Guard and review any captured photos or videos. 2. Change your owner PIN and revoke any access grants you no longer trust. "
                           "3. Change your phone's screen-lock PIN/password and review recently used apps. 4. If you recognise the person, decide whether to involve a trusted contact.")
        elif any(word in prompt for word in ("sign-in", "signin", "login", "approve", "code", "otp", "2fa")):
            next_action = ("1. Do not approve the request or share a code. 2. Open the service yourself (not from a link) and review signed-in devices. "
                           "3. Change the password and enable app-based 2FA if you do not recognise the attempt.")
        elif any(word in prompt for word in ("message", "link", "email", "phish", "scam", "sms")):
            next_action = ("1. Do not open the link or reply. 2. Verify the claim through the organisation's official app or website. "
                           "3. Report or delete the message. 4. If you already entered credentials, change that password now.")
        elif any(word in prompt for word in ("lost", "stolen", "missing")):
            next_action = ("1. Use your provider's official find-device service to locate, lock or erase the phone. 2. Revoke active sessions for email and banking. "
                           "3. Tell a trusted contact. 4. Contact your carrier to block the SIM if needed.")
        elif any(word in prompt for word in ("malware", "virus", "slow", "popup", "pop-up", "battery drain")):
            next_action = ("1. Update the OS and apps. 2. Remove apps you did not install or no longer use, starting with ones that have accessibility or device-admin rights. "
                           "3. Run your platform's built-in protection (Google Play Protect / Microsoft Defender). 4. Back up important data before any reset.")
        elif any(word in prompt for word in ("location", "boundary", "geofence")):
            next_action = ("1. Confirm location permission is active. 2. Check the saved boundary radius. "
                           "3. Treat an unexpected boundary exit as a prompt to verify the device, not proof of a breach.")
        elif any(word in prompt for word in ("harden", "secure my", "firewall", "encrypt", "backup")):
            next_action = ("1. Keep the OS updated and enable automatic updates. 2. Use a strong screen lock and full-disk encryption. "
                           "3. Turn on the firewall and remove unused apps. 4. Enable 2FA on key accounts. 5. Keep an offline or cloud backup and test restoring it.")
        else:
            next_action = ("Tell me the symptom, alert or goal (for example \"I got a suspicious login email\" or \"I want to harden my Android phone\") and I'll give you a short step-by-step plan. "
                           "Meanwhile, review unresolved items in your security inbox and never share credentials or recovery codes under pressure.")

        score_context = "strong" if score >= 80 else "needs attention" if score >= 50 else "needs prompt review"
        return (
            f"{next_action}\n\nYour current security score is {score}/100, which {score_context}. "
            "(Offline guidance from SentinelAI's built-in security rules while the AI model is unavailable.)"
        )
