// app.js
// Runs in the browser. Shows either the "create list" form
// or a single list, depending on the URL.

// Small helper so we don't have to type document.getElementById everywhere.
const $ = (id) => document.getElementById(id);

function show(viewId) {
  ['home-view', 'list-view', 'error-view'].forEach((id) => {
    $(id).hidden = id !== viewId;
  });
  // Lets the CSS adjust the page per view (e.g. hide "New list" on the home page).
  document.body.dataset.view = viewId;
}

function shareUrlFor(slug) {
  return `${window.location.origin}/list/${slug}`;
}

// Copies text to the clipboard. Returns true if it worked.
async function writeClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to the older method below
    }
  }
  // Fallback for older browsers, or a phone opening the app over plain http
  // (e.g. http://192.168.x.x:3000), where navigator.clipboard isn't available.
  const box = document.createElement('textarea');
  box.value = text;
  box.setAttribute('readonly', '');
  box.style.position = 'fixed';
  box.style.opacity = '0';
  document.body.appendChild(box);
  box.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  box.remove();
  return copied;
}

// Copies text to the clipboard and briefly changes the button label.
async function copyText(text, button) {
  const original = button.textContent;
  const copied = await writeClipboard(text);
  button.textContent = copied ? 'Copied!' : 'Copy failed';
  setTimeout(() => (button.textContent = original), 1500);
  return copied;
}

// ---------- Home page: create a list ----------

function setupHome() {
  show('home-view');

  const form = $('create-form');
  const errorBox = $('form-error');
  const submitBtn = form.querySelector('button[type="submit"]');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    form.elements.title.removeAttribute('aria-invalid');

    const data = {
      title: form.elements.title.value.trim(),
      description: form.elements.description.value.trim(),
      capacity: form.elements.capacity.value.trim(),
    };

    if (!data.title) {
      errorBox.textContent = 'Please enter a title.';
      errorBox.hidden = false;
      form.elements.title.setAttribute('aria-invalid', 'true');
      form.elements.title.focus();
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating...';

    try {
      const response = await fetch('/api/lists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || 'Could not create the list.');
      }

      // Show the shareable link
      const url = shareUrlFor(result.slug);
      $('share-link').value = url;
      $('open-link').href = url;
      form.hidden = true;
      $('created').hidden = false;
      document.querySelector('.hero-cta').hidden = true;
      // Move keyboard / screen reader focus to the success message.
      $('created-title').focus();
      form.reset();
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create list';
    }
  });

  $('copy-btn').addEventListener('click', () => {
    copyText($('share-link').value, $('copy-btn'));
  });
}

// ---------- List page: /list/<slug> ----------

// Sends a request to our API and returns the JSON reply.
// Throws an Error with the server's message if something went wrong.
async function api(method, url, body) {
  const options = { method };
  if (body) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  let data = {};
  try {
    data = await response.json();
  } catch {
    // the reply wasn't JSON; fall through to the generic message
  }
  if (!response.ok) {
    throw new Error(data.error || 'Something went wrong. Please try again.');
  }
  return data;
}

// type is 'success' (green), 'info' (yellow) or 'error' (red).
function showMessage(text, type) {
  const box = $('join-message');
  box.textContent = text;
  box.className = `message ${type}`;
  box.hidden = false;
}

function hideMessage() {
  $('join-message').hidden = true;
}

// Fills an <ol> with names, marking the current browser's entry with "You".
function renderPeople(listId, emptyId, people) {
  const ol = $(listId);
  ol.innerHTML = '';
  for (const person of people) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = person.name;
    li.appendChild(name);
    if (person.isMe) {
      li.className = 'is-me';
      const badge = document.createElement('span');
      badge.className = 'you';
      badge.textContent = 'You';
      li.appendChild(badge);
    }
    ol.appendChild(li);
  }
  $(emptyId).hidden = people.length > 0;
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

