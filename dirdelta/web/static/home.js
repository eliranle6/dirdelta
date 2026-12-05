// The dashboard (web/home.py), two pages of it: Home, the whole picture at a glance (are the replicas
// there, when they were last synced, are they hashed, how old Drive's lists are), what's running, the
// phones plugged in, each pair's sync status (as the terminal's dashboard's) and each inbox, each started
// from here; and Replicas, each replica with its status in colors, and its hashing to start or pause.
'use strict';

const PAGE = document.body.dataset.page;

let timer = null;

async function api(method, path, body) {
  const response = await fetch(path, method === 'GET' ? {} : {
    method, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body || {})});
  if (response.status === 403) throw new Error('This page needs its link, with its key.');
  return response.json();
}

async function start(body) {
  const answer = await api('POST', '/api/start', body);
  if (answer.ok) location.href = '/run';
}

function waiting(text) {
  return el('span', {}, text, el('span', {class: 'dots', style: 'animation-delay:-' + (Date.now() % 1600) + 'ms'}));
}

// A local replica's hashing, as a chip: done, how far, or how many hashes are kept (not counted yet)
function hashChip(replica) {
  const job = replica.hashing;
  if (!replica.there) return '';
  if (!job || !job.state) return chip('none', replica.hashesKept.toLocaleString() + ' hashes kept');
  if (job.state === 'not scanned' || job.state === 'scanning') return chip('warn', waiting('Listing its files'));
  if (job.state === 'done') return job.leftOut ? chip('warn', 'All hashed but ' + job.leftOut.toLocaleString() + ' media files') : chip('ok', 'All hashed');
  const share = job.files ? Math.floor(100 * job.done / job.files) : 0;
  const withoutMedia = job.withMedia === false ? ' (not the media files)' : '';
  return chip('warn', job.started ? waiting('Hashing ' + share + '%' + withoutMedia) : share + '% hashed (paused)' + withoutMedia);
}

// Each replica's status chips: there, synced, hashed (a local one), its list read (a Drive one)
function statusChips(replica) {
  // (When it was last opened in a sync, compared: not that anything was copied, which a dry run never does)
  const synced = age(replica.seen);
  const verb = 'Compared';
  return el('div', {class: 'chips-row'},
    replica.there ? chip('ok', replica.kind === 'drive' ? 'In Drive' : 'Mounted') : chip('bad', replica.why),
    chip(replica.seen ? synced.tone : 'none', replica.seen ? verb + ' ' + synced.text : 'Never ' + verb.toLowerCase()),
    replica.kind === 'local' ? hashChip(replica) : '',
    replica.kind === 'drive' ? (replica.reading ? chip('warn', waiting('Reading its file list')) :
      (listed => chip(listed.tone, 'File list read ' + listed.text))(age(replica.listedAt))) : '',
    recordChip(replica));
}

// Whether the replica keeps its own record (its name, look and id, in its meta folder, see selfrecords.py), so any
// computer or user sees it as it is: a chip; a disparity is said apart (recordBox())
function recordChip(replica) {
  const record = replica.record;
  if (!record || record.disparity) return '';
  return record.kept ? chip('ok', 'Its record in it', 'It keeps its name and look itself, for any computer') :
    chip('none', 'Its record not in it yet', 'Not written to it: ' + record.why);
}

// A disparity between the replica's own record and this computer's: what each says, and how to settle it
function recordBox(replica) {
  const disparity = replica.record && replica.record.disparity;
  if (!disparity) return '';
  const said = side => (side.name ? '"' + side.name + '"' : 'no name') + (side.look && (side.look.color || side.look.icon) ?
    ' (' + [side.look.color, side.look.icon].filter(Boolean).join(', ') + ')' : '');
  const settle = how => async () => {
    const answer = await api('POST', '/api/replicas/record', {path: replica.path, how});
    if (!answer.ok && answer.error) box.append(el('div', {class: 'note c-red'}, 'Not done: ' + answer.error));
    else load();
  };
  const isOther = disparity.kind === 'other';
  const box = el('div', {class: 'recordbox'},
    el('b', {}, isOther ? 'This may be another replica' : 'Its name differs in the replica itself'),
    el('div', {}, isOther ?
      'The folder here keeps another id than the one recorded for it (' + disparity.recordedId.slice(0, 8) + ' here, ' +
        (disparity.there.id || 'none').slice(0, 8) + ' in it): this computer\'s record may be of another replica, e.g. one this disk had before.' :
      'Here: ' + said(disparity.here) + '. In the replica: ' + said(disparity.there) +
        (disparity.there.updated ? ', changed ' + age(disparity.there.updated.slice(0, 16).replace('T', ' ')).text : '') + ', not by this computer.'),
    el('div', {class: 'row2'},
      el('button', {class: 'small primary', onclick: settle('theirs')}, isOther ? 'It\'s another replica: use its ' + said(disparity.there) : 'Use the replica\'s ' + said(disparity.there)),
      el('button', {class: 'small', onclick: settle('mine')}, isOther ? 'It\'s the same one: write this record to it' : 'Write ' + said(disparity.here) + ' to it')));
  return box;
}

// How far a replica's hashing (a local one's) or its file list's reading (a Drive one's) is, as a bar; or ''
function workBar(replica) {
  const job = replica.hashing;
  if (replica.reading) return el('div', {}, el('div', {class: 'note'}, readText(replica.reading)), bar(readShare(replica.reading)));
  if (job && job.files && job.state !== 'done' && job.state !== 'not scanned' && job.state !== 'scanning') {
    return el('div', {}, el('div', {class: 'note'}, job.done.toLocaleString() + ' of ' + job.files.toLocaleString() + ' files hashed'),
      bar(100 * job.done / job.files));
  }
  return '';
}

