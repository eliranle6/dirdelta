"""The pairs being compared again, or waiting to be (start(), state()): one at a time, in a thread of its own, each pair
once (pair.py compares one)"""
import threading

from dirdelta.ui import messages
from dirdelta.ui.picker import updates
from dirdelta.web.comparing import pair

_lock = threading.Lock()
# {frozenset of the pair's paths: {'user', 'a', 'b', 'deep', 'doing': 'waiting', 'listing PATH', 'hashing PATH',
# 'comparing' or None, 'error': the one it stopped at, 'share': how far the hashing got (0-1)}}
_state = {}
_queue = []
_worker = None


def state():
    """[{'a', 'b', 'deep', 'doing', 'share', 'error'}] of the pairs being compared (or waiting to be), or that failed last,
    whoever asked (a pair's compared once: each user's page shows its own pairs')"""
    with _lock:
        return [{'a': one['a'], 'b': one['b'], 'deep': one['deep'], 'doing': one.get('doing'), 'share': one.get('share'),
                 'error': one.get('error')} for one in _state.values()]


def start(user, pairs, deep=False):
    """Compare each of pairs ([(path_a, path_b)], the user's) again, in the background, after the ones asked before
    (deep: by their files' contents too, a local replica's all hashed first). One being compared, or waiting, already
    (either way round, by any user) isn't asked twice. Returns how many were asked now."""
    global _worker
    asked = 0
    with _lock:
        for a, b in pairs:
            key = frozenset((a, b))
            if _state.get(key, {}).get('doing'):
                continue
            _state[key] = {'user': user, 'a': a, 'b': b, 'deep': bool(deep), 'doing': 'waiting'}
            _queue.append(key)
            asked += 1
        if _queue and (_worker is None or not _worker.is_alive()):
            _worker = threading.Thread(target=_work, daemon=True, name='comparing')
            _worker.start()
    return asked


def _work():
    while True:
        with _lock:
            if not _queue:
                return
            key = _queue.pop(0)
            asked = dict(_state[key])
        try:
            with messages.quiet():
                pair.compare(asked['user'], asked['a'], asked['b'], asked['deep'],
                             lambda what, share=None: _doing(key, what, share))
            with _lock:
                _state.pop(key, None)
        except Exception as error:
            updates.log_error()
            with _lock:
                _state[key] = dict(asked, doing=None, share=None, error=str(error) or error.__class__.__name__)


def _doing(key, what, share=None):
    with _lock:
        _state[key] = dict(_state[key], doing=what, share=share)
