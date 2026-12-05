"""Comparing one pair again (compare()): both file lists read anew, what each lacks and the files both have that differ,
noted as the pair's comparison; deep, a local replica's files all hashed first"""
import datetime
import os
import time

from dirdelta.drive import clouddirtree
from dirdelta.drive import driveapi
from dirdelta.hashes import hashing
from dirdelta.known import mounts
from dirdelta.known import replicas
from dirdelta.known import users
from dirdelta.matching import differing
from dirdelta.sync import replica_ops
from dirdelta.trees import listing
from dirdelta.trees import localdiskdirtree
from dirdelta.trees import paths

# How often the hashing a deep comparison waits for is looked at, in seconds
HASHING_POLL = 1


def compare(user, path_a, path_b, deep, doing):
    """Compare the replicas at path_a and path_b, saying what it's doing as it goes (doing(what, share=None)), and
    note what it found in the user's replicas.json. Raises (saying why) if it can't."""
    trees = []
    for path in (path_a, path_b):
        doing('listing ' + path)
        trees.append(_tree(path))
    if deep:
        for path in (path_a, path_b):
            if not paths.is_cloud_path(path):
                _hash(path, lambda share, path=path: doing('hashing ' + path, share))
    doing('comparing')
    only_a = replica_ops.find_missing(trees[0], trees[1]).relpaths
    only_b = replica_ops.find_missing(trees[1], trees[0]).relpaths
    changes = differing.find(trees[0], trees[1])
    totals = [sum(1 for entry in tree.iter_files() if not paths.is_meta(entry.relpath)) for tree in trees]
    with users.acting_as(user):
        known = replicas.load()
        known.note_compared(path_a, path_b, len(only_a), len(only_b), when=datetime.datetime.now(), totals=totals,
                            differ=len(changes), uncompared=len(changes.uncompared), deep=deep)
        replicas.save(known)


def _tree(path):
    """The replica's tree, its file list read anew (no one else listing it meanwhile); raises (saying why) if it can't be"""
    if paths.is_cloud_path(path):
        if not driveapi.can_log_in_quietly():
            raise RuntimeError("not connected to Google Drive")
        with listing.of(path):
            clouddirtree.refresh_cache(paths.path_in_cloud(path))
        return clouddirtree.factory(path)
    if mounts.unmounted(path) is not None or not os.path.isdir(path):
        raise RuntimeError("its disk isn't mounted")
    with listing.of(path):
        return localdiskdirtree.factory(path, silent=True)


def _hash(path, on_progress):
    """Hash the local replica's files not hashed yet (its media files too), as its dashboard's Hash its files does, and
    wait till they all are, saying how far it got (on_progress(share)); raises if its hashing is paused meanwhile"""
    from dirdelta.screens.hashes_screen import dashboard_actions
    job = hashing.job_for(path)
    if job is None or not job.is_started() or not job.with_media:
        dashboard_actions.start_hashing(path, True)
        job = hashing.job_for(path)
    while True:
        progress = job.progress()
        if progress.state == hashing.DONE:
            return
        if not job.is_started():
            raise RuntimeError("its hashing was paused")
        on_progress(progress.nr_done / progress.nr_files if progress.nr_files else None)
        time.sleep(HASHING_POLL)
