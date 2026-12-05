"""Comparing pairs of replicas again, in the background (the Replicas page's Compare again, start()), quick or deep, as
the user chooses: each side's file list read anew (a local one's from its disk, a Drive one's from Drive), then what
each has that the other lacks, by path, as a sync's menu finds it, and the files both have that differ (differing.py:
by size, or by hashes known; deep, a local replica's files are all hashed first, so the ones of the same size are told
apart by their contents too), noted as the pair's comparison (Replicas.note_compared()), so its status is as they are
now, without a sync being opened. One pair at a time, and a pair once: asked again while it's compared, or waiting to
be (by any user, either way round), it isn't asked twice. Nothing is copied or changed in the replicas.

Its parts are in the modules here; the names the rest of dirdelta uses are here too."""
from dirdelta.web.comparing.running import start, state  # noqa: F401
