"""Whether Drive is connected, as the web pages say it (is_connected()): asked without ever logging in in the
browser, which would hold the page's request until someone logged in; and connecting it when the user asks
(connect()), the login in a thread of its own"""
import os
import threading
import time

from dirdelta.drive import driveapi
from dirdelta.ui.picker import updates

# How long a 'no' is taken as it is, in seconds (each check of an expired login is a request to Google), unless
# the saved login changes
RECHECK_AFTER = 60

_lock = threading.Lock()
# (When the last 'no' was, and the saved login's time then)
_failed = None
_connecting = False


def _token_time():
    try:
        return os.path.getmtime(driveapi.TOKEN_PATH)
    except OSError:
        return None


def is_connected():
    """Whether Drive can be used now without logging in in the browser: driveapi.can_log_in_quietly(), its
    'no' kept for RECHECK_AFTER seconds"""
    global _failed
    with _lock:
        if _failed is not None and _failed[1] == _token_time() and time.monotonic() - _failed[0] < RECHECK_AFTER:
            return False
    found = driveapi.can_log_in_quietly()
    with _lock:
        _failed = None if found else (time.monotonic(), _token_time())
    return found


def is_connecting():
    """Whether a login connect() started is waiting for the user, in the browser"""
    return _connecting


def connect():
    """Log in to Drive in the browser of the computer the daemon runs on, in a thread of its own (not if one
    is waiting already). Returns whether it started one."""
    global _connecting
    with _lock:
        if _connecting:
            return False
        _connecting = True

    def log_in():
        global _connecting, _failed
        try:
            driveapi.service()
        except Exception:
            updates.log_error()
        finally:
            with _lock:
                _connecting, _failed = False, None
    threading.Thread(target=log_in, daemon=True, name='drive-login').start()
    return True