// A Drive list's reading: how far, in words, and its share (of about how many there are)
function readText(reading) {
  return 'Reading Drive\'s file list: ' + reading.read.toLocaleString() + (reading.expected ? ' of about ' + reading.expected.toLocaleString() : '') + ' files and folders';
}

function readShare(reading) {
  return reading.expected ? Math.min(99, 100 * reading.read / reading.expected) : 0;
}

// Naming a replica ('desktop', 'blue external disk'): a field in its card, its name shown everywhere then (empty:
// called by its folder again). Not one whose disk isn't mounted: a name is kept by its disk
function nameButton(replica) {
  const button = el('button', {class: 'small', disabled: !replica.there && replica.kind === 'local',
    title: replica.there || replica.kind !== 'local' ? '' : "Its disk isn't mounted: plug it in to name it"},
    'Name and look…');
  button.onclick = () => {
    const card = button.closest('.card');
    const input = el('input', {type: 'text', value: replica.named || '', placeholder: 'e.g. desktop, blue external disk',
      'aria-label': 'Its name'});
    const note = el('div', {class: 'note'});
    // (Its icon, what it's on, and its color: one of each, or the default, as it was found)
    const look = Object.assign({}, replica.look || {});
    const pickRow = (kind, options) => {
      const row = el('div', {class: 'lookrow'});
      const draw = () => row.replaceChildren(...[['', kind === 'icon' ? 'As found' : 'None']].concat(options).map(([value, text]) =>
        el('button', {class: 'small look' + ((look[kind] || '') === value ? ' on' : ''), title: text,
          style: kind === 'color' && value ? '--swatch:' + LOOK_COLORS[value] : '',
          onclick: () => { look[kind] = value; draw(); }},
          kind === 'icon' ? [value ? icon(value) : '', ' ' + text] : el('span', {class: 'swatch'}), kind === 'color' ? ' ' + text : '')));
      draw();
      return row;
    };
    // (A Drive one is in the cloud: its icon's that, not to choose)
    const icons = replica.kind === 'drive' ? el('div', {class: 'lookrow fixed'}, icon('drive'), ' Cloud (Google Drive)') :
      pickRow('icon', Object.entries(LOOK_ICONS).filter(([name]) => name !== 'drive'));
    const colors = pickRow('color', Object.keys(LOOK_COLORS).map(name => [name, name]));
    let namer;
    const done = () => { namer.remove(); load(); };
    const save = async () => {
      const answer = await api('POST', '/api/replicas/name', {path: replica.path, name: input.value,
        color: look.color || '', icon: replica.kind === 'drive' ? '' : look.icon || ''});
      if (answer.ok) done(); else note.textContent = answer.error;
    };
    input.addEventListener('keydown', event => { if (event.key === 'Enter') save(); if (event.key === 'Escape') done(); });
    namer = el('div', {class: 'namer'}, el('label', {}, 'Its name'), input, el('label', {}, 'What it is on'), icons,
      el('label', {}, 'Its color'), colors,
      el('div', {class: 'row2'}, el('button', {class: 'small primary', onclick: save}, 'Save'),
        el('button', {class: 'small', onclick: done}, 'Cancel')), note);
    card.append(namer);
    button.disabled = true;
    input.focus();
  };
  return button;
}

function replicaCard(replica) {
  const job = replica.hashing;
  const hash = body => async () => { await api('POST', '/api/home/hash', Object.assign({path: replica.path}, body)); load(); };
  const actions = [];
  // Hashing it: all its files, or all but its media files (images, audio, video: the least likely to change, and the
  // slowest), paused; and while it hashes, its media files left out or added back
  if (replica.kind === 'local' && replica.there) {
    const done = job && job.state === 'done', started = job && job.started, resumed = job && job.state;
    // (Done, it's still started, for files that come later: nothing to pause)
    if (done) {
      if (job.leftOut) actions.push(el('button', {class: 'small', onclick: hash({media: true})}, 'Hash the media files too'));
    } else if (started) {
      actions.push(el('button', {class: 'small', onclick: hash({pause: true})}, 'Pause'));
      actions.push(el('button', {class: 'small', onclick: hash({only_media: true, media: !job.withMedia})},
        job.withMedia ? 'Leave out the media files' : 'Hash the media files too'));
    } else {
      actions.push(el('button', {class: 'small', onclick: hash({media: true})}, resumed ? 'Resume hashing' : 'Hash its files'));
      actions.push(el('button', {class: 'small', onclick: hash({media: false})}, (resumed ? 'Resume' : 'Hash') + ' all but the media files'));
    }
  }
  // (Its disk connected but not mounted: mounted from here, mountReplica())
  if (replica.kind === 'local' && replica.canMount) {
    const button = el('button', {class: 'small primary', onclick: () => mountReplica(replica, button)}, 'Mount');
    actions.push(button);
  }
  // (Drive not connected: its login, in the browser of the computer dirdelta runs on)
  if (replica.kind === 'drive' && !replica.there) {
    actions.push(el('button', {class: 'small primary', disabled: replica.connecting,
      title: 'Opens Google\'s login in the browser of the computer dirdelta runs on',
      onclick: async () => { await api('POST', '/api/drive/connect'); load(); }},
    replica.connecting ? 'Waiting for the login on the computer…' : 'Connect to Google Drive'));
  }
  // (The main replica: every other is synced with it)
  actions.push(el('button', {class: 'small', onclick: async () => {
    await api('POST', '/api/replicas/main', {path: replica.isMain ? '' : replica.path}); load();
  }}, replica.isMain ? 'Not the main one' : 'Make it the main one'));
  actions.push(nameButton(replica));
  actions.push(forgetButton(replica.path, 'replica'));
  const entry = replica.lastEntry ? (replica.lastEntry.date ? replica.lastEntry.date + ': ' : '') + replica.lastEntry.text : '';
  // (In the look the user gave it: its icon, and its color on the icon, the name and the card's edge)
  const color = lookColor(replica.look);
  return el('div', {class: 'card replica' + (replica.there ? '' : ' away'), style: color ? '--rcolor:' + color : ''},
    el('div', {class: 'head'}, el('b', {class: 'rname' + (color ? ' rtag' : ''), style: color ? '--rc:' + color : ''}, icon((replica.look || {}).icon || replica.device), replica.fullName),
      replica.isMain ? el('span', {class: 'mainbadge', title: 'Every other replica is synced with it'}, 'Main') : ''),
    el('div', {class: 'note'}, replica.kind === 'drive' ? 'In Google Drive' : 'On ' + replica.place),
    // (How many files, and their size: a local one's once its hashing listed them, a Drive one's as its list has them)
    replica.files ? el('div', {class: 'filecount'}, el('b', {}, replica.files.count.toLocaleString() + ' file' + (replica.files.count === 1 ? '' : 's')),
      ' · ' + size(replica.files.size)) : '',
    // (One whose disk isn't mounted: where it was last, not its placeholder: volumes.py)
    pathLine(replica.shownPath || replica.path),
    statusChips(replica),
    recordBox(replica),
    workBar(replica),
    entry ? el('div', {class: 'entry'}, el('span', {class: 'entry-label'}, 'Last log entry: '), entry) : '',
    actions.length ? el('div', {class: 'row2 end'}, actions) : '');
}

