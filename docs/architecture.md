# Architecture

## Data flow, end to end

```
dirdelta command (or python -m dirdelta)
  → main.py: parse_args() → dirsync_main.run(args)  OR  dirpick_main.run(args)
     (no paths: choose_replicas.run(replicas.load()) first, then dirsync_main.run)
     (no curses: each picker is a treepicker run, which has the terminal while
      it's open; messages in between are plain lines, via messages.print_line)
       dirpick_main: local dir → picker.pick_under_dir(dir)   (treepicker scans it)
                     cloud    → replicafactory.create_dirtree_from_arg() → picker.pick_from_tree()
       dirsync_main: replicafactory.create_dirtree_from_arg(path)   for each replica path
            → clouddirtreefactory.factory_interactive()   if path starts with "cloud"
            → localdiskdirtree.factory()                   otherwise
       → picker.pick_option([...])                         (the top-level menu, in _sync)
       → interactive_dir_sync.InteractiveDirSync(src, dst).browse()   (a loop, until q)
              → dirdiff.files_not_in() for two local dirs, else
                DirTree.get_unknown_entries_in_given_dirtree()   (the diff: relpaths)
              → picker.pick_files(src, missing_relpaths)         (selection UI, with
                elsewhere.find_previews() beside it, on a thread)
              → picker.pick_option([Nothing, Copy, Remove, Rename x2])   (the action menu)
              → copy_in() / .remove_files() / .move_files()
```

## `dirdelta/` — the application

### Its layout

The modules are grouped in packages by what they're about; no file is much longer than ~200
lines. A module that grew big became a package of its own (e.g. `inbox/`, `ui/picker/`,
`drive/clouddirtree/`): its `__init__.py` re-exports the names the rest of dirdelta uses, so
callers still write `picker.pick_option()` or `clouddirtree.factory()`. A big class (InboxSort,
InteractiveDirSync, DirTree, LocalReplica, CloudDirTree, Index, Job, Opener) is one object whose
methods are in mixins, each in a module of its own (named by what it does): they're one object's
operations on its state, often overriding its base's hooks. State with an owner of its own is a
collaborator instead: InboxSort's Claude knowledge (`inbox/ai/knowledge.py`, `self._claude`: what
Claude said and is asked, under its lock), which the rest of the sort asks through its methods
(`description()`, `recommendation()`, `is_describing()`...), and only the Claude worker changes; a long function is
steps of their own (InboxSort's menu: _menu_facts() and its options by kind; the sync's picker:
_browse() and its steps; the sync menu: sync_menu.SyncMenu; treepicker's run: picker.command._Command). The sections below
still name the modules by their own names (`inbox.py` is now `inbox/`, and so on).

A name used by another module is public (no leading underscore), even inside a package.

Tests patch a name where it's looked up: in the module that uses it (e.g.
`dirdelta.claude.ai.query.run_query`, `dirdelta.drive.drivecache.names.LINES_FILE`,
`dirdelta.trees.localdiskdirtree.fs.trash`), not in the package that re-exports it. A module
global that tests change (those three, `ai.config.CACHE_FILE`, `hashcache.database.CACHE_FILE`,
`mounts.names.MOUNTS_FILE`, `opening.names.MAX_OPENED`) is
read through its module (`names.LINES_FILE`) by the others, so one patch reaches all of them.

The map (each module's docstring's first line; generated from the code):

- `dirpick_main.py`: Picker mode: pick a file or dir under a path, then print it, or run a program (-x) on it
- `main.py`: dirdelta's entry point: the arguments, then the start menu (no path), picker mode (one path), sync mode (two) ...
- `claude/`: What Claude says of files, and the AI's plans of what to do with them
  - `ai/`: What Claude (MODEL) says of files: a short description of each (which reads them), and where in a sorted tree ...
    - `cache.py`: What Claude said, kept by the files' hashes, or their paths and sizes
    - `config.py`: The models, the cache's file, the limits and the system prompts; and what's asked about
    - `dirs.py`: Asking Claude about a dir as a whole
    - `files.py`: Asking Claude about files in batches: their descriptions, and where they go
    - `prompts.py`: The prompts about files, and reading Claude's answers to them
    - `query.py`: Running a query with the Claude Agent SDK: Read only, answering by a schema
  - `aiplan/`: Asking AI about files: the user says what they want in their own words, and the AI answers it (if it's a quest...
    - `answer.py`: The AI's answer, checked into a Plan: only what can be done
    - `asking.py`: Asking the AI about a Task (make())
    - `kinds.py`: What the AI is told and answers: its limits, its system prompt, and Action, File, Task, Step, Plan
    - `prompt.py`: The prompt of a Task (with the files of its focus, which the AI may read), and the schema of its answer
- `drive/`: Google Drive: its API, the cache of its file list, and a Drive folder as a replica
  - `clouddirtreefactory.py`: A Drive replica's tree, after asking whether to refresh its file list from Drive first
  - `freshening.py`: Reading the user's Drive replicas' and inboxes' lists again when dirdelta is opened (the start menu, the web version's Home, Replicas and Inboxes), once one is over a day old: in a thread, quietly (messages.quiet()), only if Drive's login needs no browser (driveapi.can_log_in_quietly()), errors to errors.log; refresh.py reads one folder at a time, so a sync's read waits for it
  - `connection.py`: Whether Drive is connected, as the web pages say it (is_connected(): driveapi.can_log_in_quietly(), a 'no' kept a minute unless token.json changes), never logging in in the browser, which held Home's request ("Loading...") until someone did; connect(), from a Drive replica's card's Connect to Google Drive, logs in in a thread of its own, in the browser of the computer the daemon runs on
  - `driveapi.py`: dirdelta's connection to the Google Drive API (service()), logged in with the OAuth secrets in SECRETS_DIR: cr...
  - `clouddirtree/`: A Google Drive folder as a replica (CloudDirTree): its files read from the Drive cache (drivecache.py), copied...
    - `constants.py`: How a Drive tree's changes are made: how many at once, in what requests, retried how often
    - `fetching.py`: Copying a Drive tree's files out of it: downloading them
    - `folders.py`: Making the folders that files go into, a level of them in a batch
    - `info.py`: What's known of a Drive file, from its metadata
    - `moves.py`: Moving and copying files within Drive: one request each, keeping the file's id
    - `refresh.py`: Reading a Drive folder anew into the cache
    - `removals.py`: Removing files from a Drive tree, to Drive's trash
    - `tree.py`: A tree of a Drive folder (CloudDirTree), read from the Drive cache; its changes are mixins, each in a module o...
    - `uploads.py`: Copying files into a Drive tree: uploading them, a few at once
    - `whole_folders.py`: The folders all of whose files are removed, trashed as one
  - `drivecache/`: The cache of Google Drive's file list, an SQLite file (see database_path(), next to LINES_FILE): a row per fil...
    - `changes.py`: What dirdelta changes in Drive, put in the cache
    - `database.py`: The cache's SQLite database: one connection, from any thread; and importing the old file
    - `metadata.py`: What a file's metadata (as Drive gives it) says of it
    - `names.py`: Where the cache is, and the names and fields of what it keeps
    - `reading.py`: Reading the cache into the paths of what's under a folder
    - `stale.py`: The folders whose part of the cache may be out of date: a change to them was cut off
    - `times.py`: When each folder's list was last read from Drive, and uploaded to it; and whose Drive it is
  - `drivemeta/`: A Drive replica's file list, kept in it too: FILE_NAME in its paths.META_DIR (cloud/X/meta/ files.jsonl), so a...
    - `checking.py`: Using a newer copy from Drive, at a sync's start (check())
    - `lookup.py`: Finding a folder's copy in Drive
    - `names.py`: The copy's name and header, and how often it's uploaded
    - `uploader.py`: Uploading it again as it changes, while a sync goes on (Uploader, kept())
    - `uploading.py`: Uploading the cache's list of a folder to its copy (upload())
- `hashes/`: Hashing local replicas' files in the background, and the cache of their hashes
  - `hashcache/`: Local files' contents' hashes, kept in SQLite databases, so a file is read to hash it once: by its path, with ...
    - `access.py`: Getting a file's hashes, putting them, and the ones known under a dir
    - `database.py`: The databases kept (CACHE_FILE's, and each replica's own), opened once, from any thread, and committed at most...
    - `moving.py`: A moved file's or dir's hashes, moved with it
    - `replica_dbs.py`: A local replica's own database (META_DIR/META_NAME in it), and which database has a file
  - `hashing/`: Hashing local replicas' files in the background, all of them, so a file can be looked up by its contents (else...
    - `job.py`: A local replica's hashing job (Job): its files hashed in the background, by the pool's threads
    - `job_files.py`: What a job knows of its files, and who it tells as they're hashed
    - `job_media.py`: A job's media files (images, audio, video, see media.py): hashed after its others, or left out
    - `job_scanning.py`: A job's scan: listing its replica's files, and telling which are hashed already
    - `pool.py`: The threads that hash the jobs' files, and how many there are
    - `reading.py`: Reading a file to hash it: at the lowest priority, without filling the page cache
    - `registry.py`: The jobs, one by replica
    - `states.py`: The hash a job makes, how it reads, and the states it goes through (Progress)
