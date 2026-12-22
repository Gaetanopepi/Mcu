/* ============================================================
   MARVEL ULTIMATE FAN TRACKER — app logic
   TRACKER_DATA is provided by data.js, TMDB_METADATA by metadata.js
   (baked at build time — see scripts/fetch_tmdb_metadata.py), and
   image-URL helpers by tmdb.js.
   ============================================================ */
(function(){
  "use strict";

  const STORAGE_KEY = "mcu-tracker-state-v1";

  const CATEGORY_META = {
    "MCU":                 { icon: "🛡️", label: "MCU — Saga cinematografica",         color: "#ed1d24" },
    "MCU Disney+":         { icon: "✨", label: "MCU — Serie Disney+",                 color: "#f2c94c" },
    "MCU TV":              { icon: "📡", label: "MCU — Serie TV (era ABC)",            color: "#4f8ef7" },
    "MCU Animated":        { icon: "🎞️", label: "MCU — Animazione",                    color: "#9b6bd9" },
    "MCU Bonus":           { icon: "🎬", label: "MCU — Cortometraggi bonus",           color: "#3ddc97" },
    "MCU/Multiverse":      { icon: "🌌", label: "MCU / Multiverso",                    color: "#e67e22" },
    "Defenders":           { icon: "🥊", label: "Saga dei Defenders (Netflix)",        color: "#c0392b" },
    "Fox X-Men":           { icon: "🧬", label: "Universo X-Men (Fox)",                color: "#f39c12" },
    "Raimiverse":          { icon: "🕷️", label: "Trilogia di Sam Raimi",               color: "#2980b9" },
    "Webbverse":           { icon: "🕸️", label: "The Amazing Spider-Man (Webb)",       color: "#8e44ad" },
    "Spider-Verse":        { icon: "🌀", label: "Spider-Verse (animazione)",           color: "#e91e63" },
    "Sony":                { icon: "☠️", label: "Universo Spider-Man Sony",            color: "#5c6b7a" },
    "Sony/MCU Adjacent":   { icon: "📰", label: "Sony / affini all'MCU",               color: "#16a085" },
    "Animated Multiverse": { icon: "📺", label: "Multiverso animato",                  color: "#d35400" },
    "Bonus":               { icon: "🍿", label: "Cortometraggi bonus (Team Thor & co.)", color: "#27ae60" },
    "Marvel TV Extended":  { icon: "📼", label: "Universo TV Marvel esteso",           color: "#8a8a99" },
    "Legacy":              { icon: "🧟", label: "Marvel classico (pre-MCU)",           color: "#95a5a6" },
  };
  const CATEGORY_ORDER = [
    "MCU","MCU Disney+","MCU TV","MCU Animated","MCU Bonus","MCU/Multiverse",
    "Defenders","Fox X-Men","Raimiverse","Webbverse","Spider-Verse","Sony",
    "Sony/MCU Adjacent","Animated Multiverse","Bonus","Marvel TV Extended","Legacy"
  ];
  const PRIORITY_ORDER = ["Essential","Recommended","Optional","Bonus"];
  const PRIORITY_LABEL = { Essential:"Essenziale", Recommended:"Consigliato", Optional:"Opzionale", Bonus:"Bonus" };
  const FORMAT_ICON  = { "Movie":"🎥", "TV":"📺", "Special":"🎁", "TV/Special":"🎞️" };
  const FORMAT_LABEL = { "Movie":"Film", "TV":"Serie TV", "Special":"Speciale", "TV/Special":"Speciale TV" };
  const MCU_CATEGORIES = new Set(["MCU","MCU Disney+","MCU TV","MCU Animated","MCU Bonus","MCU/Multiverse"]);

  const MILESTONES = [
    { min: 0,   label: "🔰 Recluta S.H.I.E.L.D." },
    { min: 25,  label: "🛡️ Avenger in Addestramento" },
    { min: 50,  label: "⚡ Eroe Certificato" },
    { min: 75,  label: "💠 Guardiano del Multiverso" },
    { min: 100, label: "🧤 Portatore del Guanto" },
  ];

  // ---------------- persisted state ----------------
  let state = loadState();

  // Formato dello stato in corso: ogni spunta è { at: "<ISO>" } invece di
  // `true`, così esiste la data in cui una cosa è stata vista. `at` può essere
  // null: significa "visto, data ignota" — è quello che diventa una spunta
  // salvata prima che il formato esistesse.
  const STATE_VERSION = 2;

  function nowISO(){ return new Date().toISOString(); }

  /**
   * Segna una voce come vista senza toccare una data già registrata.
   * Serve alle operazioni in blocco ("segna tutti visti", una serie intera):
   * non devono riscrivere il giorno in cui hai visto gli episodi che avevi
   * già spuntato. Togliendo la spunta la voce viene cancellata, quindi
   * rimetterla scrive naturalmente una data nuova.
   */
  function markSeen(map, key){
    if(!map[key]) map[key] = { at: nowISO() };
    return map[key];
  }

  /** true (formato 1) -> { at: null }. Assente o false resta assente. */
  function migrateSeenMap(map){
    const out = {};
    Object.keys(map || {}).forEach(k=>{
      const v = map[k];
      if(v === true){ out[k] = { at: null }; return; }
      if(v && typeof v === "object"){
        out[k] = { at: typeof v.at === "string" ? v.at : null };
      }
      // false, null, 0, "" : non visto, non si porta dietro niente
    });
    return out;
  }

  /**
   * Porta al formato corrente uno stato di qualsiasi versione. Gira sia sul
   * localStorage all'avvio sia su un file importato, perché i backup che gli
   * utenti hanno già sul disco sono nel formato vecchio.
   */
  function migrateState(s){
    s.watched = migrateSeenMap(s.watched);
    const eps = {};
    Object.keys(s.episodes || {}).forEach(id=>{ eps[id] = migrateSeenMap(s.episodes[id]); });
    s.episodes = eps;
    return s;
  }

  function loadState(){
    try{
      const raw = localStorage.getItem(STORAGE_KEY);
      if(!raw) throw new Error("empty");
      const parsed = JSON.parse(raw);
      const merged = Object.assign({ watched:{}, episodes:{}, collapsed:{}, hoursPerDay:2 }, parsed);
      pruneLegacyCollapsed(merged);
      const prima = JSON.stringify(merged);
      const migrato = migrateState(merged);
      // La conversione si scrive subito: altrimenti resterebbe solo in memoria
      // fino alla prima spunta, e chi apre il sito senza toccare niente si
      // porterebbe dietro il formato vecchio all'infinito.
      if(JSON.stringify(migrato) !== prima){
        localStorage.setItem(STORAGE_KEY, JSON.stringify(migrato));
      }
      return migrato;
    }catch(e){
      return { watched:{}, episodes:{}, collapsed:{}, hoursPerDay:2 };
    }
  }
  /**
   * Prima che esistessero i raggruppamenti multipli, lo stato di chiusura era
   * indicizzato per sola categoria ("MCU"); ora la chiave è composta
   * ("universe:MCU"). Le vecchie non vengono più lette da nessuno: si tolgono
   * una volta sola, così il localStorage non si porta dietro residui.
   */
  function pruneLegacyCollapsed(s){
    Object.keys(s.collapsed || {}).forEach(k=>{
      if(!k.includes(":")) delete s.collapsed[k];
    });
  }

  function saveState(){
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  const filters = {
    search: "",
    priorities: new Set(),
    formats: new Set(),
    status: "all",   // all | watched | unwatched
    mcuOnly: false,
    sort: "order",
    groupBy: "continuity",
    groupSeasons: false,
    sagas: new Set(),
    phases: new Set(),
  };

  // ---------------- filtri nell'URL ----------------
  // I filtri stanno nella query string così una vista si può linkare, mettere
  // nei preferiti e ritrovare col tasto Indietro. Il progresso no: quello è
  // dell'utente e resta nel localStorage, non in un indirizzo condivisibile.
  const SAGA_VALUES  = ["Infinity Saga", "Multiverse Saga", "none"];
  const PHASE_VALUES = ["1", "2", "3", "4", "5", "6", "none"];
  const STATUS_VALUES = ["all", "watched", "unwatched"];
  const SORT_VALUES = ["order", "release-asc", "release-desc", "priority",
                       "rating", "hours-asc", "alpha"];
  // I link condivisi prima di questa versione portano i vecchi nomi: si
  // traducono invece di ricadere sul default, altrimenti un indirizzo già
  // mandato a qualcuno smetterebbe di mostrare la vista promessa.
  const SORT_ALIASES = { "year-asc": "release-asc", "year-desc": "release-desc",
                         "hours-desc": "hours-asc" };

  /** I valori di un insieme nell'ordine canonico, così lo stesso filtro
   *  produce sempre lo stesso URL da condividere. */
  function orderedCsv(order, set){
    return order.filter(v => set.has(v)).join(",");
  }

  function filtersToQuery(){
    const p = new URLSearchParams();
    // I default non si scrivono: senza filtri l'indirizzo resta pulito.
    if(filters.search) p.set("q", filters.search);
    if(filters.sort !== "order") p.set("s", filters.sort);
    if(filters.groupBy !== "continuity") p.set("g", filters.groupBy);
    if(filters.status !== "all") p.set("st", filters.status);
    if(filters.mcuOnly) p.set("mcu", "1");
    if(filters.groupSeasons) p.set("gs", "1");
    if(filters.priorities.size) p.set("p", orderedCsv(PRIORITY_ORDER, filters.priorities));
    if(filters.formats.size) p.set("f", orderedCsv(Object.keys(FORMAT_ICON), filters.formats));
    if(filters.sagas.size) p.set("sg", orderedCsv(SAGA_VALUES, filters.sagas));
    if(filters.phases.size) p.set("ph", orderedCsv(PHASE_VALUES, filters.phases));
    // La virgola è un carattere legale in un valore di query e non separa
    // niente: lasciarla codificata come %2C renderebbe solo più brutto un
    // indirizzo fatto per essere incollato in chat. Alla rilettura
    // URLSearchParams la tratta comunque come testo.
    return p.toString().replace(/%2C/g, ",");
  }

  /**
   * Legge i filtri dalla query string. Ogni valore viene confrontato con
   * quelli ammessi: un indirizzo scritto a mano, o rimasto in giro da una
   * versione precedente, non deve poter mettere l'interfaccia in uno stato
   * che nessun controllo saprebbe più rappresentare.
   */
  function readFiltersFromUrl(){
    const p = new URLSearchParams(location.search);
    const one = (key, ammessi, fallback) => {
      const v = p.get(key);
      return (v && ammessi.includes(v)) ? v : fallback;
    };
    const many = (key, ammessi, set) => {
      set.clear();
      (p.get(key) || "").split(",").forEach(v=>{ if(ammessi.includes(v)) set.add(v); });
    };

    filters.search = (p.get("q") || "").trim();
    const sortRaw = p.get("s");
    filters.sort = SORT_VALUES.includes(sortRaw) ? sortRaw
                 : (SORT_ALIASES[sortRaw] || "order");
    filters.groupBy = one("g", Object.keys(GROUPINGS), "continuity");
    filters.status = one("st", STATUS_VALUES, "all");
    filters.mcuOnly = p.get("mcu") === "1";
    filters.groupSeasons = p.get("gs") === "1";
    many("p", PRIORITY_ORDER, filters.priorities);
    many("f", Object.keys(FORMAT_ICON), filters.formats);
    many("sg", SAGA_VALUES, filters.sagas);
    many("ph", PHASE_VALUES, filters.phases);
  }

  /**
   * Riporta i controlli sullo schermo a combaciare con `filters`. Serve
   * all'avvio, quando i filtri arrivano da un link, e al tasto Indietro:
   * senza, le chip resterebbero spente su una vista che invece è filtrata.
   */
  function syncControlsToFilters(){
    $("#search-input").value = filters.search;
    $("#sort-select").value = filters.sort;
    $("#groupby-select").value = filters.groupBy;
    $("#btn-mcu-only").dataset.active = String(filters.mcuOnly);
    $("#btn-group-seasons").dataset.active = String(filters.groupSeasons);
    const accendi = (sel, attr, set) => {
      document.querySelectorAll(sel).forEach(c=>{
        c.classList.toggle("active", set.has(c.dataset[attr]));
      });
    };
    accendi("#priority-chips .chip", "priority", filters.priorities);
    accendi("#format-chips .chip", "format", filters.formats);
    accendi("#saga-chips .chip", "saga", filters.sagas);
    accendi("#phase-chips .chip", "phase", filters.phases);
    document.querySelectorAll("#status-chips .chip").forEach(c=>{
      c.classList.toggle("active", c.dataset.status === filters.status);
    });
  }

  /**
   * @param {boolean} discreto true per una scelta netta (raggruppamento,
   *   ordinamento, stato): quelle meritano una voce di cronologia. Tutto il
   *   resto sostituisce l'ultima, altrimenti ogni tasto premuto nella ricerca
   *   lascerebbe un passo indietro da rifare.
   */
  /** Ripiego per la copia dove navigator.clipboard non è disponibile. */
  function copiaConSelezione(testo){
    const ta = document.createElement("textarea");
    ta.value = testo;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if(!ok) throw new Error("copia rifiutata");
  }

  function syncUrl(discreto){
    const query = filtersToQuery();
    const url = location.pathname + (query ? "?" + query : "") + location.hash;
    if(discreto) history.pushState(null, "", url);
    else history.replaceState(null, "", url);
  }

  // ---------------- baked TMDB metadata (loaded once, synchronously) ----------------
  // resolved[itemId] -> { ok, mediaType, tmdbId, posterPath, backdropPath, overview,
  //                       voteAverage, releaseDate/firstAirDate, providers, episodes? }
  const resolved = {};
  const expandedItems = new Set();   // episodi aperti, non persistito
  const expandedSeries = new Set();  // serie raggruppate aperte, non persistito

  function loadMetadata(){
    const items = (typeof TMDB_METADATA !== "undefined" && TMDB_METADATA.items) || {};
    Object.keys(items).forEach(id=>{ resolved[id] = items[id]; });
  }

  // ---------------- DOM refs ----------------
  const $ = (sel) => document.querySelector(sel);
  const categoriesRoot = $("#categories-root");
  const noResultsEl = $("#no-results");

  // ---------------- episodi: elenco a richiesta ----------------
  // Gli elenchi degli episodi sono tre quarti dei metadati e servono solo a chi
  // apre il pannello di una serie: stanno in data/episodes/{id}.json e si
  // scaricano al primo clic. Qui restano l'esito e le richieste in volo.
  const episodeCache = new Map();    // id -> array di episodi
  const episodePending = new Map();  // id -> promessa in corso, per non chiedere due volte

  function episodeCountOf(item){
    const r = resolved[item.id];
    return (r && r.ok && r.episodeCount) || 0;
  }

  /**
   * I numeri degli episodi di una serie. Con l'elenco scaricato sono quelli
   * veri; senza, si ricavano dal conteggio — TMDB numera le stagioni da 1 in
   * avanti, e questo basta per spuntare o de-spuntare tutto senza aspettare
   * nessun file.
   */
  function episodeNumbers(item){
    const cached = episodeCache.get(item.id);
    if(cached) return cached.map(e=>e.number);
    return Array.from({ length: episodeCountOf(item) }, (_, i)=> i + 1);
  }

  function loadEpisodes(item){
    if(episodeCache.has(item.id)) return Promise.resolve(episodeCache.get(item.id));
    if(episodePending.has(item.id)) return episodePending.get(item.id);
    const p = fetch(`./data/episodes/${item.id}.json`)
      .then(res=>{
        if(!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(eps=>{
        episodeCache.set(item.id, eps);
        episodePending.delete(item.id);
        return eps;
      })
      .catch(err=>{
        episodePending.delete(item.id);
        throw err;
      });
    episodePending.set(item.id, p);
    return p;
  }

  // ---------------- hour math (episode-aware) ----------------
  function itemHourBreakdown(item){
    const r = resolved[item.id];
    const count = episodeCountOf(item);
    const hours = (r && r.ok && r.episodeHours) || 0;
    if(count && hours > 0){
      const epsState = state.episodes[item.id] || {};
      const cached = episodeCache.get(item.id);
      let watchedCount = 0, watchedH = 0;
      if(cached){
        // elenco già scaricato: durate esatte, episodio per episodio
        cached.forEach(e=>{
          if(epsState[e.number]){ watchedCount++; watchedH += (e.runtime||0)/60; }
        });
      } else {
        // senza elenco si usa la durata media della stagione: il conteggio
        // resta esatto, le ore viste sono una stima che si corregge da sola
        // appena il pannello viene aperto. Il calcolo non dipende mai da un
        // fetch: senza rete la checklist funziona comunque.
        watchedCount = Math.min(count, Object.keys(epsState).filter(k=>epsState[k]).length);
        watchedH = hours * (watchedCount / count);
      }
      return { total: hours, watched: watchedH, granular:true, watchedCount, totalCount: count };
    }
    // Per i film vale la durata TMDB, come per gli episodi; item.hours è la
    // stima di partenza e resta il ripiego.
    const total = (r && r.ok && r.runtime > 0) ? r.runtime / 60 : item.hours;
    return { total, watched: state.watched[item.id] ? total : 0, granular:false };
  }

  function computeStats(items){
    let totalHours = 0, watchedHours = 0, watchedTitles = 0;
    items.forEach(i=>{
      const b = itemHourBreakdown(i);
      totalHours += b.total;
      watchedHours += b.watched;
      if(state.watched[i.id]) watchedTitles++;
    });
    return { totalTitles: items.length, watchedTitles, totalHours, watchedHours, remainingHours: totalHours - watchedHours };
  }

  function fmtNum(n, decimals){
    // `decimals||1` trattava lo zero come "non passato", perché 0 è falsy:
    // chiedere zero decimali ne otteneva uno.
    const d = (decimals === undefined) ? 1 : decimals;
    return n.toLocaleString("it-IT", { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  /**
   * Chiave di confronto per la ricerca: minuscole, senza diacritici e senza
   * la punteggiatura che separa le parole nei titoli Marvel. Serve perché
   * nessuno digita il trattino: "spiderman" deve trovare "Spider-Man",
   * "avengers endgame" deve trovare "Avengers: Endgame".
   */
  function searchKey(s){
    return String(s)
      .normalize("NFD").replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .replace(/['’\-.:,!?*]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function escapeHtml(s){
    return String(s).replace(/[&<>"']/g, c=>({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  }

  // ---------------- watched toggling (episode-aware) ----------------
  function syncSeasonWatchedFlag(item){
    const count = episodeCountOf(item);
    if(!count) return;
    const epsState = state.episodes[item.id] || {};
    const watched = episodeNumbers(item).filter(n => epsState[n]).length;
    if(watched === count) markSeen(state.watched, item.id); else delete state.watched[item.id];
  }

  function toggleWatched(item){
    const willWatch = !state.watched[item.id];
    if(willWatch) markSeen(state.watched, item.id); else delete state.watched[item.id];
    if(episodeCountOf(item)){
      if(!state.episodes[item.id]) state.episodes[item.id] = {};
      episodeNumbers(item).forEach(n=>{
        if(willWatch) markSeen(state.episodes[item.id], n);
        else delete state.episodes[item.id][n];
      });
    }
    saveState();
    renderDashboard();
    renderList();
  }

  /** Come toggleWatched ma senza salvare/ridisegnare: per operazioni in blocco. */
  function toggleWatchedSilently(item, watch){
    if(watch) markSeen(state.watched, item.id); else delete state.watched[item.id];
    if(episodeCountOf(item)){
      if(!state.episodes[item.id]) state.episodes[item.id] = {};
      episodeNumbers(item).forEach(n=>{
        if(watch) markSeen(state.episodes[item.id], n);
        else delete state.episodes[item.id][n];
      });
    }
  }

  function toggleEpisodeWatched(item, epNumber){
    if(!state.episodes[item.id]) state.episodes[item.id] = {};
    if(state.episodes[item.id][epNumber]) delete state.episodes[item.id][epNumber];
    else markSeen(state.episodes[item.id], epNumber);
    syncSeasonWatchedFlag(item);
    saveState();
    renderDashboard();
    renderList();
  }

  function markAllEpisodes(item, watch){
    if(!episodeCountOf(item)) return;
    if(!state.episodes[item.id]) state.episodes[item.id] = {};
    episodeNumbers(item).forEach(n=>{
      if(watch) markSeen(state.episodes[item.id], n);
      else delete state.episodes[item.id][n];
    });
    syncSeasonWatchedFlag(item);
    saveState();
    renderDashboard();
    renderList();
  }

  // ---------------- dashboard ----------------
  function renderDashboard(){
    const stats = computeStats(TRACKER_DATA);
    const pct = stats.totalHours > 0 ? (stats.watchedHours/stats.totalHours*100) : 0;

    $("#stat-total-titles").textContent = stats.totalTitles;
    $("#stat-watched-titles").textContent = stats.watchedTitles;
    $("#stat-total-hours").textContent = fmtNum(stats.totalHours,1);
    $("#stat-watched-hours").textContent = fmtNum(stats.watchedHours,1);
    $("#stat-remaining-hours").textContent = fmtNum(stats.remainingHours,1);

    const hpd = state.hoursPerDay;
    const daysRemaining = hpd > 0 ? stats.remainingHours / hpd : 0;
    $("#stat-days-remaining").textContent = fmtNum(daysRemaining,0);
    $("#hours-per-day-val").textContent = fmtNum(hpd,1);

    if(stats.remainingHours <= 0){
      $("#pace-eta").textContent = "Hai completato l'intero multiverso. 🎉";
    } else {
      const eta = new Date();
      eta.setDate(eta.getDate() + Math.ceil(daysRemaining));
      $("#pace-eta").textContent = "Fine prevista: " + fmtDate(eta);
    }
    renderRealPace(stats.remainingHours);

    const circumference = 2 * Math.PI * 60;
    const fill = $("#gauge-fill");
    fill.style.strokeDasharray = circumference;
    fill.style.strokeDashoffset = circumference - (circumference * pct/100);
    if(pct >= 100) fill.style.stroke = "#3ddc97";
    else if(pct >= 50) fill.style.stroke = "#f2c94c";
    else fill.style.stroke = "#ed1d24";
    $("#gauge-pct").textContent = fmtNum(pct,0) + "%";

    let current = MILESTONES[0];
    MILESTONES.forEach(m=>{ if(pct >= m.min) current = m; });
    $("#milestone-badge").textContent = current.label;

    const nextItem = computeNextUpCandidate();
    renderHero(nextItem);
    renderAchievements(pct);
    renderReleases();

    if(pct >= 100 && !state._snapShown){
      state._snapShown = true;
      $("#snap-overlay").hidden = false;
    }
  }

  // ---------------- ritmo reale ----------------
  const PACE_DAYS = 30;
  const PACE_MIN_ACTIVE_DAYS = 3;
  // Oltre queste ore in un giorno non è una maratona: è qualcuno che sta
  // spuntando in blocco cose viste anni fa, e falserebbe la media.
  const PACE_MAX_DAY_HOURS = 14;

  /**
   * Ore al giorno viste davvero nell'ultimo mese, ricavate dalle date delle
   * spunte. null finché non ci sono abbastanza giornate per dire qualcosa.
   */
  function realPace(){
    const perDay = new Map();   // giorni fa -> ore
    const add = (seen, hours) => {
      if(!seen || !seen.at) return;
      const d = new Date(seen.at);
      d.setHours(0, 0, 0, 0);
      const oggi = new Date();
      oggi.setHours(0, 0, 0, 0);
      const ago = Math.round((oggi - d) / 86400000);
      if(ago >= 0 && ago < PACE_DAYS) perDay.set(ago, (perDay.get(ago) || 0) + hours);
    };
    TRACKER_DATA.forEach(item=>{
      const b = itemHourBreakdown(item);
      if(b.granular){
        const eps = state.episodes[item.id] || {};
        Object.keys(eps).forEach(n => add(eps[n], b.total / b.totalCount));
      } else {
        add(state.watched[item.id], b.total);
      }
    });
    const valid = [...perDay].filter(([, h]) => h <= PACE_MAX_DAY_HOURS);
    if(valid.length < PACE_MIN_ACTIVE_DAYS) return null;
    // Chi ha iniziato da poco non va diviso per trenta giorni; meno di una
    // settimana però è troppo poco per farne una media.
    const span = Math.max(7, Math.max(...valid.map(([ago]) => ago)) + 1);
    return valid.reduce((s, [, h]) => s + h, 0) / span;
  }

  function renderRealPace(remainingHours){
    const el = $("#pace-real");
    const pace = remainingHours > 0 ? realPace() : null;
    el.hidden = !pace;
    if(!pace) return;
    const eta = new Date();
    eta.setDate(eta.getDate() + Math.ceil(remainingHours / pace));
    el.textContent = `Il tuo ritmo reale: ${fmtNum(pace,1)}h al giorno nell'ultimo mese. ` +
      `Così finisci il ${fmtDate(eta)}.`;
  }

  // ---------------- ultime uscite e in arrivo ----------------
  const RELEASES_MAX = 6;

  function countdown(days){
    return days === 0 ? "oggi" : days === 1 ? "domani" : `fra ${days} giorni`;
  }

  function releaseCard(tag, poster, title, date, note){
    const card = document.createElement(tag);
    card.className = "release-card";
    card.innerHTML = `
      <span class="release-poster">${poster}</span>
      <span class="release-text">
        <span class="release-title">${escapeHtml(title)}</span>
        <span class="release-date">${fmtDate(new Date(date + "T00:00:00"))}</span>
        <span class="release-note">${escapeHtml(note)}</span>
      </span>`;
    return card;
  }

  function renderReleases(){
    const recent = TRACKER_DATA.filter(isFresh)
      .sort((a, b) => cmp(releaseKey(b), releaseKey(a))).slice(0, RELEASES_MAX);
    // Il filtro sulla data vale anche qui: fra un giro notturno e l'altro un
    // titolo può uscire, e non deve restare "in arrivo" con un conto negativo.
    const upcoming = ((typeof UPCOMING_DATA !== "undefined" && UPCOMING_DATA) || [])
      .filter(u => daysUntil(u.date) >= 0).slice(0, RELEASES_MAX);

    const recentEl = $("#releases-recent");
    recentEl.innerHTML = "";
    recent.forEach(item=>{
      const note = state.watched[item.id] ? "✓ Visto" : "Da vedere";
      const card = releaseCard("button", renderPosterInner(item), displayTitle(item), releaseDateOf(item), note);
      card.type = "button";
      card.addEventListener("click", ()=> openDetailModal(item));
      recentEl.appendChild(card);
    });

    const upcomingEl = $("#releases-upcoming");
    upcomingEl.innerHTML = "";
    upcoming.forEach(u=>{
      const src = TMDB.posterUrl(u.posterPath, "w185");
      const poster = src ? `<img src="${src}" alt="" loading="lazy" onerror="this.remove()">` : "";
      upcomingEl.appendChild(releaseCard("div", poster, u.title, u.date, countdown(daysUntil(u.date))));
    });

    $("#releases-recent-wrap").hidden = !recent.length;
    $("#releases-upcoming-wrap").hidden = !upcoming.length;
    $("#releases-panel").hidden = !recent.length && !upcoming.length;
  }

  /**
   * Il suggerimento è il primo titolo non visto della lista **così come la
   * stai guardando**: stesso ordinamento, stessi filtri. Prima seguiva una
   * regola tutta sua — prima gli essenziali, poi la cronologia — e poteva
   * proporre un titolo che nella lista sotto non compariva nemmeno, o che
   * arrivava molto più in basso di quello in cima.
   */
  /**
   * I titoli nell'ordine in cui compaiono davvero a schermo: prima il
   * raggruppamento, poi l'ordinamento dentro ogni gruppo. Le stesse regole di
   * renderList — i gruppi previsti nell'ordine dichiarato, gli eventuali altri
   * in coda.
   */
  function itemsInDisplayOrder(){
    const grouping = currentGrouping();
    const sorted = sortItems(TRACKER_DATA.filter(matchesFilters));
    const rank = new Map(grouping.order().map((k, i) => [k, i]));
    let coda = rank.size;
    sorted.forEach(i => {
      const k = grouping.keyOf(i);
      if(!rank.has(k)) rank.set(k, coda++);
    });
    // Array.sort è stabile: l'ordinamento dentro il gruppo resta quello di sortItems
    return sorted.slice().sort((a, b) => rank.get(grouping.keyOf(a)) - rank.get(grouping.keyOf(b)));
  }

  function computeNextUpCandidate(){
    return itemsInDisplayOrder().find(i => !state.watched[i.id]) || null;
  }

  /** Il criterio con cui è stato scelto, detto in chiaro sopra al titolo. */
  const NEXT_UP_LABEL = {
    "order":        "Prossimo in ordine cronologico",
    "release-asc":  "Prossimo per ordine di uscita",
    "release-desc": "Il più recente fra quelli da vedere",
    "priority":     "Prossimo fra gli essenziali",
    "rating":       "Il più votato fra quelli da vedere",
    "hours-asc":    "Il più breve fra quelli da vedere",
    "alpha":        "Prossimo in ordine alfabetico",
  };

  /** Filtri veri e propri: ordinamento e raggruppamento non restringono nulla. */
  function hasActiveFilters(){
    return !!filters.search || filters.mcuOnly || filters.status !== "all"
        || filters.priorities.size || filters.formats.size
        || filters.sagas.size || filters.phases.size;
  }

  function renderHero(next){
    const section = $("#hero-banner");
    if(!next){ section.hidden = true; return; }
    const r = resolved[next.id];
    const hasBackdrop = !!(r && r.ok && r.backdropPath);
    if(!hasBackdrop && typeof PosterArt === "undefined"){ section.hidden = true; return; }
    section.hidden = false;

    const bg = $("#hero-banner-bg");
    const fallbackArt = (typeof PosterArt !== "undefined") ? PosterArt.heroDataUri(next) : null;
    if(hasBackdrop){
      // Un background-image non ha onerror: si prova l'immagine per conto suo
      // e la si adotta solo se arriva davvero, così un backdrop non più
      // raggiungibile lascia l'artwork del progetto invece di uno sfondo vuoto.
      const url = TMDB.backdropUrl(r.backdropPath, "w1280");
      if(fallbackArt) bg.style.backgroundImage = `url("${fallbackArt}")`;
      // L'hero si ridisegna a ogni titolo segnato: senza questo controllo una
      // prova partita prima potrebbe arrivare dopo e rimettere lo sfondo del
      // titolo precedente.
      bg.dataset.heroFor = String(next.id);
      const probe = new Image();
      probe.onload = () => {
        if(bg.dataset.heroFor === String(next.id)) bg.style.backgroundImage = `url("${url}")`;
      };
      probe.src = url;
    } else {
      bg.style.backgroundImage = `url("${fallbackArt}")`;
    }
    bg.classList.add("loaded");

    const criterio = NEXT_UP_LABEL[filters.sort] || "Prossimo consigliato";
    $("#hero-eyebrow").textContent = criterio +
      (hasActiveFilters() ? " · fra i risultati filtrati" : "");

    $("#hero-title").textContent = displayTitle(next);
    const dateLabel = releaseDateOf(next);
    const year = dateLabel ? dateLabel.slice(0,4) : "";
    const breakdown = itemHourBreakdown(next);
    $("#hero-meta").innerHTML = `
      ${(r && r.ok && r.voteAverage) ? `<span class="detail-rating">⭐ ${r.voteAverage.toFixed(1)}</span>` : ""}
      ${year ? `<span>${year}</span>` : ""}
      <span>${escapeHtml((CATEGORY_META[next.category]||{}).label || next.category)}</span>
      <span>${FORMAT_ICON[next.format]||""} ${FORMAT_LABEL[next.format]||next.format}</span>
      <span>${fmtNum(breakdown.total,1)}h</span>
    `;
    $("#hero-overview").textContent = synopsisFor(next);
    $("#hero-mark-watched").onclick = ()=> toggleWatched(next);
    $("#hero-more-info").onclick = ()=> openDetailModal(next);
  }

  function renderAchievements(pct){
    const wrap = $("#achievements-row");
    const panel = $("#achievements-panel");
    const trophies = [];

    MILESTONES.forEach(m=>{
      if(m.min === 0) return;
      trophies.push({ label: m.label, unlocked: pct >= m.min });
    });

    CATEGORY_ORDER.forEach(cat=>{
      const items = TRACKER_DATA.filter(i=>i.category === cat);
      if(items.length === 0) return;
      const done = items.every(i=>state.watched[i.id]);
      if(done){
        const meta = CATEGORY_META[cat];
        trophies.push({ label: `${meta.icon} ${cat} completato!`, unlocked: true });
      }
    });

    const unlockedOnly = trophies.filter(t=>t.unlocked);
    if(unlockedOnly.length === 0){
      panel.classList.remove("has-trophies");
      wrap.innerHTML = "";
      return;
    }
    panel.classList.add("has-trophies");
    wrap.innerHTML = unlockedOnly.map(t=>`<div class="trophy">${t.label}</div>`).join("");
  }

  // ---------------- filtering / sorting ----------------
  function matchesFilters(item){
    if(filters.mcuOnly && !MCU_CATEGORIES.has(item.category)) return false;
    if(filters.priorities.size && !filters.priorities.has(item.priority)) return false;
    if(filters.formats.size && !filters.formats.has(item.format)) return false;
    if(filters.sagas.size && !filters.sagas.has(item.saga || "none")) return false;
    if(filters.phases.size && !filters.phases.has(item.phase ? String(item.phase) : "none")) return false;
    if(filters.status === "watched" && !state.watched[item.id]) return false;
    if(filters.status === "unwatched" && state.watched[item.id]) return false;
    if(filters.search){
      const hay = searchKey(item.title + " " + displayTitle(item));
      if(!hay.includes(searchKey(filters.search))) return false;
    }
    return true;
  }

  /**
   * Ordine cronologico: prima la continuità (la timeline MCU, poi ciascun
   * altro universo come blocco a sé), poi la posizione dentro quella timeline.
   * Universi diversi non si mescolano: gli X-Men Fox e lo Spider-Man di Raimi
   * non condividono una linea temporale con l'MCU, e intercalarli darebbe un
   * ordine che non significa niente.
   */
  const CONTINUITY_ORDER = [
    "MCU", "Defenders", "Fox X-Men", "Raimiverse", "Webbverse",
    "Sony", "Spider-Verse", "Animated Multiverse", "Marvel TV Extended",
    "Bonus", "Legacy",
  ];
  const CONTINUITY_LABEL = {
    "MCU": "🛡️ Marvel Cinematic Universe",
    "Defenders": "🥊 Defenders (Netflix)",
    "Fox X-Men": "🧬 X-Men (Fox)",
    "Raimiverse": "🕷️ Spider-Man di Sam Raimi",
    "Webbverse": "🕸️ The Amazing Spider-Man",
    "Sony": "☠️ Universo Sony",
    "Spider-Verse": "🌀 Spider-Verse",
    "Animated Multiverse": "📺 Multiverso animato",
    "Marvel TV Extended": "📼 Universo TV Marvel esteso",
    "Bonus": "🍿 Cortometraggi bonus",
    "Legacy": "🧟 Marvel classico (pre-MCU)",
  };
  function continuityRank(item){
    const idx = CONTINUITY_ORDER.indexOf(item.continuity);
    return idx === -1 ? CONTINUITY_ORDER.length : idx;
  }
  function chronoCompare(a, b){
    return continuityRank(a) - continuityRank(b)
        || (a.chrono || 9999) - (b.chrono || 9999)
        || a.id - b.id;
  }

  /**
   * Data di uscita ("AAAA-MM-GG"), o null. Per una stagione conta la sua:
   * firstAirDate è l'esordio della serie, uguale per tutte, e metterebbe la
   * seconda stagione accanto alla prima.
   */
  function releaseDateOf(item){
    const r = resolved[item.id];
    if(!(r && r.ok)) return null;
    return r.seasonAirDate || r.releaseDate || r.firstAirDate || null;
  }

  /** Data di uscita come stringa ordinabile; i titoli senza data vanno in fondo. */
  function releaseKey(item){
    return releaseDateOf(item) || (item.year ? item.year + "-99-99" : "9999-99-99");
  }

  /** Giorni da oggi a una data "AAAA-MM-GG": negativi se è passata. */
  function daysUntil(date){
    const oggi = new Date();
    oggi.setHours(0, 0, 0, 0);
    return Math.round((new Date(date + "T00:00:00") - oggi) / 86400000);
  }

  function fmtDate(d){
    return d.toLocaleDateString("it-IT", { day:"numeric", month:"long", year:"numeric" });
  }
  const cmp = (a, b) => a < b ? -1 : (a > b ? 1 : 0);

  function sortItems(items){
    const arr = items.slice();
    switch(filters.sort){
      case "alpha": arr.sort((a,b)=>displayTitle(a).localeCompare(displayTitle(b), "it")); break;
      // Per l'ordine di uscita conta la data intera, non il solo anno: nel 2021
      // sono usciti nove titoli e metterli in fila per id sarebbe cronologia
      // in universo, cioè l'esatto contrario di quello che si è chiesto.
      case "release-asc":  arr.sort((a,b)=> cmp(releaseKey(a), releaseKey(b)) || chronoCompare(a,b)); break;
      case "release-desc": arr.sort((a,b)=> cmp(releaseKey(b), releaseKey(a)) || chronoCompare(a,b)); break;
      case "hours-asc": arr.sort((a,b)=>itemHourBreakdown(a).total - itemHourBreakdown(b).total); break;
      case "priority": {
        const rank = { Essential:0, Recommended:1, Optional:2, Bonus:3 };
        arr.sort((a,b)=> rank[a.priority]-rank[b.priority] || chronoCompare(a,b));
        break;
      }
      case "rating": {
        const rating = (i)=> (resolved[i.id] && resolved[i.id].ok) ? (resolved[i.id].voteAverage||0) : -1;
        arr.sort((a,b)=> rating(b) - rating(a));
        break;
      }
      default: arr.sort(chronoCompare);
    }
    return arr;
  }

  // ---------------- item card rendering ----------------
  // Contenuti a due livelli. TMDB è la fonte vera e ha sempre la precedenza,
  // titolo per titolo. Finché non è sincronizzato si mostra un livello
  // PROVVISORIO fatto in casa (sinossi scritte per il progetto + artwork
  // generato) così la pagina è già leggibile alla prima apertura.
  function hasOfficialPoster(item){
    const r = resolved[item.id];
    return !!(r && r.ok && r.posterPath);
  }
  /** true quando la locandina mostrata è il segnaposto del progetto */
  function isProvisional(item){
    return !hasOfficialPoster(item);
  }

  function posterSrc(item, size){
    const r = resolved[item.id];
    if(r && r.ok && r.posterPath) return TMDB.posterUrl(r.posterPath, size || "w185");
    return (typeof PosterArt !== "undefined") ? PosterArt.posterDataUri(item) : null;
  }

  /** Solo TMDB: le sinossi non ufficiali non esistono più. */
  function synopsisFor(item){
    const r = resolved[item.id];
    return (r && r.ok && r.overview) ? r.overview : "";
  }
  const SYNOPSIS_MISSING = "Sinossi non disponibile.";


  /** Numero di stagione ricavato dal titolo del tracker ("Loki S2" -> 2), se c'è. */
  function seasonOf(item){
    const m = item.title.match(/\sS(\d{1,2})$/);
    return m ? parseInt(m[1], 10) : null;
  }
  /** Nome della serie senza il suffisso di stagione ("Loki S2" -> "Loki"). */
  function seriesBase(item){
    return item.title.replace(/\sS\d{1,2}$/, "");
  }

  // Titolo da mostrare: quello italiano di TMDB quando c'è, altrimenti l'originale.
  // TMDB restituisce il nome della serie senza stagione, quindi "Loki S1" e
  // "Loki S2" diventerebbero due righe identiche: la stagione va rimessa.
  function displayTitle(item){
    const r = resolved[item.id];
    if(!(r && r.ok && r.titleIt)) return item.title;
    const season = seasonOf(item);
    if(season === null) return r.titleIt;
    if(/stagione/i.test(r.titleIt) || new RegExp("\\b" + season + "\\b").test(r.titleIt.replace(/\d{4}/g, ""))){
      return r.titleIt;                       // TMDB indica già la stagione
    }
    return `${r.titleIt} — Stagione ${season}`;
  }

  /**
   * Le locandine ufficiali sono percorsi congelati su image.tmdb.org. Se TMDB
   * ne sposta una, o se la pagina gira dove le richieste esterne sono bloccate,
   * il segnaposto del progetto è già in memoria: meglio mostrarlo che lasciare
   * l'icona di immagine rotta.
   */
  window.__posterFallback = function(img, id){
    img.onerror = null;
    const item = TRACKER_DATA.find(i => i.id === id);
    if(item && typeof PosterArt !== "undefined"){
      img.src = PosterArt.posterDataUri(item);
      img.classList.add("provisional");
    } else {
      img.remove();
    }
  };

  /**
   * Il tracker si aggiorna da solo: senza un segno, un titolo comparso
   * stanotte si confonderebbe con tutti gli altri. Il contrassegno vale solo
   * per i primi quattro mesi dall'uscita, altrimenti "NUOVO" resterebbe
   * appiccicato per sempre a qualcosa che nuovo non è più.
   */
  const FRESH_DAYS = 120;
  function isFresh(item){
    const date = releaseDateOf(item);
    if(!date) return false;
    const days = -daysUntil(date);
    return days >= 0 && days <= FRESH_DAYS;
  }

  function renderPosterInner(item){
    const src = posterSrc(item);
    if(!src) return `<span class="poster-empty" aria-hidden="true"></span>`;
    // lazy solo per le immagini di rete: l'artwork provvisorio è un data URI,
    // non c'è nessuna richiesta da rimandare e differirlo lo fa comparire a scatti
    return hasOfficialPoster(item)
      ? `<img src="${src}" alt="" loading="lazy" onerror="__posterFallback(this, ${item.id})">`
      : `<img src="${src}" alt="" class="provisional" decoding="async">`;
  }

  function renderSynopsis(item){
    const text = synopsisFor(item);
    if(!text) return `<p class="item-synopsis item-synopsis-missing">${SYNOPSIS_MISSING}</p>`;
    return `<p class="item-synopsis" title="${escapeHtml(text)}">${escapeHtml(text)}</p>`;
  }

  function buildItemRow(item){
    const watched = !!state.watched[item.id];
    const breakdown = itemHourBreakdown(item);
    const r = resolved[item.id];
    const hasDetail = true; // la scheda si apre sempre: mostra i dati TMDB se ci sono
    const canExpand = !!(r && r.ok && r.mediaType === "tv" && r.episodeCount);
    const expanded = expandedItems.has(item.id);

    let rowClass = "item-row";
    if(watched) rowClass += " watched";
    else if(breakdown.granular && breakdown.watchedCount > 0) rowClass += " partial";

    const poster = renderPosterInner(item);
    const synopsisHtml = renderSynopsis(item);

    const fracBadge = (breakdown.granular)
      ? `<span class="item-progress-frac">${breakdown.watchedCount}/${breakdown.totalCount} ep.</span>`
      : "";
    const ratingBadge = (r && r.ok && r.voteAverage)
      ? `<span class="item-rating">⭐ ${r.voteAverage.toFixed(1)}</span>`
      : "";
    const newBadge = isFresh(item) ? `<span class="badge badge-new">NUOVO</span>` : "";

    const row = document.createElement("div");
    row.className = rowClass;
    row.innerHTML = `
      <button type="button" class="item-check" role="checkbox" aria-checked="${watched}"
              aria-label="${escapeHtml(displayTitle(item))}">${watched ? "✓" : (breakdown.granular && breakdown.watchedCount>0 ? "–" : "")}</button>
      ${hasDetail
        ? `<button type="button" class="item-poster clickable" aria-label="Dettagli su ${escapeHtml(displayTitle(item))}">${poster}</button>`
        : `<div class="item-poster">${poster}</div>`}
      <div class="item-content">
        <div class="item-title-row">
          <span class="item-order">#${item.id}</span>
          ${hasDetail
            ? `<button type="button" class="item-title item-title-clickable" aria-label="Dettagli su ${escapeHtml(displayTitle(item))}">${escapeHtml(displayTitle(item))}</button>`
            : `<span class="item-title">${escapeHtml(displayTitle(item))}</span>`}
          ${ratingBadge}
          ${canExpand ? `<button class="item-expand-btn" aria-expanded="${expanded}">${expanded ? "▴ episodi" : "▾ episodi"}</button>` : ""}
          ${fracBadge}
        </div>
        ${synopsisHtml}
        <div class="item-badges">
          <span class="badge badge-format">${FORMAT_ICON[item.format]||""} ${FORMAT_LABEL[item.format]||item.format}</span>
          <span class="badge badge-priority-${item.priority}">${PRIORITY_LABEL[item.priority]}</span>
          <span class="badge badge-hours-inline">${fmtNum(breakdown.total,1)}h</span>
          ${newBadge}
        </div>
      </div>
      <span class="item-hours">${fmtNum(breakdown.total,1)}h</span>
    `;
    row.querySelector(".item-check").addEventListener("click", ()=>toggleWatched(item));
    if(hasDetail){
      row.querySelector(".item-poster").addEventListener("click", ()=>openDetailModal(item));
      row.querySelector(".item-title").addEventListener("click", ()=>openDetailModal(item));
    }
    const expandBtn = row.querySelector(".item-expand-btn");
    if(expandBtn){
      expandBtn.addEventListener("click", ()=>{
        if(expandedItems.has(item.id)) expandedItems.delete(item.id);
        else expandedItems.add(item.id);
        renderList();
      });
    }

    const frag = document.createDocumentFragment();
    frag.appendChild(row);

    if(canExpand && expanded){
      frag.appendChild(buildEpisodePanel(item, r));
    }
    return frag;
  }

  /**
   * Il pannello si apre subito, con l'elenco se è già in memoria e con uno
   * scheletro altrimenti: l'attesa del file non deve mai sembrare un clic
   * andato a vuoto.
   */
  function buildEpisodePanel(item, r){
    const panel = document.createElement("div");
    panel.className = "episode-panel";

    if(!episodeCountOf(item)){
      panel.innerHTML = `<div class="episode-panel-error">Dati sugli episodi non disponibili.</div>`;
      return panel;
    }

    const cached = episodeCache.get(item.id);
    if(cached){
      fillEpisodePanel(panel, item, cached);
      return panel;
    }

    panel.appendChild(episodeSkeleton(episodeCountOf(item)));
    loadEpisodes(item).then(episodes=>{
      if(!panel.isConnected) return;   // nel frattempo la lista è stata ridisegnata
      panel.innerHTML = "";
      fillEpisodePanel(panel, item, episodes);
      // ora le durate sono quelle vere: le ore stimate si correggono da sole
      renderDashboard();
    }).catch(()=>{
      if(!panel.isConnected) return;
      panel.innerHTML = "";
      panel.appendChild(episodeError(item, panel));
    });
    return panel;
  }

  function episodeSkeleton(count){
    const wrap = document.createElement("div");
    wrap.className = "episode-list episode-list-loading";
    wrap.setAttribute("aria-busy", "true");
    wrap.setAttribute("aria-label", "Caricamento degli episodi");
    for(let i = 0; i < Math.min(count, 6); i++){
      const row = document.createElement("div");
      row.className = "episode-row episode-row-skeleton";
      row.innerHTML = `<span class="sk sk-check"></span><span class="sk sk-still"></span>
        <span class="sk-main"><span class="sk sk-line sk-line-title"></span><span class="sk sk-line"></span></span>`;
      wrap.appendChild(row);
    }
    return wrap;
  }

  function episodeError(item, panel){
    const box = document.createElement("div");
    box.className = "episode-panel-error";
    box.innerHTML = `<span>Non è stato possibile caricare gli episodi. Il resto della checklist
      funziona lo stesso: le ore e lo stato di questa serie restano quelli salvati.</span>`;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn-ghost";
    retry.textContent = "↻ Riprova";
    retry.addEventListener("click", ()=>{
      panel.innerHTML = "";
      panel.appendChild(episodeSkeleton(episodeCountOf(item)));
      loadEpisodes(item).then(episodes=>{
        if(!panel.isConnected) return;
        panel.innerHTML = "";
        fillEpisodePanel(panel, item, episodes);
        renderDashboard();
      }).catch(()=>{
        if(!panel.isConnected) return;
        panel.innerHTML = "";
        panel.appendChild(episodeError(item, panel));
      });
    });
    box.appendChild(retry);
    return box;
  }

  function fillEpisodePanel(panel, item, episodes){
    const epsState = state.episodes[item.id] || {};
    const actions = document.createElement("div");
    actions.className = "episode-panel-actions";
    actions.innerHTML = `
      <button class="btn btn-ghost" data-all="watch">✓ Segna tutti visti</button>
      <button class="btn btn-ghost" data-all="unwatch">✕ Segna tutti da vedere</button>
    `;
    actions.querySelector('[data-all="watch"]').addEventListener("click", ()=>markAllEpisodes(item, true));
    actions.querySelector('[data-all="unwatch"]').addEventListener("click", ()=>markAllEpisodes(item, false));
    panel.appendChild(actions);

    const list = document.createElement("div");
    list.className = "episode-list";
    episodes.forEach(ep=>{
      const isWatched = !!epsState[ep.number];
      const row = document.createElement("div");
      row.className = "episode-row" + (isWatched ? " watched" : "");
      const stillUrl = TMDB.stillUrl(ep.stillPath, "w300");
      row.innerHTML = `
        <button class="episode-check" aria-label="Segna episodio come visto">${isWatched ? "✓" : ""}</button>
        <div class="episode-still">${stillUrl ? `<img src="${stillUrl}" alt="" loading="lazy" onerror="this.remove()">` : "🎬"}</div>
        <div class="episode-main">
          <div class="episode-title-line">
            <span class="episode-number">Ep. ${ep.number}</span>
            <span class="episode-name">${escapeHtml(ep.name || "Senza titolo")}</span>
          </div>
          ${ep.overview ? `<p class="episode-overview" title="${escapeHtml(ep.overview)}">${escapeHtml(ep.overview)}</p>` : ""}
        </div>
        <span class="episode-meta">${ep.runtime ? fmtNum(ep.runtime/60,1)+"h" : ""}${ep.airDate ? " · " + ep.airDate : ""}</span>
      `;
      row.querySelector(".episode-check").addEventListener("click", ()=>toggleEpisodeWatched(item, ep.number));
      list.appendChild(row);
    });
    panel.appendChild(list);
  }

  // ---------------- title detail modal ----------------
  let detailBackdropEl = null;
  function ensureDetailModal(){
    if(detailBackdropEl) return detailBackdropEl;
    detailBackdropEl = document.createElement("div");
    detailBackdropEl.className = "detail-backdrop";
    detailBackdropEl.hidden = true;
    detailBackdropEl.innerHTML = `
      <div class="detail-box" role="dialog" aria-modal="true" aria-labelledby="detail-title">
        <div class="detail-hero" id="detail-hero"></div>
        <div class="detail-body">
          <div class="detail-poster" id="detail-poster"></div>
          <div class="detail-main">
            <h3 class="detail-title" id="detail-title"></h3>
            <div class="detail-meta-row" id="detail-meta-row"></div>
            <p class="detail-overview" id="detail-overview"></p>
            <p class="detail-provisional" id="detail-provisional" hidden></p>
            <div class="detail-providers">
              <h4>Dove guardarlo</h4>
              <div id="detail-providers-body"></div>
            </div>
            <div class="detail-actions" id="detail-actions"></div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(detailBackdropEl);
    detailBackdropEl.addEventListener("click", (e)=>{ if(e.target === detailBackdropEl) closeDetailModal(); });
    document.addEventListener("keydown", (e)=>{ if(e.key === "Escape" && !detailBackdropEl.hidden) closeDetailModal(); });
    return detailBackdropEl;
  }

  function closeDetailModal(){
    if(detailBackdropEl){
      detailBackdropEl.hidden = true;
      document.body.style.overflow = "";
    }
  }

  function openDetailModal(item){
    const modal = ensureDetailModal();
    const r = resolved[item.id];
    const meta = CATEGORY_META[item.category] || { icon:"🎬" };

    const heroEl = modal.querySelector("#detail-hero");
    const posterEl = modal.querySelector("#detail-poster");
    const titleEl = modal.querySelector("#detail-title");
    const metaRowEl = modal.querySelector("#detail-meta-row");
    const overviewEl = modal.querySelector("#detail-overview");
    const providersBody = modal.querySelector("#detail-providers-body");
    const actionsEl = modal.querySelector("#detail-actions");

    const officialBg = (r && r.ok && r.backdropPath) ? TMDB.backdropUrl(r.backdropPath, "w780") : null;
    const bgUrl = officialBg || (typeof PosterArt !== "undefined" ? PosterArt.heroDataUri(item) : null);
    heroEl.style.backgroundImage = bgUrl ? `url("${bgUrl}")` : "none";
    heroEl.classList.toggle("empty", !bgUrl);
    heroEl.innerHTML = `<button class="detail-close" aria-label="Chiudi">✕</button>`;
    heroEl.querySelector(".detail-close").addEventListener("click", closeDetailModal);

    const dPoster = posterSrc(item, "w342");
    posterEl.innerHTML = dPoster ? `<img src="${dPoster}" alt="">` : `<span class="poster-empty"></span>`;

    titleEl.textContent = displayTitle(item);

    const breakdown = itemHourBreakdown(item);
    const dateLabel = releaseDateOf(item);
    const seen = state.watched[item.id];
    metaRowEl.innerHTML = `
      ${(r && r.ok && r.voteAverage) ? `<span class="detail-rating">⭐ ${r.voteAverage.toFixed(1)}</span>` : ""}
      ${dateLabel ? `<span>${dateLabel.slice(0,4)}</span>` : ""}
      <span>${FORMAT_ICON[item.format]||""} ${FORMAT_LABEL[item.format]||item.format}</span>
      <span class="badge badge-priority-${item.priority}">${PRIORITY_LABEL[item.priority]}</span>
      <span>${fmtNum(breakdown.total,1)}h</span>
      ${(seen && seen.at) ? `<span>✓ Visto il ${fmtDate(new Date(seen.at))}</span>` : ""}
    `;

    overviewEl.textContent = synopsisFor(item) || SYNOPSIS_MISSING;

    const noteEl = modal.querySelector("#detail-provisional");
    if(isProvisional(item)){
      noteEl.textContent = "Provvisorio: la locandina è un segnaposto del progetto, in attesa di quella ufficiale TMDB.";
      noteEl.hidden = false;
    } else {
      noteEl.hidden = true;
    }

    actionsEl.innerHTML = `<button class="btn btn-toggle" id="detail-toggle-watched">${state.watched[item.id] ? "✕ Segna da vedere" : "✓ Segna come visto"}</button>`;
    actionsEl.querySelector("#detail-toggle-watched").addEventListener("click", ()=>{
      toggleWatched(item);
      closeDetailModal();
    });

    const region = (typeof TMDB_METADATA !== "undefined" && TMDB_METADATA.region) || TMDB.REGION;
    const renderProviders = (list)=>{
      providersBody.innerHTML = (list && list.length)
        ? `<div class="provider-logos">${list.map(p=>
            `<div class="provider-logo" title="${escapeHtml(p.name)}"><img src="${TMDB.logoUrl(p.logoPath,'w92')}" alt="${escapeHtml(p.name)}" loading="lazy"></div>`
          ).join("")}</div>`
        : `<p class="detail-providers-empty">Non disponibile in streaming al momento (regione ${region}).</p>`;
    };

    modal.dataset.itemId = String(item.id);
    if(!r || !r.ok){
      providersBody.innerHTML = `<p class="detail-providers-empty">Disponibilità streaming non ancora sincronizzata.</p>`;
    } else if(r.providers){
      renderProviders(r.providers);
    } else {
      providersBody.innerHTML = `<p class="detail-providers-empty">Disponibilità streaming non ancora sincronizzata.</p>`;
    }

    modal.hidden = false;
    document.body.style.overflow = "hidden";
  }

  // ---------------- raggruppamenti ----------------
  // Ogni modalità restituisce, per un titolo, la chiave del gruppo a cui
  // appartiene; GROUP_META dà etichetta, icona e colore della testata.
  const PHASE_META = {
    1: { label: "Fase 1 — Gli Eroi", color: "#c0392b" },
    2: { label: "Fase 2 — L'Espansione", color: "#e67e22" },
    3: { label: "Fase 3 — La Resa dei Conti", color: "#ed1d24" },
    4: { label: "Fase 4 — Il Multiverso si apre", color: "#9b6bd9" },
    5: { label: "Fase 5 — La Dinastia", color: "#4f8ef7" },
    6: { label: "Fase 6 — Verso Secret Wars", color: "#f2c94c" },
  };

  const GROUPINGS = {
    // La continuità è il raggruppamento che accompagna la cronologia: dice
    // "questa è una timeline a sé" invece di frammentare in 17 categorie.
    continuity: {
      keyOf: (i)=> i.continuity || "Legacy",
      order: ()=> CONTINUITY_ORDER,
      meta: (k)=> {
        const label = CONTINUITY_LABEL[k] || k;
        const space = label.indexOf(" ");
        return { icon: label.slice(0, space), label: label.slice(space + 1), color: "#ed1d24" };
      },
    },
    universe: {
      keyOf: (i)=> i.category,
      order: ()=> CATEGORY_ORDER,
      meta: (k)=> CATEGORY_META[k] || { icon:"🎬", label:k, color:"#888" },
    },
    phase: {
      keyOf: (i)=> i.phase ? String(i.phase) : "none",
      order: ()=> ["1","2","3","4","5","6","none"],
      meta: (k)=> k === "none"
        ? { icon:"🌐", label:"Fuori dalle Fasi MCU", color:"#8a8a99" }
        : { icon:"🎬", label: PHASE_META[k].label, color: PHASE_META[k].color },
    },
    saga: {
      keyOf: (i)=> i.saga || "none",
      order: ()=> ["Infinity Saga","Multiverse Saga","none"],
      meta: (k)=> k === "Infinity Saga" ? { icon:"💎", label:"Saga dell'Infinito (Fasi 1-3)", color:"#f2c94c" }
                : k === "Multiverse Saga" ? { icon:"🌌", label:"Saga del Multiverso (Fasi 4-6)", color:"#9b6bd9" }
                : { icon:"🌐", label:"Fuori dalle Saghe MCU", color:"#8a8a99" },
    },
    format: {
      keyOf: (i)=> i.format,
      order: ()=> ["Movie","TV","Special","TV/Special"],
      meta: (k)=> ({ icon: FORMAT_ICON[k] || "🎬", label: FORMAT_LABEL[k] || k, color:"#4f8ef7" }),
    },
    priority: {
      keyOf: (i)=> i.priority,
      order: ()=> PRIORITY_ORDER,
      meta: (k)=> ({ icon: k==="Essential"?"⭐":k==="Recommended"?"👍":k==="Optional"?"🔹":"🎁",
                     label: PRIORITY_LABEL[k] || k,
                     color: k==="Essential"?"#ed1d24":k==="Recommended"?"#4f8ef7":k==="Optional"?"#8a8a99":"#f2c94c" }),
    },
    decade: {
      keyOf: (i)=> i.year ? String(Math.floor(i.year/10)*10) : "none",
      order: ()=> {
        const ds = [...new Set(TRACKER_DATA.filter(i=>i.year).map(i=>String(Math.floor(i.year/10)*10)))]
          .sort((a,b)=>Number(a)-Number(b));
        return ds.concat("none");
      },
      meta: (k)=> k === "none"
        ? { icon:"❓", label:"Anno sconosciuto", color:"#8a8a99" }
        : { icon:"📅", label:`Anni ${k}`, color:"#16a085" },
    },
  };

  function currentGrouping(){ return GROUPINGS[filters.groupBy] || GROUPINGS.universe; }

  /**
   * Accorpa le stagioni della stessa serie in un'unica voce espandibile.
   * Restituisce una lista di "nodi": o un titolo singolo, o un gruppo-serie.
   */
  function clusterSeasons(items){
    if(!filters.groupSeasons) return items.map(i=>({ type:"item", item:i }));
    const byBase = new Map();
    items.forEach(i=>{
      const key = seasonOf(i) === null ? ("solo:" + i.id) : seriesBase(i);
      if(!byBase.has(key)) byBase.set(key, []);
      byBase.get(key).push(i);
    });
    const nodes = [];
    byBase.forEach((group, key)=>{
      if(group.length < 2){ nodes.push({ type:"item", item:group[0] }); return; }
      group.sort((a,b)=> (seasonOf(a)||0) - (seasonOf(b)||0));
      nodes.push({ type:"series", key, base: seriesBase(group[0]), seasons: group });
    });
    return nodes;
  }

  function buildSeriesRow(node){
    const frag = document.createDocumentFragment();
    const seasons = node.seasons;
    const first = seasons[0];
    const r = resolved[first.id];
    const titleIt = (r && r.ok && r.titleIt) ? r.titleIt : node.base;

    const totalH = seasons.reduce((s,i)=>s+itemHourBreakdown(i).total, 0);
    const watchedCount = seasons.filter(i=>state.watched[i.id]).length;
    const allWatched = watchedCount === seasons.length;
    const expanded = expandedSeries.has(node.key);

    const row = document.createElement("div");
    row.className = "item-row series-row" + (allWatched ? " watched" : (watchedCount ? " partial" : ""));
    row.innerHTML = `
      <button type="button" class="item-check" role="checkbox"
              aria-checked="${allWatched ? "true" : (watchedCount ? "mixed" : "false")}"
              aria-label="${escapeHtml(titleIt)}, tutte le stagioni">${allWatched ? "✓" : (watchedCount ? "–" : "")}</button>
      <button type="button" class="item-poster" aria-expanded="${expanded}"
              aria-label="Stagioni di ${escapeHtml(titleIt)}">${renderPosterInner(first)}</button>
      <div class="item-content">
        <div class="item-title-row">
          <button type="button" class="item-title item-title-clickable" aria-expanded="${expanded}"
                  aria-label="Stagioni di ${escapeHtml(titleIt)}">${escapeHtml(titleIt)}</button>
          <span class="badge badge-seasons">${seasons.length} stagioni</span>
          <span class="item-progress-frac">${watchedCount}/${seasons.length} viste</span>
        </div>
        ${renderSynopsis(first)}
        <div class="item-badges">
          <span class="badge badge-format">${FORMAT_ICON[first.format]||""} ${FORMAT_LABEL[first.format]||first.format}</span>
          <span class="badge badge-priority-${first.priority}">${PRIORITY_LABEL[first.priority]}</span>
          <span class="badge badge-hours-inline">${fmtNum(totalH,1)}h</span>
        </div>
      </div>
      <span class="item-hours">${fmtNum(totalH,1)}h</span>
    `;
    row.querySelector(".item-check").addEventListener("click", ()=>{
      const target = !allWatched;
      seasons.forEach(i=>{
        if(!!state.watched[i.id] !== target) toggleWatchedSilently(i, target);
      });
      saveState(); renderDashboard(); renderList();
    });
    row.querySelector(".item-title").addEventListener("click", ()=>{
      if(expandedSeries.has(node.key)) expandedSeries.delete(node.key);
      else expandedSeries.add(node.key);
      renderList();
    });
    row.querySelector(".item-poster").addEventListener("click", ()=>{
      if(expandedSeries.has(node.key)) expandedSeries.delete(node.key);
      else expandedSeries.add(node.key);
      renderList();
    });
    frag.appendChild(row);

    if(expanded){
      const wrap = document.createElement("div");
      wrap.className = "series-seasons";
      seasons.forEach(i=> wrap.appendChild(buildItemRow(i)));
      frag.appendChild(wrap);
    }
    return frag;
  }

  function renderList(){
    const filtered = TRACKER_DATA.filter(matchesFilters);
    let visibleCount = 0;

    categoriesRoot.innerHTML = "";
    const frag = document.createDocumentFragment();

    const grouping = currentGrouping();
    const buckets = new Map();
    filtered.forEach(i=>{
      const k = grouping.keyOf(i);
      if(!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(i);
    });

    const order = grouping.order();
    const keys = order.filter(k=>buckets.has(k))
      .concat([...buckets.keys()].filter(k=>!order.includes(k)));

    keys.forEach(key=>{
      const items = sortItems(buckets.get(key));
      if(items.length === 0) return;
      visibleCount += items.length;

      const allInGroup = TRACKER_DATA.filter(i=>grouping.keyOf(i) === key);
      const watchedInGroup = allInGroup.filter(i=>state.watched[i.id]).length;
      const pct = allInGroup.length ? (watchedInGroup/allInGroup.length*100) : 0;
      const groupHours = allInGroup.reduce((s,i)=>s+itemHourBreakdown(i).total,0);
      const meta = grouping.meta(key);
      const collapseKey = filters.groupBy + ":" + key;
      const collapsed = !!state.collapsed[collapseKey];

      const section = document.createElement("div");
      section.className = "category-section" + (collapsed ? " collapsed" : "");

      // Un <button> invece di un <div>: l'intestazione è un comando, e come
      // <div> restava fuori dall'ordine di tabulazione e muta agli screen reader.
      const header = document.createElement("button");
      header.type = "button";
      header.className = "category-header";
      header.setAttribute("aria-expanded", String(!collapsed));
      header.innerHTML = `
        <span class="category-icon">${meta.icon}</span>
        <div class="category-title-wrap">
          <div class="category-title">${escapeHtml(meta.label)}</div>
          <div class="category-progress-bar"><div class="category-progress-fill" style="width:${pct}%; background:${meta.color};"></div></div>
        </div>
        <span class="category-count">${watchedInGroup}/${allInGroup.length} · ${fmtNum(groupHours,1)}h</span>
        <span class="category-chevron">▾</span>
      `;
      header.addEventListener("click", ()=>{
        state.collapsed[collapseKey] = !state.collapsed[collapseKey];
        saveState();
        section.classList.toggle("collapsed");
        header.setAttribute("aria-expanded", String(!state.collapsed[collapseKey]));
      });
      section.appendChild(header);

      const list = document.createElement("div");
      list.className = "item-list";
      clusterSeasons(items).forEach(node=>{
        list.appendChild(node.type === "series" ? buildSeriesRow(node) : buildItemRow(node.item));
      });
      section.appendChild(list);
      frag.appendChild(section);
    });

    categoriesRoot.appendChild(frag);
    noResultsEl.hidden = visibleCount > 0;
    $("#results-count").textContent = `${visibleCount} / ${TRACKER_DATA.length} titoli mostrati`;
  }

  function render(){
    renderList();
    // Il suggerimento dipende da ordinamento e filtri: cambiarli deve
    // cambiarlo, altrimenti resterebbe fermo su un titolo che non è più
    // il primo di quello che si sta guardando.
    renderHero(computeNextUpCandidate());
  }

  // ---------------- data source info (static, no user action needed) ----------------
  function renderDataSourceInfo(){
    const el = $("#data-source-info");
    if(!el) return;
    const total = TRACKER_DATA.length;
    const banner = $("#data-empty-banner");
    const provisional = TRACKER_DATA.filter(isProvisional).length;

    if(typeof TMDB_METADATA !== "undefined" && TMDB_METADATA.generatedAt){
      const enriched = total - provisional;
      const d = new Date(TMDB_METADATA.generatedAt);
      let txt = `Titoli, locandine, sinossi, valutazioni, episodi e disponibilità streaming provengono da TMDB ` +
        `(lingua ${(TMDB_METADATA.language || "it-IT")}, regione ${TMDB_METADATA.region || "IT"}): ` +
        `${enriched} titoli su ${total} con dati ufficiali completi, ultimo aggiornamento ` +
        `${d.toLocaleDateString("it-IT", { day:"numeric", month:"long", year:"numeric" })}.`;
      if(provisional > 0){
        txt += ` Per i restanti ${provisional} resta la locandina segnaposto del progetto.`;
      }
      el.textContent = txt;
      // Sincronizzato: il banner ha esaurito il suo scopo. Il fatto che qualche
      // titolo resti sui segnaposto continua a essere dichiarato dove serve
      // davvero, cioè nella scheda del singolo titolo.
      if(banner) banner.hidden = true;
    } else {
      el.textContent = `Nessun dato TMDB ancora sincronizzato: le locandine mostrate sono segnaposto ` +
        `creati per questo progetto, uno per formato, e le sinossi non sono disponibili.`;
      if(banner) banner.hidden = false;
    }
  }

  // ---------------- generic controls wiring ----------------
  function buildChips(){
    const priorityWrap = $("#priority-chips");
    PRIORITY_ORDER.forEach(p=>{
      const b = document.createElement("button");
      b.className = "chip";
      b.textContent = PRIORITY_LABEL[p];
      b.dataset.priority = p;
      b.addEventListener("click", ()=>{
        if(filters.priorities.has(p)) filters.priorities.delete(p); else filters.priorities.add(p);
        b.classList.toggle("active");
        render(); syncUrl(false);
      });
      priorityWrap.appendChild(b);
    });

    const formatWrap = $("#format-chips");
    Object.keys(FORMAT_ICON).forEach(f=>{
      const b = document.createElement("button");
      b.className = "chip";
      b.textContent = FORMAT_ICON[f] + " " + (FORMAT_LABEL[f] || f);
      b.dataset.format = f;
      b.addEventListener("click", ()=>{
        if(filters.formats.has(f)) filters.formats.delete(f); else filters.formats.add(f);
        b.classList.toggle("active");
        render(); syncUrl(false);
      });
      formatWrap.appendChild(b);
    });

    const sagaWrap = $("#saga-chips");
    [["Infinity Saga","💎 Saga dell'Infinito"],["Multiverse Saga","🌌 Saga del Multiverso"],["none","🌐 Fuori saga"]]
      .forEach(([val,label])=>{
        const b = document.createElement("button");
        b.className = "chip"; b.textContent = label;
        b.dataset.saga = val;
        b.addEventListener("click", ()=>{
          if(filters.sagas.has(val)) filters.sagas.delete(val); else filters.sagas.add(val);
          b.classList.toggle("active");
          render(); syncUrl(false);
        });
        sagaWrap.appendChild(b);
      });

    const phaseWrap = $("#phase-chips");
    ["1","2","3","4","5","6","none"].forEach(val=>{
      const b = document.createElement("button");
      b.className = "chip";
      b.textContent = val === "none" ? "Fuori fase" : "Fase " + val;
      b.dataset.phase = val;
      b.addEventListener("click", ()=>{
        if(filters.phases.has(val)) filters.phases.delete(val); else filters.phases.add(val);
        b.classList.toggle("active");
        render(); syncUrl(false);
      });
      phaseWrap.appendChild(b);
    });

    $("#status-chips").addEventListener("click", (e)=>{
      const btn = e.target.closest(".chip");
      if(!btn) return;
      filters.status = btn.dataset.status;
      $("#status-chips").querySelectorAll(".chip").forEach(c=>c.classList.toggle("active", c===btn));
      render(); syncUrl(true);
    });
  }

  function wireControls(){
    // Ogni tasto ricostruiva le 156 righe: si aspetta la fine della digitazione.
    let searchTimer = null;
    $("#search-input").addEventListener("input", (e)=>{
      const value = e.target.value.trim();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(()=>{
        filters.search = value;
        render(); syncUrl(false);
      }, 200);
    });

    $("#sort-select").addEventListener("change", (e)=>{
      filters.sort = e.target.value;
      render(); syncUrl(true);
    });

    $("#hours-per-day").addEventListener("input", (e)=>{
      state.hoursPerDay = parseFloat(e.target.value);
      saveState();
      renderDashboard();
    });
    $("#hours-per-day").value = state.hoursPerDay;

    $("#groupby-select").addEventListener("change", (e)=>{
      filters.groupBy = e.target.value;
      render(); syncUrl(true);
    });

    $("#btn-group-seasons").addEventListener("click", (e)=>{
      filters.groupSeasons = !filters.groupSeasons;
      e.target.dataset.active = filters.groupSeasons;
      expandedSeries.clear();
      render(); syncUrl(false);
    });

    $("#btn-mcu-only").addEventListener("click", (e)=>{
      filters.mcuOnly = !filters.mcuOnly;
      e.target.dataset.active = filters.mcuOnly;
      render(); syncUrl(false);
    });

    // renderList indicizza lo stato con "raggruppamento:gruppo": scrivere la
    // sola categoria non veniva mai riletto, e i due pulsanti non facevano
    // nulla in nessuna modalità di raggruppamento.
    const setAllCollapsed = (val) => {
      currentGrouping().order().forEach(k => {
        state.collapsed[filters.groupBy + ":" + k] = val;
      });
      saveState();
      render();
    };
    $("#btn-expand-all").addEventListener("click", ()=> setAllCollapsed(false));
    $("#btn-collapse-all").addEventListener("click", ()=> setAllCollapsed(true));

    $("#btn-clear-filters").addEventListener("click", ()=>{
      clearTimeout(searchTimer);   // altrimenti una digitazione in volo rientra dopo la pulizia
      filters.search = ""; filters.priorities.clear(); filters.formats.clear();
      filters.status = "all"; filters.mcuOnly = false; filters.sort = "order";
      filters.sagas.clear(); filters.phases.clear();
      filters.groupBy = "continuity"; filters.groupSeasons = false;
      expandedSeries.clear();
      syncControlsToFilters();
      render();
      syncUrl(false);   // niente filtri, niente query: l'indirizzo torna pulito
    });

    $("#btn-copy-link").addEventListener("click", async ()=>{
      const link = location.href;
      try{
        // L'API moderna esiste solo in contesti sicuri e può essere negata dai
        // permessi: se non c'è o rifiuta si passa alla selezione di un campo
        // temporaneo, che funziona ovunque.
        if(navigator.clipboard && window.isSecureContext){
          await navigator.clipboard.writeText(link);
        } else {
          copiaConSelezione(link);
        }
        UI.toast("Link copiato: apre il tracker con questi filtri già applicati.", "success");
      }catch(err){
        try{
          copiaConSelezione(link);
          UI.toast("Link copiato: apre il tracker con questi filtri già applicati.", "success");
        }catch(err2){
          UI.toast("Copia non riuscita. Puoi comunque copiare l'indirizzo dalla barra del browser.", "error");
        }
      }
    });

    $("#btn-reset").addEventListener("click", async ()=>{
      const ok = await UI.confirmDialog({
        title: "Azzerare tutto il progresso?",
        message: "Non è (facilmente) reversibile, un po' come lo Snap.",
        confirmLabel: "Sì, azzera",
        cancelLabel: "Annulla",
      });
      if(ok){
        state = { watched:{}, episodes:{}, collapsed:{}, hoursPerDay: state.hoursPerDay };
        saveState();
        renderDashboard();
        renderList();
        UI.toast("Progresso azzerato.", "success");
      }
    });

    $("#btn-export").addEventListener("click", ()=>{
      // version dice a chi rilegge il file come sono fatte le spunte; senza,
      // un backup di oggi sarebbe indistinguibile da uno del formato vecchio.
      const payload = Object.assign({}, state, {
        version: STATE_VERSION,
        exportedAt: nowISO(),
      });
      const blob = new Blob([JSON.stringify(payload, null, 1)], { type:"application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "mcu-tracker-progress.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      UI.toast("Backup scaricato.", "success");
    });

    $("#file-import").addEventListener("change", (e)=>{
      const file = e.target.files[0];
      if(!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try{
          const imported = JSON.parse(reader.result);
          if(!imported || typeof imported !== "object" || !imported.watched){
            throw new Error("Formato non valido");
          }

          // Un file scritto da una versione futura può contenere campi che
          // qui verrebbero buttati via senza accorgersene: meglio rifiutare
          // che importare a metà e far credere che sia andato tutto bene.
          const version = imported.version;
          if(typeof version === "number" && version > STATE_VERSION){
            UI.toast(`Questo backup è in formato ${version}, più recente di quello che questa ` +
                     `versione del sito sa leggere (${STATE_VERSION}). Aggiorna la pagina e riprova.`, "error");
            e.target.value = "";
            return;
          }

          const adopted = Object.assign({ watched:{}, episodes:{}, collapsed:{}, hoursPerDay:2 }, imported);
          delete adopted.version;      // metadati del file, non stato dell'utente
          delete adopted.exportedAt;
          pruneLegacyCollapsed(adopted);
          // Senza version, o con version 1, le spunte sono booleane: vanno
          // convertite prima di adottare lo stato. migrateState è idempotente,
          // quindi passarci anche un file già in formato 2 non fa danni.
          state = migrateState(adopted);
          saveState();
          renderDashboard();
          renderList();
          UI.toast("Progresso importato con successo!", "success");
        }catch(err){
          UI.toast("File non valido. Assicurati di importare un export generato da questo tracker.", "error");
        }
        e.target.value = "";
      };
      reader.readAsText(file);
    });

    $("#snap-close").addEventListener("click", ()=>{
      $("#snap-overlay").hidden = true;
    });

    // su mobile i filtri partono chiusi: altrimenti spingono la checklist
    // troppo in basso. Su desktop il pulsante non è visibile e non serve.
    const filtersBtn = $("#btn-toggle-filters");
    filtersBtn.addEventListener("click", ()=>{
      const open = $("#toolbar").classList.toggle("filters-open");
      filtersBtn.setAttribute("aria-expanded", String(open));
      filtersBtn.textContent = open ? "⚙ Nascondi filtri" : "⚙ Filtri e ordinamento";
    });
  }

  // Il tasto Indietro riporta ai filtri di prima. Non si tocca l'URL qui:
  // il browser l'ha già cambiato lui, riscriverlo aggiungerebbe una voce.
  window.addEventListener("popstate", ()=>{
    readFiltersFromUrl();
    syncControlsToFilters();
    expandedSeries.clear();
    render();
  });

  // ---------------- init ----------------
  loadMetadata();
  // I filtri si leggono prima di costruire i controlli, così il primo render
  // è già quello giusto: aprire un link filtrato non deve mostrare per un
  // istante la lista intera.
  readFiltersFromUrl();
  buildChips();
  wireControls();
  syncControlsToFilters();
  renderDataSourceInfo();
  renderDashboard();
  renderList();

  if("serviceWorker" in navigator){
    window.addEventListener("load", ()=>{
      navigator.serviceWorker.register("sw.js").catch(()=>{ /* offline caching is a nice-to-have */ });
    });
  }

})();
