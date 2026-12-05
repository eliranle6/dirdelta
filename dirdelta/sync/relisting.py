"""A sync menu's replicas read again in the background (Relisting): its Rescan (a local one's) and Refresh from Google
Drive (a Drive one's) start reading the replica's file list, and the menu is shown again at once, the option saying
it's in progress, until it's done; then the menu finds what each lacks anew. One replica is read by one at a time
(trees/listing.py: a pair compared again in the background lists it too)."""
import concurrent.futures
import threading

from dirdelta.sync import replica_ops
from dirdelta.trees import listing
from dirdelta.ui import messages
from dirdelta.ui import picker


class Relisting(object):
    """The replicas being read again, and why the last reading of one failed"""

    def __init__(self):
        # {replica: a future of its reading (None, or the error)}
        self.going = {}
        # {replica: what went wrong the last time, said}
        self.failed = {}

    def start(self, replica, path, read):
        """Read the replica (at path) again with read(), in a thread of its own, unless it's being read already"""
        if replica in self.going:
            return
        self.failed.pop(replica, None)
        future = concurrent.futures.Future()
        self.going[replica] = future

        def run():
            try:
                with messages.quiet(), listing.of(path):
                    read()
            except BaseException as error:
                future.set_exception(error)
            else:
                future.set_result(None)
        threading.Thread(target=run, daemon=True, name='relisting').start()

    def done(self):
        """The replicas whose reading ended since it was asked last, and that were read (not failed), each once"""
        found = []
        for replica, future in list(self.going.items()):
            if not future.done():
                continue
            del self.going[replica]
            error = future.exception()
            if error is None:
                warning = replica_ops.scan_errors_warning(replica) if replica_ops.is_local(replica) else []
                if warning:
                    self.failed[replica] = "read, but not all of it: %s" % (' '.join(warning),)
                found.append(replica)
            else:
                self.failed[replica] = "couldn't: %s" % (str(error) or error.__class__.__name__,)
        return found

    def wait(self, name_of):
        """Wait for the readings going on (before what uses the replicas' trees), saying so"""
        if self.going:
            messages.print_line("Waiting for %s's file list to be read again..." % (
                " and ".join(name_of(replica) for replica in self.going),))
            concurrent.futures.wait(list(self.going.values()))

    def shown_as(self, replica, label, doing):
        """The menu's option label of reading the replica again, as it's shown now: greyed out, doing, while it's read
        (the menu can be used meanwhile); with why it failed last, if it did"""
        if replica in self.going:
            return picker.Disabled("%s: %s... (in progress)" % (label, doing))
        if replica in self.failed:
            return "%s (last time: %s)" % (label, self.failed[replica])
        return None