// Mounting a replica's disk (web/mounting.py): the server runs the mount the terminal would, with sudo; if sudo needs the
// password, it's asked in a dialog that warns that it crosses the network unencrypted (plain HTTP), said once and not kept
async function mountReplica(replica, button) {
  button.disabled = true;
  button.replaceChildren(waiting('Mounting'));
  const answer = await api('POST', '/api/replicas/mount', {path: replica.path});
  if (answer.ok && !(answer.readOnly || []).length) return load();
  mountDialog(replica, answer);
  load();
}

function mountDialog(replica, first) {
  const title = 'Mount ' + replica.fullName;
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); load(); };
  const onKey = event => { if (event.key === 'Escape') close(); };
  const box = el('div', {class: 'dialog', role: 'dialog', 'aria-label': title});
  const overlay = el('div', {class: 'overlay', onclick: event => { if (event.target === overlay) close(); }}, box);
  // (On this computer's own browser the password doesn't cross the network)
  const isHere = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(location.hostname);
  const draw = (answer, busy) => {
    const head = el('div', {class: 'dialoghead'}, el('b', {}, title), el('button', {class: 'small quiet', onclick: close}, '✕'));
    if (answer.ok) {
      // (Mounted, but read-only: why, and what to do)
      box.replaceChildren(head, el('div', {}, 'Mounted, but read-only: nothing can be copied into it.'),
        ...answer.readOnly.filter(line => line).map(line => el('div', {class: 'note'}, line)),
        el('div', {class: 'dialogfoot end'}, el('button', {class: 'primary', onclick: close}, 'Close')));
      return;
    }
    if (!answer.needsPassword) {
      box.replaceChildren(head, el('div', {class: 'dialogerror'}, answer.error || "It couldn't be mounted."),
        el('div', {class: 'dialogfoot end'}, el('button', {class: 'primary', onclick: close}, 'Close')));
      return;
    }
    const password = el('input', {type: 'password', autocomplete: 'off', placeholder: 'Your password on this computer',
      'aria-label': 'Password', disabled: busy});
    const submit = async event => {
      event.preventDefault();
      if (!password.value) return password.focus();
      const typed = password.value;
      password.value = '';
      draw(answer, true);
      const next = await api('POST', '/api/replicas/mount', {path: replica.path, password: typed});
      if (next.ok && !(next.readOnly || []).length) return close();
      draw(next, false);
    };
    box.replaceChildren(head,
      el('div', {}, 'Mounting its disk needs sudo, which needs your password. It runs:'),
      el('div', {}, el('code', {}, answer.command)),
      el('div', {class: 'warnbox'}, el('b', {}, 'Warning: '), isHere ?
        "this page talks to dirdelta over plain HTTP, unencrypted. Here, on this computer's own browser, the password doesn't leave the computer." :
        'this page talks to dirdelta over plain HTTP, unencrypted: your password crosses the network as it is, and ' +
        'anyone watching it (on this Wi-Fi) could read it. It is your sudo password, for everything on this computer, not only this.',
        el('div', {class: 'note'}, "It's used once for this mount and never kept. To mount without a password, " +
          'let sudo run this one command without one (a sudoers rule): then this isn\'t asked.')),
      answer.error ? el('div', {class: 'dialogerror'}, answer.error) : '',
      el('form', {class: 'dialogfoot', onsubmit: submit}, password,
        el('button', {type: 'button', onclick: close}, 'Cancel'),
        el('button', {type: 'submit', class: 'danger', disabled: busy}, busy ? waiting('Mounting') : 'Send it and mount')));
    if (!busy) password.focus();
  };
  document.addEventListener('keydown', onKey);
  draw(first, false);
  document.body.append(overlay);
}

// A pair's sync status: how much of it is in step (the files both had, of all either had, and what each
// lacked: a bar), as the terminal's dashboard's mark (≡ in sync, » « one ahead, ≠ branched, ? not known);
// and how stale that is: when it was compared (green today, yellow this week, red before), and whether a
// replica changed since (then it may not be so anymore)
const STATE_WORDS = {'in sync': 'In sync', 'a ahead': 'Out of step', 'b ahead': 'Out of step', 'branched': 'Out of step both ways', 'unknown': ''};