// Capacity indicator: "3 / 5 spots filled", a progress bar and a status chip.
function renderCapacity(list) {
  const taken = list.confirmed.length;
  const waiting = list.waitlist.length ? ` · ${list.waitlist.length} waiting` : '';
  const chip = $('capacity-chip');
  const bar = $('capacity-bar');

  if (!list.capacity) {
    $('list-capacity').textContent = `${taken} ${taken === 1 ? 'person' : 'people'} joined`;
    $('confirmed-count').textContent = taken;
    chip.textContent = 'Unlimited spots';
    chip.className = 'chip';
    $('capacity-meter').hidden = true;
    $('join-hint').textContent = 'Add your name to join. There is no limit on this list.';
    return;
  }

  const spotsLeft = Math.max(list.capacity - taken, 0);
  const percent = Math.min(100, Math.round((taken / list.capacity) * 100));
  $('list-capacity').textContent =
    `${taken} / ${plural(list.capacity, 'spot')} filled${waiting}`;
  $('confirmed-count').textContent = `${taken} / ${list.capacity}`;
  $('capacity-meter').hidden = false;
  bar.style.width = `${percent}%`;

  if (spotsLeft === 0) {
    chip.textContent = 'Full · waitlist open';
    chip.className = 'chip danger';
    bar.className = 'meter-bar full';
    $('join-hint').textContent = "This list is full. Join now and you'll be added to the waitlist in order.";
  } else {
    chip.textContent = `${plural(spotsLeft, 'spot')} left`;
    chip.className = percent >= 80 ? 'chip warning' : 'chip success';
    bar.className = percent >= 80 ? 'meter-bar almost' : 'meter-bar';
    $('join-hint').textContent = `${plural(spotsLeft, 'spot')} left. Add your name to grab one!`;
  }
}

// Draws the whole list page from the data the server sent.
function renderList(list) {
  document.title = `${list.title} · SlotSync`;
  // textContent (not innerHTML) keeps user input safe from HTML injection.
  $('list-title').textContent = list.title;
  $('list-description').textContent = list.description;
  $('list-description').hidden = !list.description;

  renderCapacity(list);

  renderPeople('confirmed-list', 'confirmed-empty', list.confirmed);
  renderPeople('waitlist-list', 'waitlist-empty', list.waitlist);
  $('waitlist-count').textContent = list.waitlist.length;
  // Unlimited lists never need a waitlist, so hide it unless someone is on it.
  $('waitlist-card').hidden = !list.capacity && list.waitlist.length === 0;

  // Show the join form, or this browser's own entry if it already joined.
  const me = list.me;
  $('join-form').hidden = Boolean(me);
  $('my-entry').hidden = !me;
  if (me) {
    const confirmed = me.status === 'confirmed';
    $('my-entry').className = `my-entry ${confirmed ? 'is-confirmed' : 'is-waitlisted'}`;
    $('my-badge').textContent = confirmed ? 'Confirmed' : `Waitlist #${me.position}`;
    $('my-badge').className = `chip ${confirmed ? 'success' : 'warning'}`;
    $('my-status').textContent =
      me.status === 'confirmed'
        ? `✅ You're confirmed as "${me.name}".`
        : `⏳ You're #${me.position} on the waitlist as "${me.name}". You'll be moved up automatically if a spot opens.`;
    // Don't overwrite the name box while the user is typing in it.
    if (document.activeElement !== $('edit-name')) {
      $('edit-name').value = me.name;
    }
  }
}

// Opens a live connection to the server. onUpdate(list) is called every time
// the list changes. The browser's EventSource reconnects by itself after a
// network drop; if it gives up completely, we start a new one after 3 seconds.
function connectLive(baseUrl, onUpdate) {
  const status = $('live-status');
  let source;

  function connect() {
    source = new EventSource(`${baseUrl}/events`);

    source.addEventListener('open', () => {
      status.textContent = 'Live';
      status.className = 'live connected';
    });

    source.addEventListener('update', (event) => {
      onUpdate(JSON.parse(event.data));
    });

    source.addEventListener('error', () => {
      status.textContent = 'Reconnecting…';
      status.className = 'live reconnecting';
      if (source.readyState === EventSource.CLOSED) {
        setTimeout(connect, 3000);
      }
    });
  }

  connect();
}

