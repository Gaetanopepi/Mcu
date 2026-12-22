/* Minimal offline cache: network first, cache as the offline fallback. Never
   touches image requests to TMDB — those stay live. */
const CACHE_NAME = "mcu-tracker-v10";
const APP_SHELL = [
  "./",
  "./index.html",
  "./assets/style.css",
  "./assets/data.js",
  "./assets/metadata.js",
  "./assets/upcoming.js",
  "./assets/poster.js",
  "./assets/tmdb.js",
  "./assets/ui.js",
  "./assets/app.js",
  "./manifest.json",
];

// Gli elenchi degli episodi si scaricano solo quando qualcuno apre il pannello
// di una serie. Stale-while-revalidate: si risponde subito con la copia in
// cache — così riaprire lo stesso pannello è immediato e funziona offline — e
// intanto si va in rete per aggiornarla per la prossima volta.
const STALE_WHILE_REVALIDATE = ["/data/episodes/"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return; // leave TMDB API + image CDN alone
  if (event.request.method !== "GET") return;

  const store = (res) => {
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
    }
    return res;
  };

  if (STALE_WHILE_REVALIDATE.some((path) => url.pathname.includes(path))) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        const network = fetch(event.request).then(store).catch(() => cached);
        if (cached) {
          event.waitUntil(network);   // l'aggiornamento prosegue dopo la risposta
          return cached;
        }
        return network;
      })
    );
    return;
  }

  // Tutto il resto prima dalla rete, cache solo quando la rete non c'è. Il sito
  // si aggiorna da solo ogni notte: servendo prima la cache, chi torna vedrebbe
  // sempre la versione della visita precedente.
  event.respondWith(
    fetch(event.request).then(store)
      // ignoreSearch: offline anche un link con i filtri deve aprire la pagina
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});