// How in step a pair is, as a color: green only all of it; short of it, from red (80% or less) through orange to
// yellow (just short of all), so 99% isn't taken for done
// How in step replicas are, one scale for the pairs and Home's tile: all of it green, 90% yellow, 50% orange, else red
function inStepTone(share) {
  return share >= 1 ? 'ok' : share >= 0.9 ? 'warn' : share >= 0.5 ? 'orange' : 'bad';
}

function inStepColor(share) {
  return {ok: 'var(--green)', warn: 'var(--yellow)', orange: 'var(--orange)', bad: 'var(--red)'}[inStepTone(share)];
}

// Whether what's running is this pair's sync (started from its Sync, by this user)
function isSyncing(pair, running, user) {
  const what = running && running.what;
  return !!what && what.kind === 'pair' && running.user === user &&
    ((what.a === pair.a && what.b === pair.b) || (what.a === pair.b && what.b === pair.a));
}

// A pair being compared again (comparing.py): what it's doing, or the error it stopped at; or undefined
function comparingOf(pair, comparing) {
  return (comparing || []).find(one => (one.a === pair.a && one.b === pair.b) || (one.a === pair.b && one.b === pair.a));
}

// Compare a pair again, or (pair null) all of them, in the background, quick or deep; the page then shows how it goes
async function compareAgain(pair, deep) {
  // (Asked already, by another page meanwhile: it's shown going on, as it is)
  await api('POST', '/api/pairs/compare', Object.assign(pair ? {a: pair.a, b: pair.b} : {all: true}, {deep}));
  load();
}

// What compares a pair again (or all of them): a button opening a small menu of the two ways, quick and deep
function compareMenu(pair, text) {
  const way = (deep, title, note) => el('button', {class: 'compareway', onclick: () => { menu.hidden = true; compareAgain(pair, deep); }},
    el('b', {}, title), el('span', {class: 'note'}, note));
  const menu = el('div', {class: 'comparemenu', hidden: true},
    way(false, 'Quick', 'Both file lists read again: the files only one has, and the ones both have of other sizes (or of other hashes, where both are known)'),
    way(true, 'Deep', 'The same, and the local replicas\' files not hashed yet are all read and hashed first, so the ones of the same size are compared by contents too: slow on a big replica'));
  const button = el('button', {class: 'small quiet', 'aria-expanded': 'false', title: 'Compare them again (nothing is changed)', onclick: () => {
    menu.hidden = !menu.hidden;
    button.setAttribute('aria-expanded', String(!menu.hidden));
  }}, text + ' ▾');
  return el('span', {class: 'comparepick'}, button, menu);
}

// What a pair being compared again is doing, in words
function comparingText(pair, again) {
  const name = path => path === pair.a ? pair.nameA : pair.nameB;
  const how = again.deep ? 'Deep compare: ' : 'Quick compare: ';
  if (again.doing === 'waiting') return how + 'waiting';
  if (again.doing === 'comparing') return how + 'comparing';
  if (again.doing.startsWith('listing ')) return how + 'listing ' + name(again.doing.slice(8)) + '\'s files';
  return how + 'hashing ' + name(again.doing.slice(8)) + '\'s files' + (again.share !== null && again.share !== undefined ? ' (' + Math.floor(100 * again.share) + '%)' : '');
}