// Disables a button while a request is running, so double clicks don't send twice.
// Errors are shown with showError (the join message box by default).
async function whileBusy(button, busyText, work, showError = (text) => showMessage(text, 'error')) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = busyText;
  try {
    await work();
  } catch (err) {
    showError(err.message);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

// ---------- Exports ----------

// WhatsApp formatting: *bold*, numbered lines, blank lines between sections.
function whatsappText(list) {
  const lines = [`*${list.title}*`, ''];

  const count = list.capacity
    ? `${list.confirmed.length}/${list.capacity}`
    : `${list.confirmed.length}`;
  lines.push(`✅ *Confirmed (${count})*`);
  if (list.confirmed.length === 0) lines.push('No one yet');
  list.confirmed.forEach((person, i) => lines.push(`${i + 1}. ${person.name}`));

  lines.push('', `⏳ *Waitlist (${list.waitlist.length})*`);
  if (list.waitlist.length === 0) lines.push('No one waiting');
  list.waitlist.forEach((person, i) => lines.push(`${i + 1}. ${person.name}`));

  lines.push('', `Join here: ${shareUrlFor(list.slug)}`);
  return lines.join('\n');
}

// One CSV cell. Values with commas, quotes or line breaks are wrapped in
// quotes, and quotes inside are doubled:  Smith, "JJ"  ->  "Smith, ""JJ"""
function csvCell(value) {
  let text = String(value);
  // Stop spreadsheet apps from running a name like "=SUM(A1)" as a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

function listToCsv(list) {
  const rows = [['Name', 'Status', 'Position']];
  list.confirmed.forEach((person, i) => rows.push([person.name, 'Confirmed', i + 1]));
  list.waitlist.forEach((person, i) => rows.push([person.name, 'Waitlisted', i + 1]));
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// "Yoga Class" -> "Yoga-Class-aB3xK9_q.csv" (keeps Hindi/Tamil letters).
function exportFileName(list, extension) {
  const safeTitle = list.title
    .replace(/[\\/:*?"<>|,;'\u0000-\u001f]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);
  return `${safeTitle || 'slotsync'}-${list.slug}.${extension}`;
}

// Saves a Blob as a file using a temporary download link.
function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function showExportMessage(text, type) {
  const box = $('export-message');
  box.textContent = text;
  box.className = `message ${type}`;
  box.hidden = false;
}

async function setupList(slug) {
  const baseUrl = `/api/lists/${encodeURIComponent(slug)}`;

  // Remembers our own status so we can notice a promotion from the waitlist.
  let lastStatus = null;
  // The latest copy of the list, used by the export buttons.
  let currentList = null;
  function update(list) {
    const newStatus = list.me ? list.me.status : null;
    if (lastStatus === 'waitlisted' && newStatus === 'confirmed') {
      showMessage('🎉 Good news! A spot opened up and you have been moved off the waitlist. Your spot is confirmed.', 'success');
    }
    lastStatus = newStatus;
    currentList = list;
    renderList(list);
  }

  try {
    const response = await fetch(baseUrl);
    if (!response.ok) {
      show('error-view');
      return;
    }
    update(await response.json());
    show('list-view');
  } catch {
    $('error-message').textContent = 'Could not load the list. Please try again.';
    show('error-view');
    return;
  }

  connectLive(baseUrl, update);

  const url = shareUrlFor(slug);
  $('list-share-link').value = url;
  $('list-copy-btn').addEventListener('click', () => {
    copyText(url, $('list-copy-btn'));
  });

  // Join
  $('join-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const button = event.target.querySelector('button');
    if (button.disabled) return;
    hideMessage();

    const name = $('join-name').value.trim();
    if (!name) {
      showMessage('Please enter your name.', 'error');
      $('join-name').focus();
      return;
    }

    whileBusy(button, 'Joining...', async () => {
      const result = await api('POST', `${baseUrl}/join`, { name });
      update(result.list);
      $('join-name').value = '';

      if (result.alreadyJoined) {
        showMessage("You're already on this list.", 'info');
      } else if (result.me.status === 'confirmed') {
        showMessage("🎉 You're in! Your spot is confirmed.", 'success');
      } else {
        showMessage(
          `This list is full, so you've been added to the waitlist (#${result.me.position}). ` +
            "We'll move you up automatically if a spot opens.",
          'info'
        );
      }
    });
  });

  // Change name
  $('edit-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const button = event.target.querySelector('button');
    if (button.disabled) return;
    hideMessage();

    const name = $('edit-name').value.trim();
    if (!name) {
      showMessage('Please enter your name.', 'error');
      $('edit-name').focus();
      return;
    }

    whileBusy(button, 'Saving...', async () => {
      const result = await api('PATCH', `${baseUrl}/me`, { name });
      update(result.list);
      showMessage('Your name has been updated.', 'success');
    });
  });

  // Leave
  $('leave-btn').addEventListener('click', () => {
    const button = $('leave-btn');
    if (button.disabled) return;
    if (!confirm('Are you sure you want to leave this list?')) return;
    hideMessage();

    whileBusy(button, 'Leaving...', async () => {
      const result = await api('DELETE', `${baseUrl}/me`);
      update(result.list);
      const promotedText = result.promoted
        ? ` ${result.promoted} has been moved from the waitlist to confirmed.`
        : '';
      showMessage(`You've left the list.${promotedText}`, 'success');
    });
  });

  // Export: WhatsApp text
  $('whatsapp-btn').addEventListener('click', async () => {
    const copied = await copyText(whatsappText(currentList), $('whatsapp-btn'));
    if (copied) {
      showExportMessage('✅ Copied! Paste it into a WhatsApp chat.', 'success');
    } else {
      showExportMessage("Couldn't copy automatically. Please try again or copy the list by hand.", 'error');
    }
  });

  // Export: CSV ("\uFEFF" at the start helps Excel read Hindi/Tamil names correctly)
  $('csv-btn').addEventListener('click', () => {
    const blob = new Blob(['\uFEFF' + listToCsv(currentList)], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, exportFileName(currentList, 'csv'));
    showExportMessage('CSV downloaded.', 'success');
  });

  // Export: PDF (made by the server). If the PDF fonts can't show some characters,
  // offer the browser's own "Print / Save as PDF" instead.
  $('pdf-btn').addEventListener('click', () => {
    const button = $('pdf-btn');
    if (button.disabled) return;
    $('export-message').hidden = true;
    $('print-btn').hidden = true;

    const showError = (text) => showExportMessage(text, 'error');
    whileBusy(button, 'Preparing PDF...', async () => {
      const response = await fetch(`${baseUrl}/pdf`);
      if (!response.ok) {
        let data = {};
        try {
          data = await response.json();
        } catch {
          // not JSON
        }
        if (data.unsupported) {
          showExportMessage(data.error, 'info');
          $('print-btn').hidden = false;
          return;
        }
        throw new Error(data.error || 'Could not create the PDF. Please try again.');
      }
      downloadBlob(await response.blob(), exportFileName(currentList, 'pdf'));
      showExportMessage('PDF downloaded.', 'success');
    }, showError);
  });

  $('print-btn').addEventListener('click', () => window.print());
}

// ---------- Start ----------

const match = window.location.pathname.match(/^\/list\/([A-Za-z0-9_-]+)\/?$/);
if (match) {
  setupList(match[1]);
} else {
  setupHome();
}
