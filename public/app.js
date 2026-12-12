// Client screen: live gallery for the active session. Full selection UI arrives in chunk 2.
const grid = document.getElementById('grid');
const empty = document.getElementById('empty');
const info = document.getElementById('session-info');
const shown = new Set();

function addPhoto(photo) {
  if (shown.has(photo.id)) return;
  shown.add(photo.id);
  const li = document.createElement('li');
  const img = document.createElement('img');
  img.src = photo.thumbUrl;
  img.alt = 'Photo';
  img.loading = 'lazy';
  li.append(img);
  grid.append(li);
  empty.hidden = true;
}

async function load() {
  const res = await fetch('/api/gallery', { cache: 'no-store' });
  if (!res.ok) return;
  const { session, photos } = await res.json();
  grid.replaceChildren();
  shown.clear();
  info.textContent = session ? `Session ${session.code}` : 'Waiting for a session to start';
  empty.hidden = photos.length > 0;
  photos.forEach(addPhoto);
}

const events = new EventSource('/api/events');
events.addEventListener('photo', (e) => addPhoto(JSON.parse(e.data)));
events.addEventListener('session', load);
events.addEventListener('open', load);

load();