function pairRow(pair, running, user, comparing) {
  const synced = pair.synced;
  const syncing = isSyncing(pair, running, user);
  const compared = age(pair.state.when);
  const parts = [];
  // (A replica changed since they were compared: what was found then is shown, but in grey, as what was, not what is:
  // the other's files as they were aren't kept, so it can't be worked out again without reading both)
  const stale = !!synced && pair.changedSince.length > 0;
  if (!synced) parts.push(el('span', {class: 'note'}, 'Never compared: sync them to know.'));
  else {
    const {onlyA, onlyB, totalA, share} = synced;
    const either = totalA === null ? null : totalA + onlyB;
    const percent = share === null ? null : (share === 1 ? '100' : Math.min(99.9, Math.floor(share * 1000) / 10).toString());
    // (Its state and how much is in step, one line)
    // (Not sure any more: yellow, never green, whatever it was)
    const color = fraction => stale ? 'var(--yellow)' : inStepColor(fraction);
    parts.push(el('div', {class: 'statehead-line'}, el('span', {class: 'statename c-' + (stale ? 'yellow' : pair.state.color)},
      (stale ? 'Last known' : STATE_WORDS[pair.state.kind] || '') + (percent !== null ? ':' : '')),
      percent !== null ? el('b', {style: 'color:' + color(share)}, percent + '% in step') : ''));
    if (either) {
      const inBoth = (either - onlyA - onlyB) / either;
      parts.push(el('div', {class: 'syncbar' + (stale ? ' stale' : '')}, el('div', {class: 'both', style: 'width:' + (100 * inBoth) + '%;background:' + color(inBoth)}),
        el('div', {class: 'only', style: 'width:' + (100 * onlyA / either) + '%'}), el('div', {class: 'only', style: 'width:' + (100 * onlyB / either) + '%'})));
    }
    parts.push(el('div', {class: 'syncline'},
      el('span', {}, !onlyA && !onlyB ? (stale ? 'Each had all the other\'s files' : 'Each has all the other\'s files') :
        [onlyA ? [onlyA.toLocaleString() + ' only in ', replicaLabel(pair.a, pair.nameA)] : '',
          onlyB ? [onlyB.toLocaleString() + ' only in ', replicaLabel(pair.b, pair.nameB)] : ''].filter(Boolean).flatMap((part, i) => i ? [' · ', ...part] : part)),
      percent === null ? el('span', {class: 'note'}, 'A % shows from the next comparison.') : ''));
    // (The files both have that differ, by size or by hashes known; and the ones of the same size not compared by contents)
    if (synced.differ !== null && synced.differ !== undefined) parts.push(el('div', {class: 'syncline'},
      el('span', {}, synced.differ ? synced.differ.toLocaleString() + ' at the same paths differ' : 'None at the same paths differ'),
      synced.uncompared ? el('span', {class: 'note', title: 'Their sizes are the same, but a hash of one side or the other isn\'t known: a deep compare hashes them'},
        synced.uncompared.toLocaleString() + ' of the same size not compared by contents') : ''));
    if (stale) parts.push(el('div', {class: 'syncline'}, el('span', {}, pair.changedSince.join(' and ') + ' changed since then.'),
      el('span', {class: 'note'}, 'Compare them again (↻ below), or sync them.')));
  }
  const fresh = [];
  // (When they were compared, in one short line with the Sync button: its time in its tone, fresh or old)
  if (pair.state.when) fresh.push(el('span', {class: 'note comparedat'}, 'As of last ' + (synced && synced.deep ? 'deep ' : '') + 'compare: ',
    el('span', {class: 'tone-' + compared.tone}, compared.text)));

  // (A pair the user added besides the main replica's: it can be taken away)
  if (pair.extra) fresh.push(el('button', {class: 'tiny', onclick: async () => { await api('POST', '/api/pairs/remove', {a: pair.a, b: pair.b}); load(); }}, '✕ Remove this pair'));
  // (While a run goes on, one at a time: this pair's sync is gone back to; any other run is offered to open)
  const button = syncing ? el('a', {class: 'button small primary', href: '/run'}, 'Go back to ongoing sync') :
    running ? el('a', {class: 'button small', href: '/run', title: 'One runs at a time: finish or leave it to sync these'},
      'Another sync is running: open it') :
    el('button', {class: 'small', onclick: () => start({kind: 'pair', a: pair.a, b: pair.b})}, 'Sync');
  // (Compare again: both file lists read anew, the status then as they are now; while it goes on, what it's doing)
  const again = comparingOf(pair, comparing);
  // (One comparison of a pair at a time: while it goes on, no other is offered)
  if (again && again.doing) fresh.push(el('span', {class: 'note comparing'}, waiting(comparingText(pair, again))));
  else fresh.push(compareMenu(pair, '↻ Compare again'));
  if (again && again.error) parts.push(el('div', {class: 'note c-red'}, "Couldn't compare again: " + again.error));
  return el('div', {class: 'item pair' + (syncing ? ' syncing' : '')}, el('span', {class: 'syncmark c-' + (stale ? 'yellow' : pair.state.color)}, stale ? '?' : pair.state.mark),
    el('span', {class: 'what'}, el('b', {class: 'pairline'}, pair.favorite ? '★' : '', replicaLabel(pair.a, pair.nameA), '⇄',
      replicaLabel(pair.b, pair.nameB)), syncing ? el('div', {class: 'insync'}, waiting('Sync in progress')) : '',
      parts, el('div', {class: 'chips-row pairfoot'}, fresh, button)));
}

// The whole picture, in three sections of tiles, two to a row, the replicas' left and the inboxes' right
// (each leading to its tab): how up to date they are (in step, sorted; the last sync and sort); what's
// there now; and the indexing: the hashing and Drive's lists
function summary(data) {
  const kept = data.replicas;
  const disks = kept.filter(replica => replica.kind === 'local'), inDrive = kept.filter(replica => replica.kind === 'drive');
  const there = disks.filter(replica => replica.there).length + (data.drive.connected ? inDrive.length : 0);
  const jobs = data.replicas.filter(replica => replica.hashing && replica.hashing.state);
  const hashing = jobs.find(replica => replica.hashing.started && replica.hashing.state !== 'done');
  const drive = data.replicas.filter(replica => replica.kind === 'drive' && replica.listedAt).map(replica => replica.listedAt).sort()[0];
  const listed = age(drive);
  // (On a desktop its icon is big, the tile's height, left of its texts: tilebig; on a phone a small one in its title)
  const tile = (tone, glyph, title, value, hint, href) => el(href ? 'a' : 'div', {class: 'tile ' + tone, href},
    el('span', {class: 'tilebig', 'aria-hidden': 'true'}, icon(glyph)), el('span', {class: 'tile-title'}, icon(glyph), title), el('b', {}, value), hint ? el('span', {class: 'tile-hint'}, hint) : '');
  // (Every local replica's: one not hashed, or not connected so its files aren't known here, is named, never left out)
  const hashed = disks.filter(replica => replica.hashing && replica.hashing.state === 'done');
  const notHashed = disks.filter(replica => !hashed.includes(replica) && replica !== hashing);
  const notHashedText = notHashed.map(replica => replica.name + (replica.there ? ' not hashed' : ' not connected')).join(' · ');
  const hashes = tile(hashing ? 'warn' : disks.length && !notHashed.length ? 'ok' : hashed.length ? 'warn' : 'none', 'hash', 'File hashes',
    hashing ? waiting(hashing.name) : !disks.length ? 'No local replicas' : !notHashed.length ? 'Up to date' :
      hashed.length ? hashed.length + ' of ' + disks.length + ' hashed' : 'Not computed yet',
    notHashed.length ? notHashedText : 'They find moved and renamed files', '/replicas');
  if (hashing && hashing.hashing.files) hashes.append(bar(100 * hashing.hashing.done / hashing.hashing.files));
  if (!drive) hashes.classList.add('wide');
  const section = (title, ...tiles) => [el('div', {class: 'section-title'}, title), el('div', {class: 'tiles'}, tiles)];
  return [
    ...section('How up to date',
      inStepTile(data, tile), sortedTile(data, tile),
      lastSyncTile(data, tile), lastSortTile(data, tile)),
    ...section('Available now',
      tile(!kept.length ? 'none' : there === kept.length ? 'ok' : 'bad', 'replicas', 'Replicas available', there + ' out of ' + kept.length, '', '/replicas'),
      inboxesTile(data, tile)),
    ...section('Indexing',
      hashes,
      drive ? driveTile(data, tile, listed) : '')];
}

