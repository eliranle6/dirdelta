"""One listing of a replica's files at a time (of()): a pair compared again in the background (web/comparing/) and a
sync's menu reading a replica again (sync_menu.py) both read its whole list, a local one's from its disk, a Drive one's
from Drive; the second waits for the first, rather than reading it twice at once"""
import contextlib
import threading

_lock = threading.Lock()
# {path: its lock}, and {path: how many are listing it or waiting to}
_locks = {}
_users = {}


@contextlib.contextmanager
def of(path):
    """Listing the replica at path, waiting while another lists it"""
    with _lock:
        lock = _locks.setdefault(path, threading.Lock())
        _users[path] = _users.get(path, 0) + 1
    try:
        with lock:
            yield
    finally:
        with _lock:
            _users[path] -= 1
            if not _users[path]:
                del _users[path], _locks[path]


def is_busy(path):
    """Whether the replica at path is being listed (or waited for)"""
    with _lock:
        return path in _users