- `inbox/`: Sorting an inbox: a dir of files not yet sorted (e.g. cloud/unsorted), whose files the user moves into a sorte...
  - `constants.py`: The inbox sort's keys, timings, labels and colors
  - `copies.py`: The inbox's files that are copies of the sorted tree's, or junk
  - `formatting.py`: Small helpers for the sort's texts: counts, the action menu's options and the preview column's lines
  - `keys.py`: What the inbox picker's own keys do: its menus, exploring, renaming and opening
  - `listing.py`: The inbox's files and dirs, as last listed, and what's kept of them
  - `previews.py`: What the inbox's picker shows of each file: its tags, and its preview
  - `screen.py`: The inbox's picker: the loop that shows it and does what's chosen
  - `side.py`: The sorted tree beside the inbox's picker (see sidetree.py), and its hashing
  - `sort.py`: The sort of an inbox into a sorted tree (see dirdelta.inbox): InboxSort, one object whose parts are mixins, ea...
  - `actions/`: What the inbox sort's action menu does: where files go, and moving, copying and removing them
    - `approval.py`: The approval of a move or copy: the tree it makes, shown before it's done
    - `destinations.py`: Where the action menu's options put the files, and the lines saying so
    - `dirs.py`: Choosing a dir of the sorted tree (or the inbox) for files to go to
    - `menu.py`: The action menu of the picked files
    - `menu_moves.py`: The action menu's options that move or copy the picked files
    - `menu_options.py`: The action menu's options but the moves: asking Claude or the AI, removing, opening
    - `transfer.py`: Moving, copying and removing the inbox's files
    - `typed_names.py`: Names the user types for the files and dirs moved into the sorted tree
  - `ai/`: The inbox sort's Claude: describing and placing files and dirs, and the AI's plans
    - `ask_ai.py`: Asking the AI what to do with the inbox's files (see aiplan.py)
    - `claude.py`: Asking Claude about the inbox's files in the background: describing them, and where they go
    - `claude_dirs.py`: Asking Claude about an inbox's dir as a whole
    - `claude_files.py`: Waiting for Claude, and the files it's given (downloaded from Drive, if they must be)
    - `knowledge.py`: What Claude said of an inbox's files and dirs, and what it's being asked now (ClaudeKnowledge): the sort's one...
  - `followers/`: The sorted tree's other replicas (e.g. cloud/eliran's /mnt/win/.../eliran): the ones the user picks as a so...
    - `choice.py`: Choosing, as a sort starts, which of the sorted tree's other replicas get its new files too: none
    - `copying.py`: Copying what a sort put into the sorted tree into the other replicas of it the user picked (see
- `known/`: What's known of the replicas: recent pairs and favorites, their logs, names, labels and mounts
  - `log_entries.py`: What a sync or a sort changed in each replica, and the entries offered for their logs once it's done
  - `replica_lists.py`: A user's replicas (copies of one tree, any two a pair) and inboxes (sorted into it): the ones added, or used by a sync or a sort
  - `replica_history.py`: What's known of the replicas (Replicas): the pairs synced, the favorites, the sorts, each sorted tree's recent...
  - `replicainfo.py`: What's known of a replica, as the screens say it: when it was last synced and changed, its log's last entry, t...
  - `replicalog.py`: Each replica's log of changes, LOG_NAME at its root, which the user keeps, newest last:
  - `replicanames.py`: What to call a replica on the screens, telling which disk or Drive account it's on, as the user labeled it if ...
  - `replicas.py`: The pairs of replicas the user synced (history, the latest first) and the ones they made favorites, and the in...
  - `users.py`: Who dirdelta is used by (its users: each one's replicas, pairs, sorts, settings and imports their own, the rest shared), and who acts now
  - `settings.py`: Each user's choices that last from one run to the next (SETTINGS_FILE): whether the file pickers show the selec...
  - `mounts/`: The volumes that local replicas are on, kept in MOUNTS_FILE (JSON) so that one that isn't mounted now (a disk'...
    - `current.py`: What's mounted now, and remembering it
    - `file.py`: The mounts kept, in MOUNTS_FILE
    - `mounting.py`: Mounting a volume again where it was, once the user says so
    - `names.py`: Where the mounts are kept, what's looked for, the mount question's options, and a Mount
    - `read_only.py`: Why a volume is read-only, and what to do about it
    - `running.py`: Running the commands that say what's mounted, and mount
- `matching/`: Matching files across replicas: where a missing file may be, files that differ, junk, sync state
  - `differing/`: The files that two replicas both have at the same path, but not alike: of other sizes, or of the same size wit...
    - `finding.py`: Finding the files two replicas both have at the same path that differ, and which is newer
    - `showing.py`: What's shown of the files that differ: their tags, and their previews
  - `junk.py`: Junk an inbox's files may be, by their names and sizes alone (no Claude, nothing read): system files, temporar...
  - `syncstate.py`: Whether a pair of replicas is in sync, as far as dirdelta knows: what a sync of them last found (replicas.Repl...
  - `elsewhere/`: Where the other replica has a file that a replica lacks, moved or renamed, shown beside the file picker (picke...
    - `candidates.py`: The other replica's files that may be a file: of its name, of its size, of its contents
    - `constants.py`: How many candidates are shown and tried, how often, and what says one is surely it
    - `contents.py`: Comparing the files' contents with their candidates'
    - `index.py`: A replica's files by name, size and hash (Index), built once and kept up to date
    - `index_files.py`: An Index's files: looked up, and kept up to date as they're added, removed and moved
    - `index_hashes.py`: What an Index knows of its files' hashes, without reading them, and what it reads
    - `preview_lines.py`: The lines of a missing file's preview
    - `previews.py`: The previews of the missing files, sent to the picker as they're found
    - `sure.py`: The candidates that are surely the file
- `phoneimport/`: Importing photos from a phone (or any dir) into a local replica, in the web version (web/importing/): listed into its source's pool (pool.py, shared by the source's imports), compared by name and size, copied and hashed on asking (copying.py: resumable, since a phone's link may drop), each tagged with where the replica and its synced ones have it already (known.py), grouped by day with where the replica's photos of that day are (suggest.py), then moved into the dirs chosen (applying.py); an import keeps its choices (store.py)
  - `applying.py`: Moving an import's copied files into the dirs chosen for them in its replica (apply()), on a thread of its own: never over a file there, each moved file's SHA-1 kept in the hash cache; a dry run only says what it would do
  - `copying.py`: Reading a source into its pool (read()), a thread for each source: listing it, and copying the files asked for, each by a .part file, its SHA-1 worked out as it's read; if the source goes (the phone unplugged), it waits, and goes on where it was
  - `pool.py`: What's been read from a source (Pool), shared by its imports: each file's size, time and SHA-1, its copy and thumbnail
  - `known.py`: Whether replicas have a file already (Known): by its SHA-1 (a local replica's from the hash cache, a Drive one's from the Drive cache), or else by its name and size, wherever it is in them (unless both hashes are known and differ)
  - `overview.py`: An import's overview (of()), its page's first screen: how many files, how many hashed, and for each replica how many it has by contents, by name and size only (and why: the phone's file or the replica's not hashed), or not; in none, in all; chosen, moved, skipped
  - `sources.py`: Where an import's files come from: the phones plugged in (their DCIM, by gvfs's MTP mounts; a phone called by its model), or any local dir; and a source's media files, wherever they are in it
  - `store.py`: The imports kept (Import), one for each source and replica: each a folder of its own under IMPORTS_DIR, with its manifest (what was chosen and done), saved at each change; ending one
  - `suggest.py`: Where an imported photo may go, by its date only (Suggester): where the replica's photos of that day are, else of the nearest day before it
  - `thumbs.py`: An imported file's thumbnail for the import's page (jpeg()), made by the pickers' pictures' code (ui/images.py)
- `screens/`: Screens of their own: choosing replicas, the replicas dashboard, the AI's plan, zips and labels
  - `aiplan_screen.py`: The screens of asking AI about files (see aiplan.py): what's wanted, typed; waiting for it; then its answer, o...
  - `archive_screen.py`: Exploring an archive (see archives.py) in a picker, as a tree of what's in it, each file's size and date besid...
  - `choose_replicas.py`: The menu that chooses what to sync, when dirdelta is run without paths: a replica for each of its two slots (a...
  - `label_screen.py`: Naming replicas (see replicanames.py, which keeps a name as a label), e.g. 'desktop' or 'blue external disk'.
  - `pair_labels.py`: How the start menu labels pairs, sorts and replicas: their names, when each was updated, and their marks
  - `replica_choices.py`: Choosing one replica for a slot: a local dir, a Drive one, or one already known
  - `start_names.py`: The start menu's options, sections and what it returns
  - `hashes_screen/`: The screens of hashing local replicas' files (hashing.py): whether to hash a replica's files when it's opened ...
    - `dashboard_actions.py`: What the dashboard's options do, and the dashboard shown as it changes
    - `dashboard_lines.py`: The dashboard's lines of each replica's hashing and Drive's hashes
    - `dashboard_rows.py`: The dashboard's rows of each pair and each replica
    - `dashboard_screen.py`: The replicas dashboard: each replica's files, last update and hashing
    - `files.py`: A job's files, each with its tag and hash
    - `marks.py`: What the file pickers show of hashing: their key, each file's tag, and the status line
    - `names.py`: The hashing screens' key, and the dashboard's options (what each is, by replica) and headings
    - `choosing.py`: Hashing a sync's local replicas, chosen from its menu: all their files, all but the media files, or pausing it
    - `offering.py`: Whether to hash a replica's files when it's opened
    - `status.py`: What's shown of the hashing jobs (hashing.py): each file's tag, and how far each job got
    - `waiting.py`: Waiting for the hashing, and whether it's all right to quit meanwhile
- `sharing/`: Handing the user a page dirdelta serves (e.g. sorting a phone's photos in the browser), to open on their phone: its address as a QR code on the screen (qr.py) and in an email to them, through Gmail (gmail.py); link.share() does both
  - `gmail.py`: Sending mail from the user's Gmail (send()), through the Gmail API with dirdelta's Google client (driveapi's CREDENTIALS_PATH). Its login is apart from Drive's: TOKEN_PATH, allowed only to send (gmail.send: it can't read the user's mail), approved in the browser the first time.
  - `link.py`: Handing the user a page's address, to open on their phone: on a screen as a QR code to scan, and in an email to them (share())
  - `qr.py`: A QR code drawn in the terminal (lines()), to scan from the screen with a phone's camera: in half blocks, two of its rows a line, so it's about square
- `sync/`: Sync mode: the menu of a pair of replicas, its two ways, and what it does to the replicas
  - `view.py`, `viewing.py`, `bothsides.py`: The sync's one screen of its differences, which files and how they're chosen apart (see "The sync's views")
  - `combined/`: The combined tree of a sync (CombinedSync): everything that differs in one tree, each file in a state, one plan
    - `ai_showing.py`: What's shown of the AI's suggestions, as the sort shows Claude's: a tag after a file's name, the status, the recommendation in the right column (a file's, a dir's)
    - `ask_ai.py`: Asking AI: a, what the user types, whose plan's steps set the arrows; Ctrl-I, the selection's files, in the background (suggestions.py); Ctrl-A, setting the arrows it suggests in the tree that's shown (picker.Stated, treepicker's state= update)
    - `diffpane.py`: The selected differing file's diff in the right column, below its preview (on_selection), in the view v chose
    - `diffview.py`: The diff's views: side by side, as diff -u, either version (difflib), colored, as wide as the column
    - `diffing.py`: d: the selected file's diff (A's version against B's, a Drive one downloaded), in less, if they're text (in the browser, on a page of its own)
    - (`sync/way/merging.py`: the action menu's Merge them..., of one checked text file that differs, or g, of the selected one (the one whose diff is shown, as the diff's Merge... button presses), whatever's checked: its versions read, a Drive one downloaded; merged by the user, `ui/merging.py`'s merge(): the browser's merge window, `web/merging.py` (each differing block's side chosen, or both, the result edited, the AI's merge to start from, `claude/ai/merging.py`), or the terminal's editor on the file with git's conflict marks; then, once confirmed, written to both replicas as Copy replaces, `copy_in()` in `replacing()`: a local version to the trash, a Drive one's kept as an older version)
    - `versions.py`: A file's diff for a preview, in any tree with files that differ (this one's column, a way's picker: `Lists._send_diff()`, through `check_contents()`'s on_other): its versions read, a Drive one downloaded (up to 1 MB); the views Ctrl-T goes through (in the browser one column only: as diff -u, then each version)
    - `keys_help.py`: The keys row, and the ? help: what the marks, the keys and the tags mean
    - `doing.py`: Doing a combined tree's plan, on one progress screen: moves, copies, replacements, then removals
    - `moved.py`: The moved pairs: a file only in A and one only in B with the same contents, as far as is known
    - `plan.py`: The combined tree's entries (in groups), their states (skip, ⇒, ⇐), and the plan they make
    - `screen.py`: The combined tree's screen: the tree, the plan to confirm, doing it
    - `showing.py`: What the combined tree shows: its header, tabs, footer, tags, and the previews, sent again as they change
    - `suggestions.py`: What the AI suggests for the files (Suggestions), asked in the background a batch at a time on a worker thread, as the sort asks Claude
  - `comparing.py`: Comparing, on request, the files two replicas both have at the same paths, of the same size, whose hashes aren't both known
  - `dirsync_main.py`: Sync mode: the menu of a pair of replicas, until it goes back to the start menu
  - `options.py`: The sync menu's lines: whether the two are in sync, and each way's option
  - `relisting.py`: A sync menu's replicas read again in the background (Relisting): Rescan and Refresh from Google Drive, the menu shown meanwhile, saying so
  - `replica_ops.py`: What a sync does to its replicas outside its screens: what one lacks of the other, reading them anew, and whet...
  - `sync_menu.py`: The sync menu of a pair of replicas (SyncMenu): each way's files, the files that differ, reading the replicas anew, hashing the local ones' files (Hash the replicas' files...: all, or all but the media files, or pausing it), ...
  - `ways.py`: A sync's two ways (src's files that dst lacks), and the files that differ, found in the background
  - `way/`: A way of a sync (InteractiveDirSync) and its parts, as mixins
    - `ask_ai.py`: Asking the AI what to do with the picked files (see aiplan.py)
    - `browsing.py`: The sync's file picker: the loop that shows it and does what's chosen
    - `copying.py`: Copying and removing the picked files, and copying back the other replica's versions
    - `interactive_dir_sync.py`: A way of a sync: the files in src that aren't in dst (and the ones both have that differ), picked and copied, ...
    - `keys.py`: What the sync picker's own keys do: its menus, the tree beside it, exploring and renaming
    - `lists.py`: What the sync's picker lists: the missing files, the ones that differ, and their previews
    - `menu.py`: The action menu of the picked files
    - `picking.py`: What the sync's file picker is shown with, and showing it once
    - `renames.py`: Renaming files to where the other replica has them (see elsewhere.py)
- `trees/`: Trees of a replica's files: the base DirTree, a local dir's, listing and diffing local dirs, and paths
  - `dirdiff.py`: Diffing two local dirs with the dirdiff program (from the lib/treepicker submodule): it scans them in C++, muc...
  - `entries.py`: The data of DirTree's nodes: a DirEntry for a dir, a FileEntry for a file.
  - `listing.py`: One listing of a replica's files at a time (of(path)): a comparison's and a sync menu's reading of it wait for each other
  - `localscan.py`: One listing of a local dir, for all that lists one: by one find (faster than os.walk, see docs), its files and...
  - `paths.py`: Replica paths, as given on the command line: a cloud (Google Drive) one starts with the component 'cloud' (e.g...
  - `replicafactory.py`: The tree of a replica, made from its path: a local dir's or a Drive folder's
  - `dirtree/`: A tree of a dir's files and dirs (DirTree), the base of the replicas' trees: a local dir's (localdiskdirtree.p...
    - `changes.py`: Removing and moving a tree's files, in batches, and what each kind of tree does for one file
    - `common.py`: What a tree's parts share: the error of a stopped hash, a batch's verb, a path's place
    - `copying.py`: Copying files into a tree, and within it
    - `dir_moves.py`: Moving a whole dir as one, and what can't be changed
    - `files_info.py`: What a tree knows of its files: sizes, dates, hashes, and the files by name
    - `listeners.py`: Who a tree tells of its changes, and the dirs it keeps
    - `tree.py`: DirTree: a tree of a dir's files and dirs; what it does with them are mixins, each in a module here
  - `localdiskdirtree/`: A local dir as a replica: LocalReplica, whose files are asked of the disk as they are now, and LocalDiskDirTre...
    - `copying.py`: LocalCopying files into a local replica (replacing one, if it's asked to), and within it
    - `fs.py`: What a local replica does on the disk itself: the trash, and renames that never overwrite
    - `local_info.py`: What a local replica says of its files: sizes, dates, hashes
    - `moving.py`: LocalMoving a local replica's files and dirs
    - `removing.py`: LocalRemoving a local replica's files (and the dirs they leave empty)
    - `replica.py`: A local dir as a replica (LocalReplica), its files asked of the disk; what it does with them are mixins, each ...
    - `scanned.py`: A local replica with a tree of its files too (LocalDiskDirTree), scanned
- `ui/`: What dirdelta shows: its pickers (treepicker), messages, menus, previews and opening files
  - `frontend.py`: Where dirdelta's screens are shown: the terminal (current is None), or the web version's session, set by the daemon
  - `contextmenu.py`: The file pickers' menu for when nothing's picked (:), of what can be done there with the selected file or dir,...
  - `filescreen.py`: What the two file screens have in common, the sync's (interactive_dir_sync.py) and the inbox's (inbox.py): a p...
  - `images.py`: The selected file's picture, in a file picker's preview column (picker.pick_files(images=...)): a photo or ano...
  - `messages.py`: dirdelta's messages: plain lines, printed between pickers (each picker has the terminal while it's open), and ...
  - `renaming.py`: Renaming a file or dir where it is, as vim's cc does: the file pickers' cc (of a sync, an inbox's sort, and th...
  - `sidetree.py`: The tree beside a file picker (picker.Side): another replica's dirs and files, to look through while picking, ...
  - `opening/`: Opening a picker's files with their programs (xdg-open), as if double-clicked: Ctrl-X in the inbox's and a syn...
    - `downloading.py`: An opener's queue of files, downloaded and opened one after another in the background
    - `names.py`: Opening's key, timings, colors and tags
    - `opener.py`: Opener: opens a tree's files, downloading Drive's first; its queue and status are mixins here
    - `screens.py`: Opening from a menu (confirmed on a screen of its own), and a picker's tags with opening's
    - `status.py`: What a picker shows of an opener's work: its status bar, and each file's tag
  - `picker/`: dirdelta's pickers: they run the treepicker program, from github.com/eliranle6/treepicker.
    - `command.py`: A treepicker command being made, and run: its arguments, the pipes to and from it, and the threads that serve ...
    - `files.py`: Picking files (pick_files()), and viewing them (view_files())
    - `kinds.py`: What pickers are given and give back: their options' kinds, and what a pick returns
    - `menus.py`: Menus of options (pick_option()), and what an option may be
    - `pictures.py`: The pictures of the files a picker's selection stays on
    - `places.py`: Where the user is, the screens' breadcrumbs (place(), trail())
    - `previews.py`: What's sent to treepicker's preview column
    - `running.py`: Running treepicker: its arguments, its input and output, and the threads beside it (see command.py)
    - `selection.py`: Where a picker's selection is, as treepicker says, and the keys it was told of
    - `states.py`: Putting files in states (pick_states()), rather than picking them: e.g. what a sync does with each
    - `styles.py`: Text in styles and colors, as treepicker shows it: styled(), segments(), highlighted()
    - `trees.py`: Picking a node of a tree (pick_from_tree()) or a path under a dir (pick_under_dir())
    - `updates.py`: What's sent to a running picker as it changes: how its items are shown, the status of what goes on behind it, ...
- `util/`: Small helpers: texts, programs, downloads, dry runs, EXIF dates and zips
  - `archives.py`: What's in an archive (a zip, for now), without unpacking it: for exploring one (archive_screen.py), and tellin...
  - `downloads.py`: Drive files downloaded to be read on this machine: by Claude, describing them, or by the user, opening one (in...
  - `dryrun.py`: Whether dirdelta changes files. Unless DRYRUN=0 is set it's a dry run: actions that change files (copying, rem...
  - `programs.py`: dirdelta's C++ programs (treepicker, dirdiff), from the lib/treepicker submodule: finding them.
  - `text.py`: Small texts said everywhere, said one way: counts of files, lists cut short, sizes and durations
  - `media.py`: Which files are media (images, audio, video), by their extensions: hashed last, or left out; a video's frame previewed
  - `exif/`: When a photo was taken, from its EXIF data (DateTimeOriginal), read from a JPEG's header, a HEIF (HEIC) file's...
    - `dates.py`: When a photo was taken, by its format
    - `formats.py`: The files read, by extension, how much of each, and the EXIF tags and markers looked for
    - `isobmff.py`: A HEIF file's EXIF item, and a Canon CR3's CMT boxes: both ISO BMFF boxes
    - `jpeg.py`: A JPEG's EXIF segment, and a Fujifilm RAF's embedded JPEG's
    - `tiff.py`: The date in TIFF data's IFDs
- `web/`: dirdelta's web version (dirdelta --serve, daemon.py): the same flows as the terminal's, their pickers and messages shown in the browser, so they can be used from a phone on the same network; the phone import's page; and the watch for a phone plugged in or a replica's drive mounted, emailing the user a link (see "The web version" below)
  - `access.py`: Who may use the web version, and where it is: a key in its links (kept in WEB_FILE), checked on every request, and the computer's address on the local network
  - `adding.py`: Adding a replica or an inbox from the web version: its folder browsed (this computer's, or Drive's as the cache has them); forgetting one
  - `api.py`: The web version's API for the session's screens (routes()): what the page polls for, and what it does there
  - `daemon.py`: dirdelta's daemon (run()): the web version, its pickers and messages in the browser, the flows it starts (flow(): the start menu, a pair's sync, an inbox's sort), and the watcher, which emails a link when a phone or a known replica appears
  - `naming.py`: What the web version calls a replica: its one name (replicanames.name()), and where it is, said apart
  - `home.py`: The dashboard's and the Sync page's API (routes()): the replicas (disk, there or not, hashing, last log entry, last synced), the phones, what's running; the pairs and sorts to start; hashing a replica
  - `importing/`: The import page's API (routes()): the imports and the phones plugged in and Drive inboxes, starting one, an import's overview and files by day, thumbnails and files, copying and hashing, choosing dirs, moving them in, ending it; checks.py: what the replicas have (checked again when asked or old), hashing a replica or reading a Drive one again; state.py: what the page is sent
  - `mounting.py`: Mounting a local replica's disk from the Replicas page (its Mount button): the terminal's mount command, sudo given the password asked for in a dialog that warns that it crosses the network unencrypted (plain HTTP), on its stdin and never kept; none if sudo lets the user (a sudoers rule)
  - `messages.py`: dirdelta's messages in the browser (MessagesScreen): lines under a title, Stop as Ctrl-C, Continue, or asking for a line
  - `picker/`: treepicker in the browser: a picker's command (its arguments, its items, its pipes) done by the web page instead of the terminal program
    - `items.py`: A web picker's items, as --updates shows them, each change numbered
    - `keynames.py`: A picker's keys as the web page's buttons, named as its keys row names them
    - `pipes.py`: The web picker's ends of the pipes dirdelta makes for treepicker
    - `screen.py`: A picker shown in the browser (PickerScreen): selecting, picking, states, keys, and what treepicker would print
    - `spec.py`: What a treepicker command asks for (Spec), read from its arguments
  - `server.py`: The web version's HTTP server (serve()): the pages (static/), and the API's routes, each request checked for the key
  - `session.py`: The web version's session (Session): dirdelta's flow on a thread of its own, its pickers and messages shown in the browser, each change numbered
  - `watcher.py`: Watching for a phone being plugged in, or a known replica's dir appearing, to say so (Watcher), at most once every QUIET_SECONDS a path

### `main.py`
Argparse: `dir_a_path`, `dir_b_path` (both optional), `-x/--execute`,
`-m/--max-depth` (default 20, passed down to `localdiskdirtree.factory` as
`find -maxdepth`), `-s/--sort`. No positional path → `choose_replicas.run`, then
`dirsync_main.run` on what it chose (or `inbox.run`, for a `Sort`); one →
`dirpick_main.run`; two → `dirsync_main.run`, or with `--sort`, `inbox.run`
(the first path the inbox, the second the sorted tree). Before any of them,
`_ready()` checks that the local paths' volumes are mounted
(`mounts.ensure_mounted()`; if the user won't mount one, it quits, or goes back to
the start menu) and remembers how they are (`mounts.remember()`); what the start
menu chose is then checked to be there (`choose_replicas.are_there()`). No curses setup: a `picker.PickerError` (treepicker
missing or failing), `DriveCacheError`, `replicas.ReplicasError` or
`mounts.MountsError` exits with its message.

### Compare again: `web/comparing/`

The Replicas page's ↻ Compare again ▾ (a pair's) and Compare all again ▾ open a small menu of two ways:
- **Quick**: both sides' file lists read anew in the background (a local one's from its disk, a Drive one's from
  Drive, `refresh_cache()`), what each lacks found by path (`replica_ops.find_missing()`, as a sync's menu does), and
  the files both have that differ (`differing.find()`: by size, or by hashes where both are known, without reading
  any file; modification times only say which is newer, never that they differ, as copies may have their copy's time).
- **Deep**: the same, but each local replica's files not hashed yet are all hashed first (its hashing job, as its
  card's Hash its files, media files too: `pair._hash()`, waiting till it's done, failing if it's paused), so the files
  of the same size are compared by contents too (Drive's by Drive's SHA-1). Slow on a big replica: it's asked for.

Either is noted as the pair's comparison (`note_compared()`, with each side's total, `differ`, `uncompared` (of the same
size, contents not compared) and `deep`), so its status is as they are now without opening a sync. One pair at a
time (`running.py`), and a pair once: asked again while it's compared or waiting (either way round, by any user) it
isn't (`start()` returns how many it asked); `/api/home`'s `comparing` says what each is doing (listing or hashing
which side, how far, comparing) or the error it stopped at (a disk not mounted, Drive not connected). A replica's
files are listed by one at a time (`trees/listing.py`): a sync's menu reading it again waits for a comparison's
listing of it, and the other way round.

### Reading a replica again from a sync's menu: `sync/relisting.py`

A sync menu's Rescan (a local replica's) and Refresh from Google Drive (a Drive one's) read it in the background: the
menu is shown again at once, the option greyed out saying it's in progress and the sync state "Reading X's files
again...", so the user can go on (or go back to the Replicas page, where the sync shows going on); once it's read,
the menu finds what each way lacks anew. An option that uses the trees (a way's files, Sync, Compare) waits for the
reading first. A failed one says why on its option ("last time: couldn't: ...").

### Removing whole local dirs: `trees/localdiskdirtree/whole_dirs.py`

Removing files from a local replica removes each topmost dir all that's in which is being removed as one (one move to
the trash, restored as one), as a Drive replica's whole folders already were (`clouddirtree/whole_folders.py`). Which
dirs are whole is read from the disk itself as they're removed, so a file the comparison left out (junk, a hidden
file), a link, an unreadable dir or a kept dir (`meta/`) keeps its dir, whose picked files then go one by one.

### Two disks of one model: `known/mounts/volumes.py`, `known/located.py`

Two disks of one model have one label ("My Passport"), so the desktop mounts each at the same mount point: a path
can't tell them apart (2026-11-21: a second one's `eliran` was taken for the first's replica). So the user's
`replicas.json` keeps each local replica by its identity (`uuid:UUID:/its path on the disk`, `replicanames.identity()`),
not its path: `located.encoded()` writes them so, `decoded()` reads each back as where its disk is mounted now (read
from `/proc/self/mounts` and `/dev/disk/by-uuid`, each time), or, if it isn't, a placeholder that's never made
(`~/.local/share/dirdelta/not-mounted/UUID/path`): the replica isn't there, and asking to use it mounts its disk by
its UUID (`udisksctl` where another disk has its mount point), after which `volumes.present()` is its real path
(`main._ready()`). A file from before (paths) is read by what its `known` section says each path was. `mounts.json`
keeps each disk's last mount by its UUID too (`uuid:UUID`), not only by mount point (which keeps the last disk's);
`replicanames`' cache of identities is read anew when what's mounted changes; what's known of a replica
(`info_at()`) and the web watcher go by identity.

### `mounts.py`
The volumes local replicas are on, in `~/.config/dirdelta/mounts.json`
(`MOUNTS_FILE`, by mount point; JSON, written whole with `os.replace`), so one
that isn't mounted now (`/mnt/win`, mounted by hand; an external disk) is found
before it's scanned: an unmounted mount point is an empty dir on the root
filesystem, where the diff would say every file is missing and a live Copy
would fill the root filesystem. `remember(path)` keeps `findmnt --target`'s
mount (point, device, type, options, UUID, label), unless it's `/` or has no
UUID (a tmpfs, WSL's drives); a FUSE type (ntfs-3g's `fuseblk`) is kept as
the device's (`lsblk`: `ntfs`). `unmounted(path)` is the innermost kept mount
above the path that `os.path.ismount()` says isn't mounted. `ensure_mounted(path)`
asks, until it's mounted or the user goes back: if the disk isn't connected
(`/dev/disk/by-uuid/UUID` missing), Try again or Back; else Mount it (the option
shows the command) or Back. `mount_command()`: `mount TARGET` if fstab has a line
for it (with `sudo` unless the line has `user`/`users`), else `sudo mount -t TYPE
-o rw,OPTIONS UUID=... TARGET`: read-write (even if it was read-only), with the
filesystem's options (none of NTFS's, which are FUSE's own). sudo asks for the password
on the terminal; a failure is shown (`messages.show`) and asked about again. If
ntfs-3g refuses (Windows hibernated, or Fast Startup: "unclean file system"), the
error screen says to shut Windows down fully; and if it mounts read-only instead,
as 2022.10.3 does, exiting 0 (`_came_up_read_only()`, unless fstab's line says `ro`), a warning
says so, and the same. A read-only replica still works as a source: a sync and a sort warn, copying from it
goes on, and only what would change it is held back (`is_writable()`; `LocalReplica._is_stuck()` refuses a move out
before it starts, as between filesystems the copy would be made before the removal failed).
Only a replica's root is checked, at the start: a read-only dir in a writable replica fails file by file, and says so.
In a sort, a read-only side's actions aren't offered in its menu or to the AI (`_cant_be_done()`), and Enter in the
side tree copies from a read-only inbox. Why it's read-only is said for a volume mounted so before dirdelta started too
(`read_only_lines_of()`): Windows' only if its `hiberfil.sys` starts with `HIBR`. Asked even in a dry run (it
changes the system, not files), never done without asking.

### `replicas.py` / `choose_replicas.py`
`replicas.py` keeps the pairs of replicas synced (`history`, the latest
first, at most `MAX_HISTORY`; a save keeps, of what its Replicas didn't change since it was loaded, the file's as it is now (`save()`, `as_read`), so a sync's save doesn't undo a replica named on the web page meanwhile, 2026-11-21) and the favorite pairs, in
`~/.config/dirdelta/replicas.json` (`REPLICAS_FILE`; JSON, hand-editable,
written whole with `os.replace`). A pair is the same either way around, and
a pair used again moves to the top rather than being added twice. Paths are
normalized (`normalized()`: local ones absolute, cloud ones cleaned). A file
that can't be read raises `ReplicasError` rather than being overwritten.
`dirsync_main.run` records each sync's pair as it starts.
`choose_replicas.run(replicas)` is the menu for a run without paths: two
slots (Replica A, B), then the favorites, then the recent pairs (the
history without the favorites), then Quit. A pair is chosen at once, unless
a volume one of its local dirs is on isn't mounted and the user won't mount it
(`mounts.ensure_mounted()`, back to the menu), or one of its local dirs is gone (a screen says so, back to the menu; a cloud
one is checked when the sync reads Drive's file list); a slot
asks Local disk / Google Drive, then picks a dir: under `/` with
`picker.pick_under_dir(dirs_only=True, lazy=True)` (treepicker reads a dir
only when it's shown), or in the whole Drive tree (`cloud`) with
`pick_from_tree(dirs_only=True)`. Once both slots are chosen (and differ),
it returns them. After the pairs: "Sort an inbox" (the inbox, then the
sorted tree, each chosen as a slot is) and the recent sorts (`sorts`, at
most `MAX_SORTS`, by their way around: `record_sort()`), which return a
`choose_replicas.Sort(inbox, root)`. It also keeps each sorted tree's
recent dirs (`recent_dirs`, by its path: the relpaths files were moved or copied
to by "Move to...", at most `MAX_RECENT_DIRS`, `record_dir()`/`dirs_of()`),
for the inbox. Each kind is a section under a heading
(a `picker.Skipped` line, so it can't be picked; the menu starts on the
first slot, `pick_option(selected=...)`): Sync two replicas (the slots and the
favorites), Recent syncs, Sort an inbox, Recent inbox sorts; a section with
nothing in it has no heading. A blank line (`picker.BLANK`) comes between sections, and
before Quit. Choosing the sorted tree offers the
replicas the user knows first (`known_replicas()`: the favorites', the
recent pairs', the recent sorts' trees).

Marks (`styled_pair()`; `?` explains them, `help_lines()`): before a pair, its
sync state (`syncstate.py`); before each path, `SYNCED_MARK` (●) in the color of
when it was last synced (`freshness()`: green today, yellow this week, red
before), and before a Drive one `CACHE_MARK` (☁) in the color of when Drive's
file list was read. `syncstate.of(known, a, b)` is a `State` from what a sync
last found (`Replicas.note_compared()`/`comparison()`, `compared` in
`replicas.json`: how many of each one's files the other lacked, noted by the
sync menu each time both ways are found): in sync, one ahead (it has files the
other lacks, and lacks none of the other's), branched (each has files the other
lacks) or unknown, and the replicas changed since (by dirdelta, at the time of
the change, `Changes.when()`, or a later log entry), which grey its mark. It has
no screen code: `mark()`, `describe()` and `help_lines()` give marks and words
for any front end. The sync menu's first lines are the state as found now
(`sync/options.py`'s `state_lines()`): who's ahead, then a bullet point each for the files only in
one, only in the other, and those at the same paths that differ, the replicas named so two of one
by their one name (`replicanames.short_names()`, see "What replicas are called"); the dashboard lists the known pairs first,
under "Pairs: what's synced to what".

### `inbox/`, `claude/ai/` — sorting an inbox
`InboxSort(inbox_path, root_path)`: local dirs or cloud paths, a tree each
(`LocalReplica`, or `CloudDirTree`). Both of a kind (`is_same_kind`): a move is a
rename, by `move_files(moves, to)` (`InboxError` if the sorted
tree is in the inbox; one in the sorted tree is `_inbox_in_root`, left out of its index and side tree). One of each: a move is
`_transfer()`: the sorted tree's `copy_in(files)` (an
upload; or a download, from a `_Renamed` source that maps each file's new
relpath to the inbox's), then the inbox's `remove_files()` of the files
copied. Either way the inbox and the root are `keep_dirs()` (never removed
when left empty, never moved or trashed whole). `run()` is a loop like
`InteractiveDirSync.browse()`: `pick_files` of the inbox's files, with
Claude's descriptions as their tags (`shown_as`, through `--updates`: "name
[claude: description]" (`DESCRIBED`), searchable, or "(Claude is looking at it...)", and the status, Claude's
work, on the bottom line) and its recommendations in the preview column (sent
again as they change, `_send_previews()`), both kept in `ai.CACHE_FILE` and
loaded at each pick. Asking Claude is in the background
(`ask_in_background(relpaths, place)`: a queue and one worker thread, a batch
at a time: `_describe()` the ones without a description, then with place,
`_place()` them: their contents compared with the sorted tree's (`_compare()`),
then `ai.recommend()`; its Drive downloads and the screen's Drive changes one
at a time, `_drive_lock`), from `Ctrl-I` (`pick_files(notify_keys='\t\x18')`,
treepicker's `--notify`, `_on_key()`: the picked files, or else the selected file or dir's;
describing and placing) or the menu (Describe: describing only; Ask where:
both). `Ctrl-I` and Ask where ask anew about the files asked about before (`ask_in_background(anew=True)`,
`_forget()`: what Claude said, and the contents compared, are dropped, and `ai.describe()`/`recommend()`
skip their cache entries, `anew=`); quitting waits for it (`_finish_describing()`).
`Ctrl-I` on a dir with nothing picked (not the root) asks about the dir as a whole instead
(`ask_dir_in_background()`, a thread per dir: `_describe()` of `DIR_FILES_DESCRIBED` of its files
spread over them (`_spread()`), `_compare()` of all, `_dates()` of `DIR_FILES_DATED`, then
`ai.recommend_dir()` with an `ai.Dir`: move to a path, split, or remove, and a summary). It's kept in
`ai.json` by `ai.dir_key()` (the dir's path, file count and total size), loaded with the files'
(`_load_cached()`, `ai.cached_dirs()`), and dropped once the dir's key changes. `_shown_as()` tags the
dir (treepicker puts its `/` after the name, and draws the rest in its styles), `_dir_preview()` says
it beside it, and `_act()`, when the picked files are all of the selected dir's (`_whole_dir()`, as Enter
on it picks them), adds ASK_DIR, MOVE_DIR (to Claude's path: the files' plan keeps their paths under
it, so `move_files()` moves the dir with one rename where nothing's there, else file by file, merging),
MOVE_DIR_TO (`_dir_to_a_dir()`: into a picked dir, under its own name) and REMOVE_DIR. `Ctrl-X` (`OPEN_KEY`, `opening.KEY`)
opens the selected file (`Opener.press([selected])`; the picked ones only from the menu's Open,
which has no key; an `opening.Opener`: `xdg-open`
in a session of its own, a queue of them on a thread of its own, a Drive file downloaded first,
through `downloads.get()` and `fetch_file(progress=...)`, which asks Drive for
`PROGRESS_CHUNK_SIZE` at a time). `cc` (`renaming.KEY`, treepicker's `--expect-twice`,
`pick_files(twice_keys=)`) renames the selected file or dir (`renaming.rename()`, `_rename_selected()`:
what's known of its files goes with them, Claude's cache too, `ai.carry()`); so does a sync's
picker's (`InteractiveDirSync._rename_selected()`, which diffs anew), and the dir picker's of
where files go (`_rename_sorted_dir()`, through the sorted tree's own tree). That dir picker
(`_pick_dir()`, the sorted tree's or, `in_inbox`, the inbox's for "Move ... to another dir in the
inbox", `_move_in_inbox()`) makes a new dir in the selected one (`n`) or beside it (`o`/`O`,
`SIBLING_DIR_KEYS`); what's known of files moved in the inbox goes with them (`_carry()`). The
status bar says how far the downloads got (`Opener.status_parts()`), and each file in a tag after
its name (`Opener.tags()`, added by `opening.with_tags()` to `_shown_as()`'s, or a sync's
`hashes_screen.Marks`'s); a sync's picker has it too. The menu's Open asks on a screen of its
own (`opening.confirm()`). Every key that acts on the selection is in
the action menu too (at its end): Open (the picked files, at most `opening.MAX_OPENED`), and for a
Drive inbox "Read ... anew from Google Drive" (`Ctrl-R`'s; `_act()` returns `REFRESH_KEY` for it). Each
option a key does is shown after it, in a column (`[Ctrl-I] Ask Claude ...`: `SHORTCUTS`,
`picker.shortcut_prefixes()`), and in the inbox's menu the words saying where the files go, and the
destination's parts, are in their sources' colors, as the brackets below the menu (`_option_text()`). Enter (with none picked, the
selection: `pick_files(enter_picks_selection=True)`, treepicker's
`--enter-picks-selection`) → `_act()`, the action menu
(`NOTHING` first): describe, ask where they go, move (to Claude's dir, or a
picked one, `_choose_dir()`: the sorted tree's recent dirs first, if it has
any (`replicas.Replicas.dirs_of()`; the one moved or copied to is recorded,
`record_dir()`), else `_pick_dir()`: `pick_under_dir(dirs_only, lazy)`, or `pick_from_tree` of the sorted tree
from the cache, with `keys='n'` (`--expect`): a new dir in the selected one,
its name typed, `_new_dir()`; under the file's name, Claude's, or one typed for one file,
`_typed_name()`, `messages.ask()`, starting as Claude's or its own), copy to a
picked dir, remove (confirmed twice). A move or copy (`_approve()`)
first shows the tree it makes (`picker.view_files()`, with where each file
is from beside it; files of one name to one dir are refused), then No/Yes,
then `move_files()` / `copy_files_within()` (local `shutil.copy2`, Drive's
`files().copy`) on a progress screen. `Ctrl-R` refreshes the selected Drive
folder, as a sync's does. Copies: the inbox and the sorted tree are each a
replica of its own, with
their `elsewhere.Index`es, told of changes by their trees (`DirTree.add_listener()`), the sorted tree's built in the background and
without the inbox's files, if it's in it), and the picker runs
`elsewhere.check_contents()` on the selection, as a sync's does
(`sends_previews=False`: the inbox's own previews show `_checked`); before
Claude is asked where files go, `check_all()` compares the picked ones. A file
with the same contents as one of the sorted tree's is a copy (`_copies()`,
highlighted `SURELY_A_COPY`); Claude is told (`ai.recommend(copies=...)`) and
may answer `action: 'remove'` (for junk too, with no copies: what Claude says,
by the names, sizes and descriptions it's given), and the copies (by their contents, whatever Claude says) are offered as
"Remove N of the M files that are copies of files in X". After a move or copy, the sorted tree's index has the file.
Logs (see `dirsync_main.py` below): only the sorted tree has one (an inbox has no
`last_update.txt`, since 2026-10-31). `inbox.run()` notes it seen (`replicalog.note_seen()`,
`InboxSort.log_trees()`: a tree of it, apart from the one moves happen in), the sort notes what it
does to it live in `InboxSort.changes` ('added' from the inbox, 'copied', 'moved' by a dir's
rename), and once it's quit, `replicalog.offer_entries()`.
Junk (`_junk()`): by its name or size (`junk.find()` at each pick, `_junk_by_name`: system,
temporary, partly downloaded, empty files, installers, archives unpacked beside them), or a
`remove` of Claude's for a file with no copies. Shown as `[junk? why]` (`JUNK_BY_NAME`) or
`[claude: junk? why]` after the name, and `MAYBE_JUNK` (yellow) in the preview; "Remove N of the M
files that look like junk" (`REMOVE_JUNK`) is `_remove(to_trash=True)`: a local inbox's files go
to the desktop's trash (`LocalDiskDirTree.trashing()`: `_remove_file()` runs `gio trash`), Drive's
to its trash as always.

### The inbox's action menu (`InboxSort._act()`)
Only what can be done is offered (no greyed-out options), and not two that do
the same (Claude's dir under the file's own name, when Claude keeps the name;
Claude's names, when it renames none). For one file, the header names it and
each destination ends with its name. Options are colored by what they do
(`VERB_COLORS`: Claude's in magenta, moves blue, the copy cyan, removals red),
and below the menu (`_destination_lines()`) the selected one says it again: its
verb as a label in that color, the destination path, and under each part of
the path a bracket saying where it's from (`SORTED_TREE`, `CLAUDES_DIR`,
`CLAUDES_NAME` in magenta, `YOUR_DIR`/`YOUR_NAME` in yellow, `OWN_NAME` in
green; `_bracket()` takes the longest name that fits, `_fitting()` cuts a long
sorted tree's root to `.../its-name/`).

### `replicainfo.py`
What's known of a replica, as the screens say it (`known_lines()`: its log's
last entry, when it was synced and changed; `freshness()`, `SYNCED_MARK`,
`CACHE_MARK`, `cache_time()`, `path_marks_help()`), for the start menu, the
sync's menu and the dashboard (`choose_replicas` keeps their old names as
aliases), so `choose_replicas` and `hashes_screen` don't import each other for it.

### `hashcache.py`
Local files' contents' hashes. A local replica's are kept in it, in
`meta/hashes.sqlite` (`paths.META_DIR`, `META_NAME`; by their paths in the
replica, so they're found wherever its disk is mounted), from when
`use_replica(root)` is called (a sync's local replicas, a sort's local sorted
tree): it makes the database there unless it's a dry run or the replica is
read-only, and moves `CACHE_FILE`'s hashes of its files into it (once: they're
deleted there). `meta/` is left out of the diffs (`interactive_dir_sync.find_missing()`)
and of hashing (`Job.scan()`). Others' (an inbox not in its sorted tree, a
read-only replica) are in `~/.cache/dirdelta/hashes.sqlite`
(`CACHE_FILE`, by absolute paths; `_where()` picks the database). Each is SQLite in WAL mode: a table `files(path, size, mtime_ns,
hashes)`, the hashes as JSON), by path, with the size and mtime (ns) they were
of: a hash of a file changed since isn't given. `LocalDiskDirTree.content_hashes()` reads
it first and keeps what it works out; `elsewhere._same_contents()` compares
two local files by it when both are kept, else reads them side by side (and
keeps both hashes when they're the same). `known_under(dir)` gives a dir's in
one query (a job's scan checks them against find's sizes and times); `move()`
keeps them when dirdelta moves a file or dir, and a local copy gets its
source's. Committed at most every `SAVE_INTERVAL` (a timer), and at exit:
SQLite rather than JSON, so hashing a whole replica doesn't rewrite a big file
again and again.

### The screens' layout (every picker, menu and progress screen)
The top says what the screen is: a menu's tree root is its breadcrumbs
(`picker.trail()`: `dirdelta > Sync a ⇄ b > What to do`, from `picker.place()`
and `pick_option(title=...)`; replicas by `paths.short_names()`), with the
header (the question, or what the files are) above it; never keys. The bottom
is the status bar (the mode's label, the caller's labels, statuses such as
hashing's, counts, the selection) and, under it, the keys row: treepicker's
main keys, the caller's (`key_hints=[(key, what it does)]`: `--key`), `/`, `?`
(with `help_lines`, e.g. the tags' legend: `--help-line`) and `q`, which
`picker._run()` names "quit" on the start menu and "back" anywhere else (going
back from a sync or a sort, or "Nothing: go back" before one, returns to the
start menu: `main._run()`'s loop; only the start menu's Quit quits). What a picker's threads raise
goes to `picker.ERRORS_LOG`, not the screen, and a failing `shown_as` puts a red
label on the status bar.

### `hashes/hashing/`, `screens/hashes_screen/`
`hashing.Job(root)`: a local replica's hashing. `scan()` lists its files (one
`find -type f -printf '%s %T@ %P'`) and takes the ones the hash cache has with
the same size and mtime as hashed; `start()`/`pause()`; `first(relpaths)` puts
files ahead (a sync's picker puts the files it shows). Its media files (`util/media.py`: images,
audio, video, by extension) are queued after the others (`_media`, each in find's order): the least
likely to have changed and the biggest; `set_media(False)` leaves out the ones not hashed yet (the
ones asked for first too), its `progress()` then counting only the rest (so it's `DONE` without them;
`nr_left_out`, `size_left_out` say what's left out), and `set_media(True)` takes them up again;
`left()` says how many of each kind are left, and their sizes. It's kept for the run, not saved. One `_Pool` of
`nr_workers()` threads (physical cores − 1) serves all jobs in turn; a job on a
spinning disk (`is_rotational()`) uses one at a time. Each worker lowers its
own CPU (nice 19) and I/O (idle, `ioprio_set`) priority, reads a file in
`READ_SIZE` chunks (pausing between them), checks it didn't change while read,
drops it from the page cache, and puts its SHA-1 in the hash cache; then tells
the job's subscribers (`subscribe()`: `elsewhere.Index`, `hashes_screen.Marks`).
`progress()` (a `Progress`: files, bytes, current files, rate over
`RATE_WINDOW`, failures). What's shown of it is `hashes_screen/status.py`'s
(imported as `hash_status`): `percent()` (of bytes), `color()` (red < 34%,
orange < 67%, yellow, green when done), `status_text()`, `tag()` (`[● hashed]`, `[◐ hashing now]`, `[○ not hashed yet]`,
`[○ media, left out]`, `[✕ couldn't be hashed]`, after a file's name in the pickers).
Jobs are kept by root (`job()`, `job_for()`), for the whole run.

`hashes_screen.prepare(replicas)` scans the local replicas' jobs; `offer(jobs)`
asks whether to hash what's left (now and wait, `wait()`, a progress screen
that Ctrl-C leaves while it goes on; in the background; or not now; and, when a replica has both
media files and others left, the same two leaving the media out, with each kind's count and size), and starts
the jobs all hashed already, so later files are hashed too. `dashboard(jobs,
known, other_paths)`, the "Replicas dashboard" (the sync's menu, `#` in the
file pickers, and the start menu's, of every known replica): a menu, live
through `shown_as`, of each replica's files (how many, their size), what
`replicas.json` knows of it, and its job's bar, state, current
file, failures, Pause/Resume, leaving out its media files or hashing them too, its files (`view_files()`: a tree of them with
their tags, the selected one's hash beside it) and a new scan; and each cloud
replica's Drive hashes (how many have SHA-1, SHA-256). `Marks`: a picker's
`shown_as` that puts each file's tag after its name (only the changed ones
after the first time) and the jobs' statuses on the bottom line
(`picker.status()`: treepicker's colored status labels).
`ai.describe()` asks Claude about `ai.File`s (relpath, a local path
to read, size), `BATCH_SIZE` a request, reading them; `ai.recommend()` asks
Claude where they go by their names, sizes and descriptions
(`_place()` gets the missing descriptions first), reading nothing (no tools); a batch that fails is asked again a file at a time. Both through the
Claude Agent
SDK, both of `MODEL` (Haiku)
(`run_query()`: `query()` with tools and allowed tools only `Read`,
`permission_mode='dontAsk'`, no settings sources, the files' dirs as `cwd` and
`add_dirs`, and `output_format` a JSON schema of the answers by file number).
A Drive file is downloaded first (one at a time), into `downloads.py`'s cache
(`~/.cache/dirdelta/downloads`, `DOWNLOADS_DIR`: a dir per file, by its cloud
path and size, under its own name, so Claude, let read the files' dirs, reads
only it; the least recently used go beyond `MAX_BYTES`, 2 GB), kept for
`Ctrl-X` and the next time; one over
`MAX_READ_SIZE`, or a Google file, isn't read (Claude goes by its name).
Recommendations are given the sorted tree's dirs (at most `MAX_DIRS_GIVEN`,
the shallowest; not the inbox's, if it's in it), each with a few of its
files' names (`NAMES_PER_DIR`), and recommend a path (a dir and a name, the
file's own or a better one in that dir's style), cleaned (`..` refused, the
file's extension kept): `ai.recommended_path()` (one cached without a
path, by an older dirdelta, is asked for again). Answers are cached by the file's contents' SHA-1, once it's known
(`known_hash()`, nothing read for it; so they go with a moved file, and copies share them), else by its path and size, which
after a move or copy are copied to their new paths' keys (`ai.carry()`); the cache's read-modify-writes are under one lock
(recommendations also by the sorted tree), `AIError` if Claude can't be
asked.

### `sidetree.py`
`Listing` keeps a replica's side tree between its picker's showings, listed anew when its tree tells it of a change (or `invalidate()`); changes made outside dirdelta show after `Ctrl-R` (in either tree of the picker, for local replicas too), or the next time the picker is entered. `Ctrl-R` reads anew what's on Drive, and only without a Drive replica the local ones, unless pressed in a local side tree, which reads that one. It also drops those replicas' indexes and comparisons, rescans their hashing jobs (the side tree's replica's with the listing's own scan if both go as deep, `hashes_screen.scan_with_listing()`: the side tree goes down to its replica's `max_depth`) and, in a sync, diffs them again, the other way's comparisons dropped too; in the side tree (`Side.keys`) it does so for that replica only (on Drive, the folder selected there). `Side.start` (treepicker's `--side-start`) keeps the user in the side tree after `Ctrl-R`, and after a sync's other keys there; not after a sort's Enter there, since the next files to pick are in the inbox's tree.

### `localscan.py`
`scan(root, max_depth, progress)` is the one listing of a local dir (one `find`, stderr to a
temp file): `Scan.entries`, `{relpath: (kind, size, mtime_ns)}`, and `Scan.errors`. The local
trees, hashing's job, the inbox's listing and dirs, and the side tree all use it.

### `replicafactory.py`
`create_dirtree_from_arg(rootpath)` is the single dispatch point deciding
cloud vs local, with `paths.is_cloud_path()`: a path is "cloud" iff its
first path component is literally the string `"cloud"` (`paths.py`, which
also has `path_in_cloud()`, used by `CloudDirTree`). `validate_dir` checks
the path is an existing directory for the local case, raising `NotADirError`
otherwise (`main` says it and exits).

### `trees/entries.py`, `trees/dirtree/` — the core data structure
`DirTree` models a filesystem tree, holding a `treelib.Tree` (it offers
`get_node`, `children`, `root`, `remove_node`, `all_nodes`, `in` and
`len()` of it). Its nodes' data are entries
(`entries.py`), each with `name`, `relpath` and `fullpath`:
- `DirEntry` — directory node
- `FileEntry` — file node, no size/hash/mtime stored

Since it doesn't subclass treelib, it has no `create_node`: all callers go
through `add_file_by_relpath` / `add_file_by_fullpath` /
`create_dir_node_from_relpath_if_not_exists` so relpath/fullpath bookkeeping
stays consistent. Node `identifier` in `treelib` is the file's `relpath`,
relative (`sub/x`; the root's is `''`), like treepicker's paths.

**The diff algorithm** — `get_unknown_entries_in_given_dirtree(self, other)`:
for every file in `other`, if its `relpath` is not a node id in `self`,
it's "missing" — collected into a fresh `DirTree` rooted at `other`'s root.
This is called as `dst.get_unknown_entries_in_given_dirtree(src)`, i.e. it
answers "what's in src that dst doesn't have" — pure path-string membership
test, no content comparison at all, matching the stated scope.

`DirTree.from_file_entries(files, root)` (a classmethod) builds a `DirTree`
holding a flat list of `FileEntry` objects at their relpaths: the "chosen
files" sub-tree, just before a copy.
`add_file_by_relpath` returns the existing entry for a file already in the
tree, which is what lets `update_from_filesystem` rescan a tree in place.

### `trees/localdiskdirtree/`
`LocalReplica` asks the disk for what it has and keeps no tree of it (two local replicas, an inbox);
`LocalDiskDirTree`, one that also keeps a tree (the local side of a sync with Drive), is told of each change
by `_file_added()` and the like. `filescreen.py` has what the sync's and the inbox's file screens share.

`LocalDiskDirTree(DirTree)`. `factory(filesystem_dirpath, max_depth=None,
silent=False)` builds the tree then calls `update_from_filesystem`, which
runs one `find ROOT -mindepth 1 [-maxdepth N] -printf '%y %p\0'` (rather
than walking Python-side) and adds its files and dirs (other types, like
symlinks, are skipped; names are decoded with `os.fsdecode`, so names that
aren't UTF-8 work). find's error messages (paths it couldn't read, e.g.
`Permission denied`) are kept in `scan_errors`. Building the tree, not
find, is most of the time (~2.8s for /usr/share's 119k entries).

`copy_in(files)` (or `copy_inner_entries_from_dirtree(dirtree)`, of its files) — for each of the given
files, calls `add_file_by_relpath` to add the node to `self`'s tree, then
ensures the destination directory exists (`os.makedirs`, tolerant of
already-exists, path derived from `full_filesystem_path()`), then calls
`_copy_local_file_to_tree_with_path`. **Writing is gated behind
`dryrun.DRYRUN`** (`dryrun.py`; known-issues.md #5): dry-run is the default,
in which nothing changes, neither on disk (no directory is created, no
bytes are copied) nor in the tree; only `DRYRUN=0` copies, adding each
copied file to the tree. `remove_files()` is gated the same way: with
`DRYRUN=0` it deletes and drops the nodes from the tree, else neither, and
then removes the dirs that left empty (`_remove_emptied_dirs()`: `os.rmdir`,
deepest first, up to but not including the root; rmdir fails on a dir with
anything in it, which is then kept). Both print a progress line per file, and a
summary. A copy from a tree that says a file can't be copied out
(`cant_fetch()`, a cloud tree's Google files) skips it, saying why. (Previously called a nonexistent
`self._add_file_by_path(...)` and referenced a `filesystem_dirpath`
attribute that doesn't exist on the current `FileEntry`/`DirEntry` — both
fixed, see known-issues.md #2 — and is now covered by
`tests/test_localdiskdirtree.py`.)

### `drive/clouddirtree/` / `drive/drivecache/` / `drive/clouddirtreefactory.py`
Cloud state is never queried live per-scan. Instead:
1. `replicafactory.create_dirtree_from_arg` calls `factory_interactive(rootpath)`
   for any path whose first component is `cloud`. It ensures a cache exists
   (`drivecache.exists()`: `~/.cache/dirdelta/files.sqlite`, in WAL mode, with one connection kept open so a write is ~0.2ms, into which an old `files.txt` is imported, then kept as `.bak`), prompting
   the user (`picker.pick_option`) to refresh the replica's folder in it if it
   already exists ("Refresh cloud/X from Google Drive"; the prompt says if the
   cache may be out of date there, see the stale marker below), or to continue
   with the cache, or to do nothing ("Nothing: go back", the first option,
   selected at first, and `q`): then it's None, and the caller goes back (a
   sync or picker mode ends, the no-path menu shows again).
2. `clouddirtree.refresh_cache(folder_path)` (a path in Drive, `/` for all
   of My Drive) reads the folder anew, a request at a time: My Drive's root folder's id
   (`files().get('root')`), then the folders on the way, by name, a request
   a level (`name = 'X' and 'PARENT' in parents and mimeType = folder`; none
   or two is a `DriveCacheError`), then what's in the folder, a level of
   folders at a time, 30 folders a query (`files().list` with "'A' in parents
   or ..." and `trashed = false`, paged, with `drivecache.FILE_FIELDS`). It
   prints "Reading cloud/X from Google Drive...", and then how far it got on
   a line that changes in place (`messages.print_progress()`): "Read N of
   about M files and folders (P%)", where M is how many the cache had there
   (`drivecache.count_under()`), since the Drive API can't count them;
   without one, just N. What it read replaces what the cache had under the
   folder (`drivecache.replace_under()`: the cache rewritten through a `.tmp`
   file, the folder's own line and `trashedId` lines kept, the new lines
   after them, so a file restored from the trash is back), with the folders
   on the way; with no cache, it makes one the same way: the root line
   (`{"myDriveRootId": ...}`) and what it read, into the `.tmp` file that
   then takes the cache's place, so a refresh cut off at any point leaves
   the old cache, or none. The rest of the cache
   isn't read again, so a file moved from the folder to elsewhere in Drive is
   gone from the cache until that place is refreshed. This replaced a scan of
   all of Drive (`files().list` of everything, 2026-10-29): a folder walk
   reads only the folder, and timed on all of My Drive it was about as fast
   (both ~40s for ~17k files: Drive returns at most 460 per page either way).
3. `drivecache.entries(inner_rootpath)` reads that cache with `_parsefile`,
   which `json.loads`es each `{...}` line into a dict (id→children map +
   id→metadata map), and takes the
   root from the root line (a cache from before it guesses: the one id with
   children but no metadata). Files outside My Drive (no parents, or a parent
   that isn't listed) are never reached. It then DFS-walks id→children from
   the root, only into folders on the way to `inner_rootpath` and under it,
   yielding `(relpath, cloud_id, is_dir, is_google_file)` for what's under
   it, each folder before its contents. Google's own files (Docs, Sheets,
   shortcuts...: `application/vnd.google-apps.*` but folders) are in it, by
   their names and an extension, as Google Drive for desktop names them on
   disk (`path_name()`: `Budget.gsheet`, `Notes.gdoc`, `Link.glink`). It raises `DriveCacheError` (which `main.py` prints
   and exits with) if there's no such folder, or if names there can't be
   paths: a `/` in a name, or a folder's name shared with another folder or
   file in one folder (also on the way to it): the user renames them in Drive
   and refreshes the cache. `clouddirtree.factory(rootpath)` builds the tree like
   `localdiskdirtree.factory()` does: a `CloudDirTree(rootpath)`, then its
   `update_from_cache()`, which adds them as `DirTree` nodes, and handles
   Drive's "two files, same path" case by suffixing `___DUP__<id>` on
   collision (same-named folders are an error, above). A `CloudDirTree`'s
   `fullpath()` is its path in Drive (`/mein`), and its `displayname()` the
   cloud path (`cloud/mein`), which every screen names it by (the pickers'
   roots and headers, the confirmation, the progress and the report): a
   `DirTree`'s `displayname()` is its `fullpath()`.

Copying and removing: `CloudDirTree` keeps each file's and folder's Drive id
(`_cloud_ids`, by relpath; the root's from `entries()`' first, `''`, entry).
Copying into it (`_copy_files()`, from a local dir) first makes the folders the
files are in that Drive lacks (`_make_folders()`: ids from `generateIds`, then
a batch request per level of folders, up to 100 each; one that fails is made
later by `_folder_id()`, with its files), then uploads the files
(`MediaFileUpload`: in one request under 5 MB, else resumable),
`UPLOAD_THREADS` (4) at a time, each thread with its own `driveapi.service()`.
What Drive says of each upload goes into the tree and the cache on the main
thread, as it ends. Every request is retried by the client on rate limit and
server errors (`execute(num_retries=5)`, with exponential backoff). Ctrl-C
starts no more uploads and waits for the ones under way (Ctrl-C again
doesn't). Drive limits how fast a user makes files (about 2-3 a second), so
more threads wouldn't help. Copying out
of it, into a local dir, downloads (`fetch_file()`, which
`LocalDiskDirTree._copy_file()` calls on the source tree; a Google file is
skipped, since it's not a file to download); removing (`_remove_files()`)
moves files to Drive's trash, so they can be restored: each topmost folder all
of whose files are picked as one (`_whole_folders()`, from the whole tree, so a
folder whose picker showed it fully picked, but that has files the other replica
has too, isn't one), once Drive says it has nothing more in it, or in the
folders in it, than the tree (`_folders_holding_more()`: `files().list` of
what's in 30 folders a query, for a cache that's out of date), and the rest one
by one. A folder Drive has more in is kept, and the folders in it are tried
instead. Trashed as one, a folder is restored as one, and leaves no empty
folders behind. The confirmation says which folders go whole and which Google
files are removed (`removal_notes()`), or which Google files a copy skips
(`copy_notes()`). The
loops around these (progress lines, dry run, Ctrl-C, the report) are
`DirTree`'s `copy_inner_entries_from_dirtree()` and `remove_files()`, shared
with `LocalDiskDirTree`. A file that fails is said in red, and the rest go on.
The same refresh is the main menu's "Refresh cloud/X file list from Google Drive"
(all of the replica) and the file picker's `Ctrl-R` key (the selected folder, or
the folder of the selected file: `CloudDirTree.refresh_from_drive(relpath)`,
which goes up to the closest folder the tree has, e.g. for a dir only the
other replica has), which then rebuilds the tree from the cache.

Each change is added to the cache on disk as it's made (not in a dry run):
a JSON line per file or folder made (`drivecache.add()`, with the fields
Drive returns, `FILE_FIELDS`, as a scan lists them), and a
`{"trashedId": ID}` line per file or folder trashed (`drivecache.trash()`),
which `_parsefile()` drops it for (and with a folder, all that's in it, which
the walk from the root no longer reaches). So the cache stays up to date, and the
next run needn't refresh it. Around each change (an upload's: around all of
them) the replica's folder is marked stale
(`with drivecache.changing(path):`, which unmarks it when the change ends, or
fails cleanly, e.g. an `HttpError`, but not on a Ctrl-C unless the work under
way was `settled` first; `mark_stale(path)`, a line with its path in Drive in a
`files.stale` file next to the cache), and the mark is taken away once
the change is in the cache (`unmark_stale()`), unless it was there before: a
change cut off in the middle (e.g. Ctrl-C during an upload, when Drive may
or may not have the file) leaves it, so the next run's refresh prompt for a
replica at, above or under that folder says the cache may be out of date
there, and a refresh of that folder (or above it) clears the mark
(`mark_fresh(path)`). A marker from before the paths were written is all of
Drive (`/`).

When each folder's list in the cache was last made as Drive has it is kept in
`files.times` (`drivecache.note_updated()`/`updated()`: a refresh of it,
or a change dirdelta made in it, `CloudDirTree._cache_add()`, but not in its
`meta/`), with the copy last uploaded to it (`note_uploaded()`/`uploaded()`:
its modifiedTime, and `updated()` as of then). `drivemeta.py` keeps a Drive
replica's list in it, `meta/files.jsonl` (a header line, `HEADER_KEY`, with the
folder's path and id and My Drive's root id, then the cache's lines under the
folder, `drivecache.under()`, without `meta/`): `drivemeta.kept([(path,
tree)])`, around a sync's menu and an inbox's sort (for its sorted tree),
first `check()`s it (two `files().list` requests: `meta/`, then the file in
it) and, if it's newer than `updated()` and not this cache's own upload,
downloads it into the cache (`replace_under()`) and rebuilds the tree
(`reload_from_cache()`); then an `Uploader` (a thread) uploads it every
`UPLOAD_INTERVAL` (60s) if `updated()` is later than the last upload's, and
`kept()` uploads it once more at the end (not in a dry run). Its errors go to
`picker.ERRORS_LOG`; the last one is said on a screen. The start menu's and the
dashboard's ☁ freshness is the folder's `updated()`, if known
(`choose_replicas.cache_time(path)`).

Logging in to Drive (`token.json`/`credentials.json`, `SCOPES=[drive]`: all of
Drive, to change files too) is `driveapi.service()`, which also makes the
service once per thread (the client's HTTP connection isn't thread-safe), with
one login for all. A saved login without those scopes (e.g. from
when dirdelta only listed files) means logging in again, as does a rejected
refresh. A near-duplicate, unused implementation used to
sit alongside it as `scandrive.py`; it's now archived at
`unused/scandrive.py` (outside any package), not part of the app.

### `dirdiff.py`, `programs.py`
`dirdiff.files_not_in(src_dir, dst_dir, max_depth)` runs `dirdiff -0 SRC DST`,
returning src's files (relative paths) that dst lacks, and find's errors.
It scans both dirs in C++ (~1s for two 119k-file dirs, where building their
Python trees took ~6s). `programs.find(name)` finds treepicker and
dirdiff: this copy's build (`DIRDELTA_PROGRAMS_DIR`, set by `bin/python` and make), next to the running python, `PATH`.

### `differing/`
The files both replicas have at the same path that differ (`docs/plans.md`, plan A): `find(src, dst)`
lists both (`listed('sha1')`: size and known hash of each, a local one by one `find` and one query of
the hash cache) and returns `{relpath: Change(src_size, dst_size, src_mtime, dst_mtime, by)}`, `by`
being `BY_SIZE`, or `BY_CONTENTS` for the same size with both hashes known and different. One
unknown: not counted, but in the result's `uncompared` (a `Changes`, the dict with that list), unless
`find()`'s `compared` (`{relpath: (src_size, dst_size, is_same)}`, kept by the sync menu) settles it
while both sizes are still those. The sync menu's "Compare the files of the same size ..."
(`sync/comparing.py`'s `compare()`, on a progress screen) compares the uncompared ones by
`elsewhere.same_contents()` (two local files side by side, a Drive file by its hash) into `compared`,
then finds them again. And while the local replicas are hashed, `comparing.AsHashed` has the menu's
`shown_as` find them again (only them, `ways.find_differing()`) once more files were hashed and a job
is done, or `REFIND_INTERVAL` (30 s) went by, as long as some are uncompared. Each way's picker
says how many it doesn't show for that (`comparing.unverified_line()`, as `pick_files(footer=...)`,
treepicker's `--footer`, and on the "Nothing to do" screen); the ways share the menu's `compared`
(`Way.compared`), so a way's own diff after an action uses it too; `compared` is
cleared when a replica is rescanned or read anew. `flipped()` is the other way's; `tag()`, `styled_tag()` and `preview_lines()` are what
the pickers show, their mark and color by `newer()` (modification times, within 2 s the same):
`>` blue newer here, `<` red older here, `≠` yellow when the times don't say (`mark()`, `style()`). `sync/ways.py`'s
`find_all()` finds them once per pair, on a thread, with both ways' diffs (`Way.differs`, a future, the second
way's flipped); `InteractiveDirSync` lists them with the missing files (`_listed()`, kept in
`differs`), adds their tags to `shown_as` (once, then with what's sent again) and their previews
before `elsewhere`'s (`_find_previews()`), and leaves them out of what's about the missing ones
(Rename, `elsewhere`'s previews and checks, Ask AI). Copy over one runs inside the destination's
`replacing()` (`DirTree`): `LocalReplica._replace_file()` copies to `.dirdelta-part.NAME` next to
it, moves the old one to the trash (`gio trash`), then renames the copy over it; Drive's
`_upload()` with the file's id does `files.update` with the new media (a new version). Either tells
its listeners remove then add. Copy back (`COPY_BACK`, "Replace it with its version in B") is the
same into src (`_copy_back()`); which were done is what an `_Added` listener heard.

### The sync's views: `sync/view.py`, `sync/viewing.py`, `sync/bothsides.py`

The sync menu has one entry for the differences, Sync (2026-11-21; before, the combined tree and "one kind at a time":
each side's files, and the ones that differ, apart). It shows them in one screen, seen two ways chosen apart
(`view.py`): which files (All, Only in A, Only in B, Differ, Moved) and how they're chosen: Plan, the combined tree
below (each marked ⇒ ⇐, the plan done in one go), or Act, checked and acted on at once: one side's files tree
(`sync/way/`, an `Action`'s) for Only in A, Only in B and Differ, and both sides' files at once (`BothSides`) for All
and Moved, its menu copying each checked file to where it's missing, removing each from where it is, or moving the moved
ones to match, as one plan (`combined/confirming.py`'s confirmation, `doing.do()`). `SyncMenu.sync_view()` (`viewing.py`)
shows a view, and the next: each of the trees has `view.SWITCH_KEY` (Ctrl-B), which ends it asking for another view,
the web page's (`/api/act`'s press with a `view`, kept as the session's `view_request`, `view.requested()`), else the
other mode; the plan's tree and both sides' are shown again after they've done something, while anything still differs.
The page is told the view shown and the scopes there are (`view.show()`, the session's `sync_view`, sent with a tree
that has the switch key) and shows them as the tree's header: Show [the files ▾] and ⇒⇐ Plan | ✓ Act (`renderViewRow()`);
in Plan the dropdown filters the tree there (a folder's mark then marks its files shown alone, and Review plan says how many marked ones are hidden), in Act it asks for that view; an Act side's Only in shows the files missing alone (the ones that differ are Differ's), its moved ones too, counted there. The moved files are found only for the
views that show them (finding them builds both replicas' indexes).

### `sync/combined/` (plan C)
`CombinedSync(replica_a, replica_b, path_a, path_b, only_a, only_b, changes)`, run from the sync menu's
first option (`options.SYNC_ALL`, `SyncMenu._sync_all()`, with each way's `missing` and A's `differs`).
`moved.find()` pairs a file only in A with one only in B whose contents are known to be the same
(`elsewhere`'s `Matcher.compared()`: the hashes known of both, and A's way's `checked`; nothing's read),
one to one (duplicates aren't paired). `plan.groups()` puts each relpath in a group (`only-a`, `only-b`,
`differ`, `moved`: a pair at A's path, B's left out); `plan.allowed()` says which
states each group allows: `to-b` changes B (copying into it needs `replica_ops.can_copy(a, b)`, removing
from it `is_writable(b)`), `to-a` A. The tree is `picker.pick_states()` (treepicker's `--state`,
`--state-mark` per group, `--states FILE`, `--tab`), all skipped at first; its tags are the file's name and
"only in X", or `differing.styled_tag(change, names)`; a differing file's preview, both versions
(`differing.versions_lines()`) and what each arrow does. `plan.plan_of(chosen, grouped)` makes a `Plan` (six
lists: copy_to_b, copy_to_a, replace_b, replace_a, remove_from_a, remove_from_b, and the moves
move_in_b, move_in_a: (relpath, new_relpath)); the confirmation is its
`summary()` with the files, then "Are you sure?" if it removes; No goes back to the tree with the states
(and the selection) kept. `doing.do()` does it on one progress screen: moves (`move_files()`), copies (`copy_in()`),
replacements (`copy_in()` inside `replacing()`), removals (`remove_files()`, a local replica's inside
`trashing()`); the trees catch Ctrl-C themselves (`messages.note_stopped()`), so it checks
`messages.is_stopped()` before each step. What it did live is noted in the log's `Changes`. Then the sync
menu finds the differences again. `a` (an `--expect` key, `pick_states(keys=...)`) asks AI
(`ask_ai.AskAI`): an `aiplan.Task` of every entry (its note: what it is) with two actions, `to-b` and
`to-a` (each checked against `plan.allowed()`), its focus the files under the selection;
`aiplan_screen.ask(review=False)` returns all its steps, which set the entries' states, their reasons
shown in the previews, and a line below the tree says so: the review is the tree itself.

### `sync/way/` (`interactive_dir_sync.py` and its mixins)
`InteractiveDirSync(src, dst)`. Its diff (`_missing()`): for two local dirs,
`dirdiff`, run anew for each action (so the dirs' own trees are never
scanned: `dirsync_main` makes them empty, and there's no stale scan), with a
warning screen if couldn't read everything; with a cloud replica, the
trees' `get_unknown_entries_in_given_dirtree()`. Either way it's a list of
relpaths: no Python tree is built of the missing files (for 111k of them that
took ~2.5s; the picker now opens 0.2s after the diff).
- `browse()`, a loop until the user quits the picker: diff →
  `picker.pick_files(src, missing)` (with `--print-selection`, so it returns a
  `picker.Picked`: the key, the selection and the picks) → Enter with picks:
  `_act()`, the action menu (`pick_option`, `NOTHING` first so it's
  selected): Copy to dst, Remove from src, Rename in dst (move dst's match to
  the picked file's path) or in src (the file to the match's path), each
  greyed out (a `picker.Disabled`, saying why) when it can't be done: Copy
  into a read-only dir or within Drive (`can_copy()`), Remove or Rename in a
  read-only one (`is_writable()`), Rename for picks with no sure match
  (`elsewhere.sure_matches()`; a Google file or a `___DUP__` one can't be
  moved, `cant_move()`); then what the picker's keys do on the selection, so
  each is in the menu too: Open (`opening.Opener`, the picked files, as
  `Ctrl-X`, a `--notify` key, does: see `inbox.py` above), and with a cloud replica Read
  anew from Drive (`Ctrl-R`'s: `_act()` returns `REFRESH_KEY`, and `browse()`
  does what the key does) → its confirmation (`pick_option(['No', 'Yes'])`, No
  first; a removal a second time, "Are you sure?", `[No, CONFIRM_SURE]`) → act
  (on the progress screen) → back to the picker where it was (the selection,
  or the closest dir still shown, `_shown()`), the diff found again after a
  live change, the files done unpicked and the rest still picked. Nothing, No
  or quitting a menu goes back with the same picks. After an action the
  replicas' `elsewhere.Index`es are updated rather than rebuilt: a copied file
  added to dst's (`has_file()` says which were), a removed one dropped from
  src's, a moved one moved; the Drive cache is updated by the tree itself (a
  line per upload, trash and move). `has_changed` says whether anything did
  change (a live action, or a refresh), for the main menu. With a replica
  that's Drive's, the file picker's `Ctrl-R` (`REFRESH_KEY`, `pick_files(keys='\x12')`)
  reads the selected folder anew from Drive, in each of the two that's
  Drive's (`refresh_replica(replica, relpath)`), drops its `Index` (built
  again when next needed), diffs them again (the trees as they are, not the
  background future), and shows the picker again on the same node; with
  nothing missing any more, it says so and ends. Beside the picker, a column
  shows where dst has files of the selected file's name
  (`pick_files(previews=elsewhere.find_previews...)`, found each time the
  picker opens, on another thread while it's shown, from dst's `Index`),
  in case it was moved rather than being missing. `FileEntry`s are made for
  the picked files only (`_file_entry()`), and passed to
  `_copy(files)`/`_remove(files)`; Rename calls the replica's `move_files()`
  (`os.rename` locally, removing the dirs left empty; in Drive, one
  `files().update` with the new name and `addParents`/`removeParents`, which
  keeps the file's id, then the folders left empty trashed, `_moved()`, once
  Drive says they hold nothing more). A dir all of whose files move into
  one other dir at the same relative paths, where nothing is yet, moves as
  one (`dir_moves()`, `_move_dir()`: one `os.rename`, or one
  `files().update` of the folder), as the confirmation says.
- `_copy()` rebuilds a `DirTree` from just the selected `FileEntry`s via
  `dirtree.DirTree.from_file_entries` (previously
  miscalled as a `DirTree` classmethod — fixed, known-issues.md #3), then
  calls `dst.copy_inner_entries_from_dirtree(...)` — which is a dry run
  unless `DRYRUN=0` (see `localdiskdirtree.py` above).
- `_remove()` calls `src.remove_files(...)` (see `localdiskdirtree.py`
  above), which, unless it's a dry run, deletes the selected files and drops
  them from the in-memory `src` tree so the next diff doesn't list them
  again. (The `TypeError` from mixing `{}` placeholders with `%` that used
  to crash it is fixed, known-issues.md #16.)

### `sync/dirsync_main.py` (with `ways.py`, `options.py`) / `dirpick_main.py`
Before the menu, `run()` reads each replica's log (`replicalog.note_seen()`, `replicalog.read()`: its
`last_update.txt`, a Drive one downloaded through `downloads.get()`) and notes
it in `replicas.json` (`Replicas.note_seen()`, by `replicalog.identity()`: a local
replica's filesystem UUID, `mounts.current_mount()`, and its path in it; a Drive
one's My Drive root id, `drivecache.root_id()`, and its path). The ways note
what they change live in a `replicalog.Changes` (`InteractiveDirSync(changes=...)`:
copied, removed, moved, added up per replica), and after going back,
`log_entries.offer_entries()` notes when each changed replica was (`note_changed()`). Since 2026-11-21 no entry
is offered for its `last_update.txt` (what a sync changed is in the replica's own history, `synchistory.py`):
the logs are only read. The sync menu notes what each way found as soon as it's found (`note_compared()`, from
its `shown_as()`), and a pair compared before a replica changed shows as not known any more (the web's pair row). `replicalog.parse()`/`last_entry()` read the log's format
(`DD.MM.YYYY - text`, its continuation lines after it; what it can't parse is
kept as text). `choose_replicas` shows each pair's paths with when they were
last updated (`pair_label(known=...)`), and the "Replicas dashboard"
(`hashes_screen.dashboard(other_paths=known_paths())`): each one's last entry,
last sync and change (`known_lines()`), whether its disk is connected
(`replicalog.is_disk_connected()`), and its hashes.

Thin wiring: for two local dirs, make their `LocalDiskDirTree`s without
scanning them (each action diffs them with dirdiff, see below); else build
both `DirTree`s, warn (`scan_errors_warning`, shown with
`messages.show()`) about each local one whose scan couldn't read everything,
since its diff may then be wrong,
present a top-level menu (`_sync`: a loop of `picker.pick_option()` over
`_Action`s, each way's "Files in A, not in B", an `InteractiveDirSync(src,
dst, missing, src_index, dst_index)`'s `browse()`, until "Back to the start
menu" or `q`: a sync never quits dirdelta, and one given two paths shows the start
menu after it too). Each
replica's `elsewhere.Index` (its files by name) is made here once and shared
by both ways' screens, so it's listed once and kept up to date as they act.
Before the menu, a "Read-only" screen (`messages.show()`) says which replicas
are read-only (`interactive_dir_sync.is_writable`: a cloud replica, or a
`LocalDiskDirTree` with write permission, so not one on a read-only mount)
and why. Each way's diff (`interactive_dir_sync.find_missing()`: dirdiff for
two local dirs, else the trees as they are, so a cloud tree is never scanned
again) is found once, on a daemon thread (`_Way.find_missing()`, a
`concurrent.futures.Future`), as the menu opens: while it's being found the
option is shown as "(loading...)", with the dots moving, then with how many
files it has (`pick_option(shown_as=...)`, which sends treepicker the changes
through `--updates`); with none, it can't be picked, and is shown greyed out
saying why ("none, B has them all", a `picker.Disabled`). Choosing an option
waits for both ways (an action may change what the other is diffing), and
after a screen that changed the files (`InteractiveDirSync.has_changed`: a
live action, or a refresh in its picker) both are found again. Each cloud
replica also gets "Refresh cloud/X file list from Google Drive", for when Drive changed
since the cache was made: `interactive_dir_sync.refresh_replica()`, which runs
`CloudDirTree.refresh_from_drive()` (see `clouddirtree.py` above), and says on
a screen if it fails (an `HttpError`, an `OSError` such as no network, a
`DriveCacheError`, or Ctrl-C), else it drops that replica's `Index` and both
ways are found again. Given a `Replicas` (as `run` does), the menu also has
"Add to favorites" (or "Remove from favorites") before Back, which saves the
change.
`dirpick_main.run` returns the picked path: for a local dir it lets
treepicker scan the dir itself (`picker.pick_under_dir`, much faster than
building a `DirTree`, ~3s for 119k files); for a cloud path it builds the
`CloudDirTree` and uses `picker.pick_from_tree`. `main.py` then prints the
path, or `os.execvp`s the `-x` program on it.

### `messages.py`
`print_line(line, color=None)`: prints dirdelta's messages (scanning,
copying, removing...) as plain lines, optionally colored with `termcolor`,
encoding with `surrogateescape` so file names that aren't UTF-8 print as
they are. A picker covers what was printed before it, so what's to be read
goes on a screen that waits for Enter: `show(title, lines)` for messages
(the scan warnings, "Nothing to copy"), and `progress_screen(title)` for
actions. `progress_screen(title)` (a context manager) runs an action on the whole
screen, on a terminal, laid out as the pickers are: the title alone on the top
line, a scroll region (`ESC[2;H-2r`) for the lines under it, and at the bottom
a status bar (the mode's label, then Working/Done/Stopped: `_bottom()`) and a
keys row (`Ctrl-C stop`, then `Enter continue`; `ask()`'s `Enter done`,
`Ctrl-C back`). It catches Ctrl-C, and at the end waits for Enter. Actions that catch Ctrl-C to say
how far they got (copying, removing) call `note_stopped()`. Without a
terminal it only prints.

### `dryrun.py`
`DRYRUN` (true unless `DRYRUN=0` is set), read at each use, and `label()`:
("DRY RUN", "green") or ("LIVE", "red"), which `picker.py` passes to every
treepicker run (`--label`, `--label-color`: at the start of its bottom line)
and `interactive_dir_sync.py` to the progress screen (its status bar).
Copy's and Remove's file picker and confirmation add their own label after
it (`InteractiveDirSync.LABELS`: COPY in blue, REMOVE in magenta).

### `matching/elsewhere/`, `util/exif/`
`Index(replica)`: a replica's files by name (`{name: {relpath: size}}`, the
names in each dir, the big ones by size, `RENAMED_MIN_SIZE`, and those whose
hashes are known without reading them, by hash: Drive's, once built, and a
local replica's hashing job's, which come as they're hashed: `_take_hashes()`
subscribes to the job once there's one, `take_new()` says which came,
`hash_coverage()` how much of it has them), built once
from its `files_by_name(progress)` and then kept up to date by `add()`,
`remove()` and `move()` as files are copied, removed and moved (or dropped
with `invalidate()` after a refresh); it also keeps the dates taken and the
contents' hashes worked out. The files by name come from: a `DirTree`'s
nodes, a `CloudDirTree`'s nodes with the cache's sizes (a same-named file's
`___DUP__` relpath under its real name), and a `LocalDiskDirTree`'s one
`find -type f -printf '%s %P'` of the dir (its tree may not be scanned: see
dirdiff), read as it goes; each calls `progress(count)` now and then.

A missing file's candidates (`_Matcher.matches()`) are the index's files of
its name, for a big file, all of its size with other names, and once its
contents are compared, or its hash is known without reading it (`known_same()`,
with the src's `Index`: its job's hashes or Drive's), the ones the index has by
its hash (any name and size); ranked (`_unlikeliness()`) by: the same contents, the same name, the
same size, the same date taken, the most of its siblings in the candidate's
dir (a few of its dir's missing files, `SIBLINGS_TRIED`, looked up once per
pair of dirs), the same modification time (within `SAME_TIME`), then the
closest size. Once compared, one with the same contents drops the others, and
one of another name with other contents is dropped. `sure_match()`: of the
ones with the same contents, the only one (or the one with the most
siblings); else the only one of the same name and size whose contents weren't
found to be other (and the same date taken). Its preview line is
highlighted (`SURELY_MOVED`, `SURELY_RENAMED`: `picker.highlighted()`).

`find_previews(relpaths, src, index, send, checked)`, run by
`picker.pick_files()` on a thread of its own while the picker is shown, builds
the index if it isn't, then sends each missing file's preview (`_preview()`:
its size, date taken and modification time, then its candidates of its name,
then "Of its size, another name", each with its dir, size, date, time ("the
same", "newer", "older"), siblings found and contents), every `SEND_INTERVAL`
(0.1s), with how far it's got as the text of the files not done yet ("Listed N
of its files", then "Matched X of Y files"). `send()` raises
`picker.PickerClosed` once the picker is gone, which stops it (and the `find`).
`check_contents()` runs too, on another thread (`pick_files(on_selection=...)`,
fed by treepicker's `--selection`): for the selected file, once the index is
built, it sends its preview at once, then compares its contents with its
same-sized candidates' and looks its hash up in the index if it has hashes
(`_check()`, `_same_contents()`: two local files read
side by side up to where they differ, no hash; with a Drive file, the fastest
hash Drive has for it, SHA-1 else SHA-256, worked out for the local one),
stopped when the selection moves on, notes the results in the way's `checked`
(`{relpath: {candidate: whether the same}}`, kept by `dirsync_main._Way`,
cleared by a refresh) and sends the preview again. Each file is compared once.
Rename uses `may_be_elsewhere()` (sure, or with candidates to compare) for its
menu count, then `check_all()` (on a progress screen, Ctrl-C stops it) for
the picked files not compared yet, then `sure_matches()`.

Dates taken are the replicas' `date_taken()`: Drive's
`imageMediaMetadata.time`, or a local photo's EXIF `DateTimeOriginal`
(`exif.date_taken()`: a JPEG's header up to its EXIF segment, a HEIF
file's EXIF item, found through its `meta` box's `iinf` and `iloc`, a
TIFF-based raw's start, a Canon CR3's `CMT2` (then `CMT1`) box in its `moov`
box's Canon `uuid` box, or a Fujifilm RAF's embedded JPEG), read
only for files with candidates. Modification times are `modified_time()`:
`lstat` locally, Drive's `modifiedTime`; copies keep them (`shutil.copy2`,
`os.utime` after a download, `modifiedTime` in an upload's body).

### `ui/picker/`
Runs `treepicker` (from github.com/eliranle6/treepicker; found by
`programs.find()`) as a subprocess for each pick, fzf-style: treepicker
draws on `/dev/tty`, reads its input on stdin and prints what was picked on
stdout, all `\0`-separated (`-0`). Exit code 1 means the user quit (→
`None`); others raise `PickerError`. See `docs/treepicker-integration.md`.
- `pick_from_tree(tree, header, dirs_only, root_name)`: picks one node of a `DirTree` (cloud
  picker mode, the cloud diff view). Sends its node ids (relative paths,
  like treepicker's; the root, `''`, is treepicker's `.`), each after its type
  (`--typed`: `f sub/x`, `d sub`), each dir before its contents, siblings
  sorted by tag; maps the picked path back to the node's entry (`.` is the
  root).
- `pick_files(rootpath, relpaths, header, picked, ...)`: picks several of a
  list of files (`-m`), sent as `f sub/x` lines only: treepicker adds their
  dirs. Returns a `Picked`: the key that ended it ('' for Enter), the
  selection (`--print-selection`) and the picked files' relpaths (treepicker
  also prints the dirs whose files are all picked; those are dropped). `picked` start picked
  (`--picked FILE`). `previews(send)`, called on a thread of its own while
  the picker is shown, sends what to show in a column beside the tree for the
  selected node (`--preview FD`, a pipe): `send(found, default)`. The input
  goes to treepicker from a temp file, not written by `communicate()`, so a
  busy thread holding the GIL doesn't slow treepicker's start; `_run()` waits
  for the threads before returning. `images(relpath, max_width, max_height)`, on a thread of its own,
  makes the picture of the node the selection stays on (`IMAGE_DELAY`), once (`MAX_IMAGES_SENT`), sent
  through the same pipe (`\x03PATH\tW H RRGGBB...`): treepicker scales it to the rows the column's
  text leaves, and draws it with half blocks in 256 colors (see `images.py`).
- `pick_under_dir(dirpath, max_depth, dirs_only, lazy, header)`:
  `treepicker [--max-depth N] [--dirs-only] [--lazy] DIR`.
- `pick_option(options, header)`: `treepicker --list`, for menus.
Names are passed as bytes with `surrogateescape`, so non-UTF-8 file names
round-trip. Tests (`tests/test_picker.py`) run a fake treepicker script.

### `images.py`
The selected file's picture, below the preview column's text in the sync's and the inbox's file
pickers (`images.of_replica()`, their `pick_files(images=...)`): a local image by Pillow (the thumbnail a photo carries in its EXIF, when it's as big as the box needs and of
the photo's shape, `exif_thumbnail()`: nothing decoded, only the file's start read, e.g. a Pixel's 510x384, which
fits the import page's 360px thumbnails of portrait photos; else decoded at a fraction of its size with `draft()`;
turned by its EXIF orientation, transparency on black), a PDF's
first page by `pdftoppm`, a local video's frame by `ffmpeg` (a second in, seeking to it without
decoding up to it, else its first, for a shorter one; whatever the video's size, as it's not read
whole; `VIDEO_TIMEOUT`), a Drive file's thumbnail (`CloudDirTree.thumbnail()`: its `thumbnailLink`,
asked for at the size wanted, got with the login by `driveapi.get_url()`). As big as the whole
screen can show (`picker._image_box()`: the terminal's width and twice its rows, for treepicker's `z`,
which shows it on the whole screen; it's made smaller for the column there), sent as hex RGB.
Half blocks rather than a terminal graphics protocol (sixel, kitty's): they're characters curses
draws like the rest, so the picture never covers the tree, the side tree or the bottom lines, and
goes with them on a redraw or resize; and every 256-color terminal shows them. No Pillow: no pictures.
A portrait one goes beside the text, on the column's right half; a landscape one below it. `i`
switches them off and on (`picker._Images.toggle()`), kept in `~/.config/dirdelta/settings.json`
(`settings.py`).

## The web version: `web/`, `phoneimport/`

`dirdelta --serve` (`make serve`, or `make service` for a systemd user service) runs the daemon: an HTTP
server on the local network (port 8765, `~/.config/dirdelta/web.json` keeping the port and the key that
every link carries, then a cookie), and a watcher.

- The flows aren't rewritten for it: `ui/frontend.py`'s `current` is the daemon's `Session`, and then
  `Command.run()` (`ui/picker/command.py`) hands treepicker's command (its arguments, its items, and its
  pipes' fds) to `session.run_picker()` instead of running the program, and `messages` hands its screens
  to the session. `web/picker/` reads the same arguments (`spec.py`) and pipes (`pipes.py`: --updates,
  --preview, --selection, --notify-fd, --side-select) and prints what treepicker would, so every picker
  (menus, file pickers, the combined tree's states and tabs, a dir's lazy listing, the side tree) and
  every thread beside it (counts coming in, previews, pictures, AI's suggestions) work unchanged. The
  server keeps each picker's selection, picks and states, so the laptop's browser and a phone's show the
  same screen. Stop raises KeyboardInterrupt in the flow's thread, as Ctrl-C does.
- The pages, each with the same three tabs (`markup.js`'s tabBar(), 2026-11-18), one for each kind of thing a
  user has, with its action: a user's replicas are copies of their one tree (any two a pair, synced), and
  their inboxes are where new files come in (sorted into that tree: into any replica, then synced to the
  others). See `known/replica_lists.py`: the replicas and inboxes added, or used by a sync or a sort.
  Home (`/`, `home.js`): the whole picture: tiles with icons, two to a row, the replicas' left and the inboxes' right, each
  leading to its tab, in three sections: How up to date (the replicas in step (a guess: of
  the files either replica of a pair had when it was last compared, the share both had, over every pair
  compared, by files; how many files were apart if a pair's totals weren't noted), and the share of the
  inboxes' files sorted; the last sync (of the replica synced longest ago: each replica's last, its pairs'
  latest), and the last sort (an import's choices last saved)); Available now (the replicas there, and the inboxes
  there of each kind); Indexing (the hashing and Drive's oldest list, "Reading now" while `freshening.py` reads one, each with its progress bar). Progress bars are one thick, high-contrast `.meter` (app.css), always shown, 0% too, with the share beside it (`bar()`, markup.js): an inbox's sorting, a replica's hashing or its Drive list's reading (refresh_cache()'s on_progress, `freshening.reading()`). An age is
  green within 2 days, yellow within 30, red after (each pair's sync status, which replicas are plugged in, and
  the inboxes are on their own tabs). Replicas (`/replicas`, the same
  script; `/sync`, the old tab's address, too), in two parts, each a block of its own in a color of its own
  with a jump to each on top (`kindJump()`, `kindBlock()`, laid out by `kindParts()` in `markup.js`; or as sub-tabs (the top bar's menu's Layout chooses for this browser: `layout()`, in its localStorage): one part shown at a time, the one a link's # names first, kept across the page's redraws; by default a rounded row, the one shown tinted and underlined in its color, its part a box under it; or folder tabs, the one shown joined to its part in one solid outline of its color, the others level with it, outlined dashed in their own color), each jump with a status dot (green, yellow, red: on Inboxes, all sorted, files left to sort, none there and nothing to sort, `inboxesTone()`; on Replicas, all in step or not, or a pair branched or none; all there, some, none): Sync status (cyan,
  first: what's done here) and Replicas (indigo). "+ Add a replica" (`web/adding.py`), each replica's card
  (icon, disk, how many files and their size: a local one's as its hashing listed them, a Drive one's as its list has them,
  `drivecache.totals_under()`, worked out again once the cache changed; status chips: mounted, synced, hashed (all but N media files, when they're left out), its list read; log entry; hashing to start (all its files, or all but the media files: `/api/home/hash`'s media) or pause, and while it hashes its media files left out or added back (`only_media`);
  Forget), every pair's sync status (`syncstate`'s mark, ≡ » « ≠ ?; how much was in
  step, the files both had of all either had, by the totals a sync notes with its comparison since
  2026-11-18 (a local replica's from its hashing's listing since 2026-11-21: before, none were noted, and totals that can't be are taken as not known); and how stale that is: when it was compared, and which replica changed since) with Sync
  (`daemon.flow()`, `main.run_pair()`; while a run goes on, one at a time, the pair it's syncing says "Sync in progress" with "Go back to ongoing sync", and any other pair's button opens what runs: `Session.what`, what was asked to start it, `isSyncing()`); Home has it on top too, so it's not missed: "Sync in progress" (or a sort's, the start menu's), the pair or inbox, where it is and whether it waits for the user (the screen's title, a picker's question; `home._is_waiting()`), the whole of it a link back (`runningBanner()`), and the Last sync tile says "Syncing now", and the start menu
  for any other two folders. Inboxes (`/inboxes`, `import.js`; `/import` and `/unsorted`, the old tabs'
  addresses, too): its two kinds each in a block of its own, in a color of its own, with a jump to each on
  top (so neither is missed): Unsorted folders (the user's inboxes, "+ Add an unsorted folder") and
  Phones' photos (the phones plugged in, and any other source an import of theirs has: a phone
  unplugged); a card for each inbox, each with its sorting's progress (files sorted, or in a replica already, by contents or by name and size only, as last checked: kept in the import's `where.json`, `store.Import.remember_where()`, so it's known with the phone unplugged; checked again in the background when due as the pages list the inboxes, `state.note_where()`; JS `importTally()`),
  the replica it's sorted into (the one its import has, else the likeliest: `checks.destinations()`; a
  choice only if there are several), "Sort photos" (its import, below) and, for a folder, "Sort all
  files" (the sort's own screens: `main.run_sort()`), and Forget. The running flow's page (`/run`)
  is under its tab (a sync's Replicas', a sort's Inboxes': `Session.tab`), which has a pulsing dot while
  it runs, and "Running" in the top bar leads there. The
  Running page (`web/static/app.js`) polls `/api/state` (a long poll: each change is numbered) and draws
  (checked and selected told apart by color, everywhere they show: checked green, its checkbox and a tint, selected blue,
  its row and the details' "Selected:" header; what an action acts on named in its color, "Choose what to do with [✓ 2 checked]",
  `targetChip()`, off with nothing checked ("Check files first": the terminal's Enter takes the selection then, not the web's), with "✕ Uncheck all" while files are checked; and checking a row selects it too)
  (the selection's details maximized, ⤢ in their header: filling the screen under the top bar, as the selection moves, until
  ⤡ or Esc, `maximizePreview()`)
  (on a wide screen the two trees side by side, as wide as each other, and the selection's details, its preview with a diff or
  the AI's suggestion, in the bottom bar right of the buttons, `placePreview()`; on a phone under the tree)
  (its trees, the picker's and the side's, with branch lines as treepicker's: │ ├ └, `visibleRows()`'s guides; each opened
  at first as treepicker's, a level at a time while the next one fits the tree's height, `openToFit()`, and down to the selection;
  the side tree's folders opened and closed by their ▸ ▾ too, its files listed, and opened to what it follows: what the flow
  thinks the selection on the left matches there, e.g. a file that differs' other version)
  (each screen at an address of its own, `/run#screen=N`, a picker a step of the browser's history, whose Back (a phone's back
  gesture) is the screen's own, q, and so is the page's Back button, `goBack()`: the flow then shows what came before, e.g. the
  file picker again from its action menu, which is shown as a panel over the tree it's about, dimmed under it (a menu right after
  a tree, and those after it, `showPanel()`; a tap outside it is Back; the flow's the same, only drawn so), the page kept a second
  between two screens rather than flashing the running page, and the poll waiting a moment for the next screen rather than answering
  there's none (`NEXT_SCREEN_WAIT`: a round trip less, slow on a phone's Wi-Fi), the menu's panel shown at the tap, "Opening...",
  filled once it comes (`openingPanel()`); and what the tab showed of a screen, its open folders, tab, search and scroll, kept in
  its sessionStorage as it's left, by what the screen is: a refresh, or coming back to it, finds it as it was, `keepView()`)
  a menu as a list, a tree with checkboxes or state marks, the preview column (pictures from
  treepicker's pixels), the keys as buttons (named by the keys row; no ? help in the web version: its users know the tool) in sections: Back, the main action (Enter's hint and what it's on: "Choose what to do with food.txt") and ?; what acts on the selection ("On food.txt"); on the side tree's ("In Cloud(...)"); and Misc, the picker's own keys (`GENERAL_KEYS`: the pictures); no buttons for the menu (`:`, which lists the selection's keys, as the buttons do) and the replicas dashboard (`#`, the Replicas tab's): `NO_BUTTON_KEYS`; and some only where they do something, `KEY_APPLIES`: Explore a zip on a .zip. A sync's file tree has no buttons for its selection in the browser: Enter's menu (a panel over the tree, its options with icons, `actionIcon()`, and each with its key on its right, pressed to choose it: the flow's own, a, cc, e, Ctrl-R, else as the sync's screens have them, > and < as the combined tree's, d, m and M, Esc, Ctrl-X, else 1-9, `optionKeys()`; ▾ beside the main button shows its actions as buttons under it, remembered, each choosing its option at once by its key, the menu not shown, `quickActions()`) has all of it, Rename it... too (as cc), and See what changed outside dirdelta for two local replicas (as Ctrl-R); a diff's views are buttons in its title (`diffToggle()`: versions.title_line(), every view, the one shown in brackets); labels whole, wrapped; the key names hidden on a touch screen; where a pointer can hover, what can be clicked changes its background as it's hovered (rows, their ▸ ▾, marks, checkboxes, buttons, tabs, photos, Home's tiles: app.css's `(hover: hover)`); a tap's check or mark shown at once, before the server says it (`checkNow()`, `markNow()`: the rows it touches drawn again, then it's sent), Shift checking every one between it and the one checked before (in the tree and the grid), and the server's own changes drawn on the rows they touch alone unless the tree's shape changed (`patchTree()`); a menu's options in the color of what they do (copy green, remove red, replace yellow, move and rename cyan, the AI's and merge magenta: `ACTION_TONES`); a tree that can read its files anew (Ctrl-R) with ⟳ beside its search; dark-mode extensions (Dark Reader) told to leave the pages' own dark theme be (`darkreader-lock`); the bar as tall as what's on it, at most a quarter of the screen (24vh, 28vh beside the details: `--bar-h`), that most set by dragging its top edge, kept in the browser's localStorage, a double-click putting it back (`barHandle()`); on a phone in steps instead, by ︾ ︽ at the end of its main action's row (`placeSteps()`), each off where no step its way changes anything, and a step that would show nothing new skipped (`barLevels()`): gone (a floating ︽ in the corner brings it back), only ︾ ︽, its first row (the main action), its first two (and what acts on the selection), three (and the selection's details, a row of it on a phone, at most 40% of the screen, rather than under the tree), all of it with the status line (`setBarLevel()`, kept too); the status line (a picker's, the hashing's) under everything in it, each replica's part on a line of its own if they don't fit, and on a phone without the files' counts (63% hashed, dots while it goes on: `shortStatus()`); a tree without a side tree as wide as the page; on a phone a tree as wide as its longest name, up to 1000px, scrolled sideways in its box (each name on one row); and the combined tree (`sync/combined/`) with its two replicas said by the flow (`frontend.show_replicas()`, sent with the screen with their looks: `api.replicas_shown()`): above it A and B, each with its icon in its color (and so in the breadcrumbs and the tree's root, `pairTitle()`) (neither colored, or both alike, A blue and B orange), between them the ways files go (⇒ into B, ⇐ into A, each with how many are marked so), and what ⇒ and ⇐ do (⇒ changes B to match A, ⇐ A; not on a phone), the plan so far in those arrows' counts, all of it in words as their tooltip (Copy 2 files to B · Remove 1 file from A, `renderPlan()`: no row of its own); each file's badge where it is (A's icon only, B's, ≠ differ, ↔ moved, `groupBadge()`, rather than the grey "only in" after its name), what its arrow will do on its right (Copy to B, Remove from A, Replace in B, Move in A: `plannedChip()`), a folder's in short; the state buttons in one short row, first in the bottom bar's part about the selection, under its name (· Leave, ⇒ B, ⇐ A, each B or A edged in its color, all of what it does in its tooltip: ⇒ Copy to B; on a folder, Make B like A: copy 3 · remove 4: `markRow()`, `stateButtonLabel()`), fitting a 360px phone, the rest of its keys (the AI's, the diff, the pictures) under ▾, as a files tree's; a mark's tap selecting its row too; Enter's button Review plan (n), off with nothing marked, and under it the plan so far, each kind counted by the replica it changes, in its color (Plan: copy 364 to B · remove 31 from B, `planLine()`), with Fill the plan ▾: the usual plans of the files shown (Show: filters them) in one go, each saying how many files it marks (`planPresets()`, `fillMenu()`): Copy what's missing, both ways (nothing removed; moved pairs and files that differ left as they are), Remove the files only in A (or B), Make B exactly like A (or A like B), Clear the plan; its menu opening in the bar, under the counts, shown at once as a mark is; its head (the pair; its tabs as a dropdown beside the search, Show: All (13), Only in A (8)...: `renderTabs()`) kept in sight as the tree scrolls, on a phone the dropdown and a 🔍 (the search a row under them while it's wanted), then the tree's root as the tree's first row, its frame and all, kept in sight (`rootRow()`: its mark, for all the files, the pair with their icons, the ways between them; the tree's own root row hidden, the tree joined under it), and less space all around the tree there (the top bar, its tabs and breadcrumbs, the tree's rows 32px); on a phone the plan's verbs short (cp, rm, mv); its Back keeping the marks (the tree's Ctrl-Q, `keys_help.BACK_KEY`: q quits without them; `quitScreen()`), kept by the sync menu until the plan's done (`SyncMenu.combined_chosen`), and once it's done the tree shown again while anything still differs; a moved file's preview its path in each and how A's differs from B's, word by word (`moved.path_diff()`: [-old/-]{+docs/+}moved.txt); the confirmation Apply these N changes? (Apply red when live), and a Done line after them; and the selected file's picture (`CombinedSync._pictures()`: from the replica that has it),; a folder of photos (at least 4, most of its files) with ▦ N photos on its row, in any tree whose files have pictures (the picker's images, handed to its screen, `PickerScreen.picture()`: a JPEG at the size asked, `/api/picture`, the last 300 kept, 3 made at once), opening them side by side over the page (`renderGrid()`): each tile marked as the tree marks it (its mark and what it'll do, or its check), a tap the next mark or a check, all of them at once from its head (Check all, Uncheck all; All ⇒, All ⇐, All ·), ⤢ the photo whole; the folder's button Grid · N photos; its pictures loaded 3 at a time, the ones near the screen first (`loadGridPictures()`: a browser's few connections to the server free for a tap's mark, sent before the selection); the details showing the photo's thumbnail while it's open, not a picture made anew; what's done there is the tree's own, and
  messages screens.
- The user's phones (2026-11-21): kept in replicas.json (`Replicas.phones`: {its id, its USB link's name, which has its
  serial (`sources.phone_id()`): {'name'}}), each a card on the Inboxes page whether it's plugged in or not (Edit name…,
  Remove…, not while an import of it is kept); a phone plugged in that isn't one of theirs a card of its own, dashed in
  yellow ("New phone: SAMSUNG Android", Not one of yours yet), its name to give it and Add this phone, and it isn't
  imported from until it's added (`/api/phones/add`, `/api/phones/remove`; `importing.inboxes()`'s kind `newphone`);
  a file from before has the phones its imports were from, once.
- The Inboxes page's two kinds (Unsorted folders, blue; Phones' photos, magenta) are two boxes, both shown, side by side where there's room (`.kindboxes`), each with its status dot and what's there under its title: no sub-tabs, whatever the Layout (2026-12-05).
- The Inboxes page and an import, redone 2026-11-21: an unsorted folder (on a disk or in Drive) is sorted with the
  file sort (Sort files: any kind of file, the sort's own screens with Claude's suggestions; an earlier photo import of
  it still opened from its card; how far it is, a bar: the files its sorts took out of it, counted as each sort starts and
  ends, `Replicas.inbox_counts`, of those and the ones it has now, `importing._sorting()`), a phone imported from (Import photos); each into the main replica by default
  (`checks.destinations()`: the main one first), another chosen in Into. An import is compared with the replica it goes
  into alone (`checks.Check`: `known.Known([dest])`), and is one screen (`import.js`'s `renderImport()`): its head (from,
  Into, which opens another import, how many are new, ready to move, already in the replica (hidden; Show them all),
  moved, skipped; what's being done: listing, copying the new ones, checking again; files given a folder that the replica
  has already, said, with Skip them), the sticky meter of the new ones decided and the selection's bar, then the files
  in their groups (`sources.group_of()`: a phone's camera's, DCIM; WhatsApp's images; its videos; a folder's all one),
  one shown at a time, chosen in tabs in the sticky bar (each with how many are new; in the address, #group=KEY), its
  days drawn 15 at a time, more as the end of them is scrolled to; a group's tab shows what's left to decide alone (all of it
  on asking), each day with a toggle selecting all of it (☐ Select all 12 / ☑ All 12 selected); Ready to move, a tab of
  the files given a folder, by folder, each a row opened to its files (Undo all; for those selected Back to undecided,
  Change folder…, Skip them); Already in REPLICA, a tab of the files the replica has (or that were moved into it), each
  marked strong (✓ the same contents) or weak (≈ the same name and size only; Compare their contents copies and hashes
  them), selected all of either at once, and removed from the source (`removing.py`, `/api/import/remove`: the phone's
  through gvfs, a folder's, a Drive inbox's to its trash; only the files the replica has, asked twice, a dry run saying
  what it would do; each removed one dropped from the source's pool);
  a phone's or a folder's files are copied into the replica (Copy N into REPLICA; the source keeps its own, removed from it
  in Already in REPLICA, which the head links to), a Drive inbox's moved; what's going on (copying the new ones here,
  copying or moving into the replica, removing) a bar each in the head, with its percentage and what it said at most 10
  lines high, scrolled to its end (`progress()`);
  reviewed 2026-11-22 (an agent's UX review, its points done): the tabs with icons (camera, chat, video; Ready's copy, Already's
  check), their counts alone (✓ once all is decided), the open one alone titled on a phone; one line of progress (N left, the
  bar, %, the day shown, Next ›) with View (`viewButton()`: tiles S/M/L, captions off/name/all, by day or by month, oldest or
  newest first, Show the decided ones too; kept in localStorage); days named short (Wed 4 Mar), each with a ☐ N toggle, the
  suggested folders as chips (its last two parts, the whole in the tooltip) and Other folder… (the folder dialog, the
  suggestions on top, the search focused, Put them in X); a tile's ✓ once selected, Shift selecting a range, ⤢ seeing it
  whole (`openViewer()`: ← → Space Escape), its caption ✓ or ≈ as its badge; a choice shown at once (`choose()`), told the
  server after; Copy green, said at once as it's pressed; a job done titled by what it did (✓ Copied 6 into Laptop), with ✕,
  and while it goes on in the footer (Copying 3 of 6…); removing weak matches offers Check contents first; Escape clears the
  selection, Enter chooses its folder; End this import asked in a dialog; a poll redraws the photos only if anything about them
  changed (`filesSignature()`), else the head and the footer alone,
  each with how many are new and the folders suggested for all of it (`Suggester.suggest_group()`: where the replica
  keeps WhatsApp's images, or videos, by their names), then by day (the day's suggestions, as before); End this import
  at the bottom. A tap selects a photo at once (its mark and the selection's row alone drawn again, the row as tall as
  its bar at any width); the selection's bar has Choose folder… (a dialog of the replica's folders, browsed or searched,
  the recent ones on top, a new one made), the folders files were last put in (the replica's recent dirs, kept with the
  file sort's: `record_dir()` as one is chosen), Skip them; a day's All to… opens the dialog too. A phone is called by
  the name the user gave it. Nothing is copied from the source on its own (2026-11-21: copying the new ones to hash them, as the import was
  shown, was taken out: thousands of a phone's files filled the disk): a file is copied as it's put into the replica, or
  hashed on asking (Compare their contents).
- The import (`/import`, `phoneimport/`): photos and videos (not audio: `sources.is_photo()`) from a phone (gvfs's MTP mount: the source is its storage, `sources.phones()`, and what's imported its camera's, DCIM, and WhatsApp's images and videos, under Android/media or where older phones kept them, what was sent too (a photo taken in WhatsApp is only in its Sent/): `sources.PHONE_DIRS`; an import from before 2026-11-21 has its DCIM alone; the
  phone called by its model: "Pixel 8"), a Drive inbox (a sort's inbox in Drive: listed from the Drive
  cache, hashed by Drive, its thumbnails Drive's, downloaded into a local replica and then moved to
  Drive's trash, or moved within Drive into a Drive one) or any dir, into a replica; one import for each
  source and replica, the replica known by its disk's identity (`replicanames.identity()`: another disk
  mounted at its path is another replica, and nothing is moved into it)
  (`~/.local/share/dirdelta/imports/<id>/`: its choices), and one pool for each source
  (`imports/sources/<key>/`, `pool.py`: the files listed, their copies, SHA-1s and thumbnails), shared by
  its imports, so nothing is read from a phone, or kept, twice. Starting an import only lists the
  source: its files are compared by name and size first (looked up in the destination replica and its
  synced ones: `known.py`); copying them (resumably, a reader for each source: `copying.py`) hashes
  them, for a comparison by contents, and is offered for the ones matched by name or all, with their
  size. An import's page opens on its overview (`overview.py`: per replica, how many it has by
  contents, by name and size only (and why: the phone's file or the replica's isn't hashed), or not),
  each count a link to those photos (`#photos/KIND/REPLICA`, so a phone's Back returns to it); each
  replica's card offers to check its names and sizes again (also done when it's 10 minutes old), to hash
  its unhashed files (the dashboard's `start_hashing`, checked again once done) or to read a Drive one
  again (`web/importing/checks.py`), and it offers to skip the ones every replica has. Thumbnails are
  made on the server, from the copy or else the phone's file (a video's frame needs ffmpeg), else a
  video is drawn by the browser from the file (`/api/import/file`, served by ranges:
  `server.FileReply`), with a Play link; the photos are shown by day, with where that day's photos
  already are as suggestions, under a sticky meter (how many are decided, the day shown, a jump to the
  next day with any left); the dirs chosen are kept at each click, and Move puts them in (a file not
  copied yet copied first; a dry run says what it would do). Starting the same source into the same
  replica opens its import (listed again); "End this import" removes it, and the source's pool if no
  other import has that source.
- The watcher's emails are each off unless the user turns it on (2026-11-22: a sync's disk connected emailed at each sync), in
  the top bar's user menu: Email me when a replica's disk is connected, when a phone is plugged in (`settings.is_notified()`,
  `/api/users/notify`).
- The watcher looks every 5 s for a phone's storage or a known local replica appearing (one known at the look before, and not there then: a folder a sync used for the first time is new to the list, not newly there), and emails the
  user a link (`sharing/link.py`; the address is kept in `settings.json` after the first one), at most
  once in 10 minutes a path: a replica to each user who has it, a phone to each who imported from it
  (else the owner), the link opening the page as them (`u=`).
- Users (`known/users.py`, 2026-11-18): each user's `replicas.json`, `settings.json` and imports are
  their own; the owner's (the computer's login) where they always were, another's in a `users/NAME/`
  folder beside them (`users.own()`). Shared: the hash cache, Drive's cache and account (the owner's
  login), the mounts, the phones' pools (`imports/sources/`; ending an import removes its pool only if
  no user's import has the source). Who acts now (`users.current()`) is the thread's (`acting_as()`),
  else the run's (`set_default()`: `--user`/`-u`, `DIRDELTA_USER`, else the owner). The server answers
  each request as its browser's user (`access.user_of()`: a link's `u=`, else the `dirdelta_user`
  cookie, else the owner); a flow runs as whoever started it, and so do the threads it starts (the
  run's user while it runs). The top bar (`markup.js`'s userBar()) changes the user, adds one, or sets
  the address links are emailed to them (`/api/users`, `/api/users/add`, `/api/users/email`); a new
  user's Home offers to add their first replica. It holds the mode's label (DRY RUN or LIVE) too, which switches it: a dry run to live once the user says yes to what that means (a dry run's confirmations say how, `dryrun.note()`, rather than the terminal's DRYRUN=0), live back at once; in the middle of a sync or a sort too, while its screen waits for the user (a tree, a menu, a question: `home._is_waiting()`), not while files are being changed (a progress screen); a run's screens then show the mode as it is now (`api.with_mode_now()`), and a menu shown in a dry run and switched to live meanwhile (a confirmation that said nothing would change) is asked again, saying so (`picker.pick_option()`) (`/api/mode`, `dryrun.set_live()`; a restart starts as `DRYRUN` says): the breadcrumbs
  are a row under the tabs (what's shown is a page of its tab's): the tab first, then the part shown, or a flow's
  screen (a tree's the flow's places, `places.trail()` as it's shown, e.g. Sync eliran ⇄ cloud/eliran > Only in eliran on LocalDisk(07B)) (its tab, a sync's Replicas or a sort's Inboxes, for dirdelta's own name: `setTop()`); Home, a tab's page
  alone, has none. The pages' fonts are the ones devices have built in, the nicest first (Roboto, Android's; Cantarell, GNOME's; else the device's own; Noto Sans Mono, which both have, for the details: app.css's `--sans`, `--mono`), nothing downloaded. Its menu also
  sets this browser's theme (`theme()`, in its localStorage): like the device by default, light, or dark.
- Adding a replica or an inbox (`web/adding.py`, `markup.js`'s folderAdder(), on Replicas and Inboxes,
  `#add` opening it): its folder browsed on this computer (from home and the mounted disks) or in Google
  Drive (its folders as the Drive cache has them), not in another replica or inbox or holding one; kept
  in the user's `replicas.json` (`replicas`, `inboxes`). Forgetting one (`/api/forget`) drops it, and the
  pairs and sorts it's in, keeping the others; nothing in it is touched.

## Each replica's sync history: `synchistory.py`

A replica says itself when it was last synced, on any computer: `meta/history.jsonl` in it (left out of the sync, as the
rest of `meta/`), a line of JSON a sync, appended once it's done (`dirsync_main.note_in_history()`): when, with which
replica (its path and name), what it changed in this one (`log_entries.Changes.summary()`), and what each lacked as last
compared. Live only: a dry run writes nothing. A Drive replica's is read and written through Drive's API in its `meta`
folder (`drivemeta/files.py`), as its file list is; one that can't be written is said not to be, the sync done all the same.

## What replicas are called: `replicanames.py`, `label_screen.py`

Each replica also keeps a record of itself (`selfrecords.py`, `meta/replica.json`, in a Drive one's meta folder too):
an id of its own, made once, and its name and look, so any computer or user sees it as it is, not only this one's
`replicas.json`. That file keeps, by the replica's `label_key()`, its id and what the two last both had
(`Replicas.records`), so `check()` tells who changed what: a replica without one gets it, live only (a dry run writes
nothing to it, as its history and hashes); one this file doesn't know has its name and look taken; a name or look
changed here only is written to it; one changed in the replica, not here (or both, otherwise), is a disparity, and so
is another id than the one recorded (the record may be of another replica, e.g. one the disk had before). The web
version checks each replica there as its pages list them (`web/records.py`: a replica's record read again every 5 s,
a Drive one's every 5 min), its card saying whether it keeps its record, or the disparity, settled there: the
replica's taken here, or this file's written to it (`/api/replicas/record`); a sync checks its two as it starts, saying
a disparity (`dirsync_main._check_records()`).

A replica has one name on every screen, the terminal's and the web version's (`short_names()`, `name()`; `full()` and
`told_apart()` the same since 2026-11-21): its label, if the user gave it one; else what it's on, its disk
(`disk_name()`: `LocalDisk(ABC)`, by the end of its filesystem's UUID, the one kept in mounts.json for a disk not mounted
now; `Cloud(user)`); and if another known replica or inbox would be called the same, its own folder's name after it
(`LocalDisk(ABC):eliran`), never the dirs above it. The web pages show it in a box of its color (a tint and an edge, its text as any's, so it isn't taken for a link: `.rtag`), with its icon in that color (`replicaLabel()`,
and in a sync's screens `colorNames()`, the sync saying its two replicas, `frontend.show_replicas()`), where it is said
apart (`naming.place()`: Drive, this computer, disk win). `labeled()` is for where the paths are what's listed. Labels are
in `Replicas.labels`, by `label_key()`: each replica's identity (a local one's disk's UUID and path there, a Drive one's account and path). It reads
them from the file when it changed, so nothing need be passed around; `drivemeta.check()` notes the account's user
name in `files.times`, so naming a replica asks nothing of Drive. `identity()` moved here from `replicalog.py`.
A label is a replica's name to the user ('desktop', 'blue external disk': "name" in what's read, "label" being a disk's
own), given with the replicas: the terminal's dashboard has an option for each replica it lists (not one that isn't
mounted or there: what its path is on now isn't its disk), running `label_screen.run()`; the web version's Replicas tab
a Name... in each card (`/api/replicas/name`), that tab being its dashboard (the sync and start menus have none there).
The sync menu no longer has one.
Each replica has a look too, given with its name in the web version: what it's on, as an icon (laptop, desktop, external
disk, USB stick, NAS, phone, cloud; else as found), and a color, shown on its card and wherever its name is said
(`Replicas.looks`, by the same key as its label; `replicaLabel()`).
A main replica (`Replicas.main_replica`, Make it the main one on its card): the pairs to sync are it with each other one
(`pairs()`), then the ones the user added (`extra_pairs`, + Another pair on Sync status, each removable); without one,
every two replicas are a pair.

## The file pickers' `:` menu: `contextmenu.py`

With nothing picked, `:` shows a menu of `Entry`s (a key's name, what it does, what's returned), which
`InteractiveDirSync._context_menu()` and `InboxSort._context_menu()` make for the selected relpath, leaving
out what doesn't apply (opening a dir, renaming the root, reading anew what isn't Drive's). What's chosen
comes back as its key, and the picker's loop goes on as if it was pressed. What only treepicker does (search,
a range...) can't be done from a menu, so it's shown as lines that can't be chosen. With files picked, it's
Enter's menu.

## Exploring a zip: `archives.py`, `archive_screen.py`

`archives.members()` lists a zip's files (`Member`s) without unpacking it, and shows nothing;
`archive_screen.explore()` shows them with `picker.view_files()`. The sync and the sort offer it on a selected
`.zip`: their `e` key, and their `:` and Enter menus. A Drive zip is downloaded first (`Opener.local_path()`).

## Asking AI: `aiplan.py`, `aiplan_screen.py`

The user says what to do with files in their own words, and the AI answers with a plan to review.
`aiplan.py` has no UI, so another GUI can use it as it is: a `Task` (the `File`s to choose from, what's
known of each, the `Action`s the caller offers, others it may act on) and what the user said make a
`Plan` (its `answer` to a question, `Step`s, and what was `left_out` and why). `Task.focus` is what the user is
on: of those, `aiplan` tells it what's in a zip (`archives.py`) and lets it read the others, with the Read tool. The AI answers by the files' numbers, and all it says is
checked: only actions offered, only files it was told of, one step per file, no target that's taken, in
`meta/`, outside the tree, or the target of another step, and each `Action.check` the caller gives.
It goes through `ai.ask()`, so another provider is a change there. It reads nothing.
`aiplan_screen.py` asks what to do, and shows the plan as a `pick_files()` tree, by kind, all picked.
`InteractiveDirSync._ask_ai()` and `InboxSort._ask_ai()` build the `Task` and do the approved steps through
the same functions and confirmations as their menus.

## `lib/treepicker/` — treepicker and dirdiff (git submodule)

The C++ tree picker dirdelta runs, and `dirdiff` (github.com/eliranle6/treepicker;
its README and `--help` describe them). `make build` builds them in
the build dir (see `bin/builddir`); `make install`/`make deploy` copy them next to the
environment's python, where `programs.find()` looks first. The Python picker
library that was the UI before (with `cursesswitch`) was
removed on 2026-10-24.