// How old Drive's oldest list is, or how far reading one again is (a bar)
function driveTile(data, tile, listed) {
  const reading = data.drive.reading[0];
  if (!reading) return tile(listed.tone, 'drive', 'Drive file lists', 'Read ' + listed.text, 'Read again once a day, when opened', '/replicas');
  const found = tile('warn', 'drive', 'Drive file lists', waiting('Reading now'), readText(reading), '/replicas');
  found.append(bar(readShare(reading)));
  return found;
}

// How alike the replicas are, as far as is known: of the files either replica of a pair had when it was
// last compared, the share both had, over every pair compared (by files, so a big pair counts more). A
// guess: it's as of each comparison, and a replica may have changed since
// How many there are of a thing, said first in a tile's line ('2 replicas', '1 phone · 2 folders')
function countOf(count, one, many) { return count.toLocaleString() + ' ' + (count === 1 ? one : many); }

function withCount(count, hint) { return [el('b', {class: 'tilecount'}, count), hint ? ' · ' : '', hint]; }

// Whether what's known of a pair is out of date: a replica of it changed since they were compared (its card says
// "Not known any more")
function isStale(pair) { return !!pair.synced && pair.changedSince.length > 0; }

function inStepTile(data, tile) {
  const tileOf = tile, replicaCount = countOf(data.replicas.length, 'replica', 'replicas');
  tile = (tone, glyph, title, value, hint, href) => tileOf(tone, glyph, title, value, withCount(replicaCount, hint), href);
  // (Of the pairs known as they are: one never compared, or changed since, isn't, and keeps it from green)
  let both = 0, either = 0, counted = 0, apart = null;
  const notKnown = data.pairs.filter(pair => !pair.synced || isStale(pair)).length;
  for (const pair of data.pairs) {
    const synced = pair.synced;
    if (!synced || isStale(pair)) continue;
    apart = (apart || 0) + synced.onlyA + synced.onlyB;
    if (synced.share === null) continue;
    both += synced.totalA - synced.onlyA;
    either += synced.totalA + synced.onlyB;
    counted += 1;
  }
  const notKnownText = notKnown ? '; ' + notKnown + ' not known (compare ' + (notKnown === 1 ? 'it' : 'them') + ' again)' : '';
  if (!counted && apart !== null) {
    // (Compared before the totals were noted: only how many files were apart is known)
    return tile(apart || notKnown ? 'warn' : 'ok', 'equal', 'Replicas in step', apart ? apart.toLocaleString() + ' file' + (apart === 1 ? '' : 's') + ' apart' : 'In step',
      'As of the last comparison; a % from the next one' + notKnownText, '/replicas');
  }
  if (!counted) {
    return tile('none', 'equal', 'Replicas in step', 'Not known yet', data.pairs.length ? 'A sync compares them' : 'Add two replicas', '/replicas');
  }
  const share = either ? both / either : 1;
  const percent = share === 1 ? '100%' : Math.min(99.9, Math.floor(share * 1000) / 10) + '%';
  // (Green only all in step: short of it, even at 99%, yellow)
  return tile(notKnown && share === 1 ? 'warn' : inStepTone(share), 'equal', 'Replicas in step', percent,
    'Files in both as of the last comparison (' + counted + ' of ' + data.pairs.length + ' pair' + (data.pairs.length === 1 ? '' : 's') + ')' +
      notKnownText, '/replicas');
}

// When the replica synced longest ago was last synced (each replica's last sync: its pairs' latest), and
// which one it is; the latest sync of any pair too, if it was later
function lastSyncTile(data, tile) {
  const latest = {};
  for (const pair of data.pairs) {
    const when = pair.compared && pair.compared.when;
    for (const path of [pair.a, pair.b]) {
      if (!(path in latest) || (when && (!latest[path] || when > latest[path]))) latest[path] = when || latest[path] || null;
    }
  }
  const replicas = data.replicas.filter(replica => replica.path in latest);
  if (!replicas.length) return tile('none', 'sync', 'Last compared', 'never', 'Of any two replicas', '/replicas');
  const stalest = replicas.reduce((one, other) => !latest[other.path] || (latest[one.path] && latest[other.path] < latest[one.path]) ? other : one);
  const newest = Object.values(latest).filter(Boolean).sort().pop();
  const when = latest[stalest.path], found = age(when);
  const everyone = replicas.every(replica => latest[replica.path] === when);
  const hint = everyone ? (replicas.length === 2 ? 'Both replicas' : 'All ' + replicas.length + ' replicas') :
    'The one longest ago: ' + stalest.fullName + (when ? '' : ' was never compared') + (newest && newest !== when ? '; the latest ' + age(newest).text : '');
  const syncing = data.pairs.some(pair => isSyncing(pair, data.running, data.user));
  return tile(when ? found.tone : 'bad', 'sync', 'Last compared', when ? found.text : 'never',
    syncing ? [el('b', {class: 'c-accent'}, 'Syncing now. '), hint] : hint, '/replicas');
}

