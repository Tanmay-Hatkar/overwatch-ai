"""
usage_report_auth.py — The usage-log report token (ADR-0036).

Reading the usage log from a laptop script shouldn't need a session token
lifted off the phone. Instead the server can be given a long random
USAGE_REPORT_TOKEN plus USAGE_REPORT_EMAIL: that token reads exactly one
account's usage log (the owner's) and nothing else. It is not a session —
it can't call any other endpoint — and it can't be pointed at another
account by the caller, because the account is fixed in server config.
"""

import hmac
import logging

from app.config import settings
from app.models.user import UserResponse
from app.repositories.user_repository import UserRepository

logger = logging.getLogger(__name__)


class UsageReportAuth:
    """Resolves the report token to the one account it may read."""

    def __init__(self, users: UserRepository) -> None:
        """
        Args:
            users: User lookup, to find the configured owner.
        """
        self._users = users

    @staticmethod
    def is_report_token(token: str | None) -> bool:
        """
        Whether `token` is the configured report token (constant-time).

        Args:
            token: A bearer token, or None.

        Returns:
            False when no report token is configured or it doesn't match.
        """
        configured = settings.usage_report_token
        if not configured or not token:
            return False
        return hmac.compare_digest(token.encode(), configured.encode())

    def owner(self) -> UserResponse | None:
        """
        The account the report token reads.

        Returns:
            The user whose email is USAGE_REPORT_EMAIL, or None when unset or
            that account has never signed in.
        """
        email = settings.usage_report_email.strip()
        if not email:
            logger.warning("USAGE_REPORT_TOKEN is set but USAGE_REPORT_EMAIL is empty")
            return None
        return self._users.get_by_email(email)
