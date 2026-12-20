'use strict';

// Bump the shell version when shipping changes to HTML, icons or the manifest.
const scope = self.registration.scope;
const prefix = 'bolti-clock:' + scope;
const shellCache = prefix + 'shell-1';
const shell = ['index.html', 'manifest.webmanifest', 'icons/clock-180.png',
  'icons/clock-192.png', 'icons/clock-512.png', 'icons/clock-maskable.png'];
const url = path => new URL(path, scope).href;
const shellURLs = new Set(shell.map(url));

// Match fetchVoiceAsset's version exactly. Reuse recordings across shell updates.
const voiceVersion = '4';
const voiceCache = prefix + 'voices-' + voiceVersion;
const voiceURLs = new Set();
for (const folder of ['voice/ur/', 'voice/', 'voice/en/']) {
  const files = ['timings.json'];
  for (let hour = 1; hour <= 12; hour++) {
    files.push(String(hour).padStart(2, '0') + '.mp3');
  }
  for (const file of files) voiceURLs.add(url(folder + file + '?v=' + voiceVersion));
}

async function downloadVoice(cache, asset, serve = false) {
  const response = await fetch(asset);
  if (response.status !== 200 || response.headers.get('content-type')?.includes('text/html')) {
    throw new Error('Could not download ' + asset);
  }
  await cache.put(asset, serve ? response.clone() : response);
  if (serve) return response;
}

async function installClock() {
  const app = await caches.open(shellCache);
  await app.addAll([...shellURLs].map(asset => new Request(asset, { cache: 'reload' })));

  // Save each completed file so an interrupted first download can resume.
  const recordings = await caches.open(voiceCache);
  const saved = new Set((await recordings.keys()).map(request => request.url));
  const missing = [...voiceURLs].filter(asset => !saved.has(asset));
  for (let i = 0; i < missing.length; i += 4) {
    await Promise.all(missing.slice(i, i + 4).map(async asset => {
      try {
        await downloadVoice(recordings, asset);
      } catch {
        await downloadVoice(recordings, asset);
      }
    }));
  }
  await self.skipWaiting();
}

self.addEventListener('install', event => event.waitUntil(installClock()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  const names = await caches.keys();
  await Promise.all(names
    .filter(name => name.startsWith(prefix) && name !== shellCache && name !== voiceCache)
    .map(name => caches.delete(name)));
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (voiceURLs.has(request.url)) {
    event.respondWith((async () => {
      const cache = await caches.open(voiceCache);
      return (await cache.match(request)) || downloadVoice(cache, request.url, true);
    })());
    return;
  }

  const target = new URL(request.url);
  target.search = '';
  const asset = target.href === scope ? url('index.html') : target.href;
  if (shellURLs.has(asset)) {
    event.respondWith(caches.match(asset, { cacheName: shellCache })
      .then(cached => cached || fetch(request)));
  }
});