// How much of the inboxes' files are sorted (moved into the tree, or skipped) or in a replica already (as
// last checked), of the ones being sorted
function sortedTile(data, tile) {
  // (How many inboxes of each kind: the phones, and the folders, on a disk or in Drive)
  const phones = data.inboxes.filter(inbox => inbox.kind === 'phone').length;
  const folders = data.inboxes.filter(inbox => ['drive', 'folder'].includes(inbox.kind)).length;
  const tileOf = tile, inboxCount = countOf(phones, 'phone', 'phones') + ' · ' + countOf(folders, 'folder', 'folders');
  tile = (tone, glyph, title, value, hint, href) => tileOf(tone, glyph, title, value, withCount(inboxCount, hint), href);
  const sum = tallies(data.inboxes.filter(inbox => inbox.kind === 'phone').flatMap(inbox => inbox.imports));
  // (An unsorted folder's: what its file sorts took out of it, and what's left in it)
  for (const inbox of data.inboxes) {
    if (!['drive', 'folder'].includes(inbox.kind) || !inbox.sorting || inbox.sorting.left === null) continue;
    sum.total += inbox.sorting.sorted + inbox.sorting.left;
    sum.sorted += inbox.sorting.sorted;
    sum.left += inbox.sorting.left;
  }
  if (!sum.total) return tile('none', 'check', 'Inboxes sorted', 'Not started', 'Sort one on Inboxes', '/inboxes');
  const share = (sum.sorted + sum.there) / sum.total;
  return tile(sum.left ? 'warn' : 'ok', 'check', 'Inboxes sorted', Math.floor(share * 100) + '%',
    (sum.left ? sum.left.toLocaleString() + ' of ' + sum.total.toLocaleString() + ' files left' : 'All ' + sum.total.toLocaleString() + ' files') +
      (sum.there ? '; ' + sum.there.toLocaleString() + ' were in a replica already' : ''), '/inboxes');
}

// When a file of an inbox was last sorted (or skipped), and which inbox's
function lastSortTile(data, tile) {
  let when = null, where = null;
  for (const inbox of data.inboxes) {
    for (const found of inbox.imports) {
      if (found.changed && (!when || found.changed > when)) {
        when = found.changed;
        where = inbox.kind === 'phone' ? 'Photos on ' + inbox.name : inbox.name;
      }
    }
  }
  const found = age(when);
  return tile(when ? found.tone : 'none', 'clock', 'Last sort', when ? found.text : 'never', where || 'Of any inbox', '/inboxes');
}

// The inboxes there now, of each kind (unsorted folders, phones plugged in), and how many of their files
// are left to sort (of the ones started)
function inboxesTile(data, tile) {
  // (The user's own: a phone plugged in that isn't one of theirs isn't counted)
  const folders = data.inboxes.filter(inbox => ['drive', 'folder'].includes(inbox.kind));
  const phones = data.inboxes.filter(inbox => inbox.kind === 'phone');
  const all = folders.concat(phones), there = all.filter(inbox => inbox.there).length;
  const value = el('span', {class: 'tile-lines'}, el('span', {}, thereOutOf(folders) + ' unsorted folders'), el('span', {}, thereOutOf(phones) + ' phones'));
  // (Green only with all of them there; some: yellow)
  return tile(!there ? 'none' : there === all.length ? 'ok' : 'warn', 'inbox', 'Inboxes available', value, '', '/inboxes');
}

function homePage(data) {
  const parts = [];
  if (!data.replicas.length) {
    // (A new user's: nothing of theirs yet)
    parts.push(el('div', {class: 'card banner'}, el('div', {}, el('b', {}, data.user + ' has no replicas yet'),
      el('div', {class: 'note'}, 'A replica is a copy of ' + data.user + '\'s files: a folder on this computer, on a disk or in Google Drive. ' +
        'Add two, and they\'re kept in step.')),
      el('a', {class: 'button primary', href: '/replicas#add'}, 'Add a replica')));
  }
  if (data.running) parts.push(runningBanner(data));
  // (Each pair's sync status is on Replicas)
  return parts.concat(summary(data));
}

// What's running, on top of Home, so it's not missed: a sync (which pair), a sort (which inbox) or the
// start menu; where it is, and whether it waits for the user; and the way back to it
function runningBanner(data) {
  const running = data.running, what = running.what || {};
  const pair = what.kind === 'pair' && data.pairs.find(one => isSyncing(one, running, data.user));
  const inbox = what.kind === 'sort' && data.inboxes.find(one => one.path === what.inbox);
  const kind = what.kind === 'pair' ? 'sync' : what.kind === 'sort' ? 'sort' : 'run';
  const head = {sync: 'Sync in progress', sort: 'Sort in progress', run: 'dirdelta is running'}[kind] +
    (running.user && running.user !== data.user ? ' (for ' + running.user + ')' : '');
  const which = pair ? el('div', {class: 'which'}, replicaLabel(pair.a, pair.nameA), '⇄', replicaLabel(pair.b, pair.nameB)) :
    inbox ? el('div', {class: 'which'}, inbox.name) : '';
  const now = running.title ? el('div', {class: 'note'}, (running.waiting ? 'Waiting for you: ' : 'Now: ') + running.title) : '';
  return el('a', {class: 'card banner running', href: '/run'},
    el('span', {class: 'pulse'}),
    el('div', {class: 'what'}, el('b', {class: 'big'}, head), which, now),
    el('span', {class: 'button primary'}, kind === 'run' ? 'Go back to it' : 'Go back to ongoing ' + kind));
}

// With a main replica, the pairs are it with each other one (and the ones added): said above them
function mainNote(data) {
  const main = data.replicas.find(replica => replica.isMain);
  return main ? el('p', {class: 'note'}, 'Every replica is synced with the main one, ', replicaLabel(main.path, main.fullName),
    '. Add another pair below, if you like.') : '';
}

// Adding a pair to sync besides the main replica's: two of the replicas, chosen
function pairAdder(data) {
  if (!data.main || data.replicas.length < 3) return '';
  const pick = () => el('select', {}, data.replicas.map(replica => el('option', {value: replica.path}, replica.fullName)));
  const a = pick(), b = pick();
  // (Starting on two that aren't a pair yet: the first two that aren't the main one)
  const others = data.replicas.map((replica, index) => index).filter(index => !data.replicas[index].isMain);
  a.selectedIndex = others[0] || 0;
  b.selectedIndex = others.length > 1 ? others[1] : Math.min(1, data.replicas.length - 1);
  const note = el('span', {class: 'note'});
  return el('div', {class: 'pairadd'}, el('b', {}, '+ Another pair'), a, '⇄', b,
    el('button', {class: 'small', onclick: async () => {
      const answer = await api('POST', '/api/pairs/add', {a: a.value, b: b.value});
      if (answer.ok) load(); else note.textContent = answer.error;
    }}, 'Add'), note);
}

// The user's replicas: each one's status, adding one; and every two of them, a pair, its sync status and Sync
function replicasPage(data) {
  const local = data.replicas.filter(replica => replica.kind === 'local');
  const drive = data.replicas.filter(replica => replica.kind === 'drive');
  const there = data.replicas.filter(replica => replica.there).length;
  // (A pair a replica of which changed since they were compared isn't known any more, whatever it was then)
  const apart = data.pairs.filter(pair => !isStale(pair) && ['a ahead', 'b ahead', 'branched'].includes(pair.state.kind)).length;
  const unknown = data.pairs.filter(pair => isStale(pair) || pair.state.kind === 'unknown').length;
  const pairs = data.pairs.length ? el('div', {class: 'list'}, data.pairs.map(pair => pairRow(pair, data.running, data.user, data.comparing))) :
    el('p', {class: 'note'}, data.replicas.length ? 'Add another replica: any two are a pair to sync.' : 'Add two replicas: any two are a pair to sync.');
  const other = el('div', {class: 'list'}, el('a', {class: 'item', href: '#', onclick: event => { event.preventDefault(); start({}); }},
    el('span', {class: 'what'}, el('b', {}, 'Sync two other folders once…'), el('span', {class: 'note'}, 'Any two folders, chosen here')),
    el('span', {class: 'go'}, '›')));
  const cards = [];
  if (local.length) cards.push(el('div', {class: 'kindlabel'}, 'On disks'), el('div', {class: 'grid'}, local.map(replicaCard)));
  if (drive.length) cards.push(el('div', {class: 'kindlabel'}, 'In Google Drive'), el('div', {class: 'grid'}, drive.map(replicaCard)));
  // Two parts, each in a block of its own: every two replicas' sync status (what's done here, first), and
  // the replicas themselves
  return [...kindParts([
      {jump: kindJump('pairs', 'sync', 'Sync status', !data.pairs.length ? 'No pair yet' : apart ? apart + ' of ' + data.pairs.length + ' pairs out of step' : unknown ? unknown + ' of ' + data.pairs.length + ' pairs not known' : 'All in step',
        !data.pairs.length || data.pairs.some(pair => pair.state.kind === 'branched') ? 'bad' : apart || unknown ? 'warn' : 'ok'),
       block: kindBlock('pairs', 'sync', 'Sync status', '', mainNote(data),
         data.pairs.length > 1 ? el('div', {class: 'compareall'}, compareMenu(null, '↻ Compare all again')) : '',
         pairs, pairAdder(data), other)},
      {jump: kindJump('replicas', 'replicas', 'Replicas', there + ' out of ' + data.replicas.length + ' available',
        !data.replicas.length || !there ? 'bad' : there < data.replicas.length ? 'warn' : 'ok'),
       block: kindBlock('replicas', 'replicas', 'Replicas', '', ...cards, folderAdder('replica'))}],
      {add: 'replicas'})];
}

// (A link to a part, e.g. Home's to #add, goes to it once it's drawn: once)
let scrolled = false;
function scrollToPart() {
  const part = !scrolled && ['pairs', 'replicas', 'add'].includes(location.hash.slice(1)) ? location.hash.slice(1) : null;
  scrolled = true;
  if (part && document.getElementById(part === 'add' ? 'replicas' : part)) document.getElementById(part === 'add' ? 'replicas' : part).scrollIntoView();
}

async function load() {
  clearTimeout(timer);
  // (A replica's name being typed: the page isn't redrawn under it, until it's saved or cancelled)
  // (Nor while the menu of how to compare a pair is open)
  if (document.querySelector('.namer, .comparemenu:not([hidden])')) {
    timer = setTimeout(load, 2000);
    return;
  }
  let data;
  try {
    data = await api('GET', '/api/home');
  } catch (error) {
    document.getElementById('main').replaceChildren(el('p', {}, error.message));
    return;
  }
  document.getElementById('labels').replaceChildren(labelChip(data.label));
  setReplicaLooks(data.replicas);
  const parts = PAGE === 'replicas' ? replicasPage(data) : homePage(data);
  const open = [...document.querySelectorAll('.pathbutton')].filter(path => path.textContent === path.title).map(path => path.title);
  document.getElementById('main').replaceChildren(...parts);
  // (A path shown whole stays so across the redraws)
  document.querySelectorAll('.pathbutton').forEach(path => { if (open.includes(path.title)) path.textContent = path.title; });
  if (PAGE === 'replicas' && layout() === 'blocks') scrollToPart();
  const busy = data.replicas.some(replica => replica.hashing && replica.hashing.started && replica.hashing.state !== 'done') ||
    (data.comparing || []).some(one => one.doing);
  timer = setTimeout(load, busy ? 2000 : 8000);
}

tabBar(PAGE);
load();
