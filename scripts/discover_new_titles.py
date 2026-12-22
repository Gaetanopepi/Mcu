#!/usr/bin/env python3
"""
Aggiunge da solo al tracker i contenuti Marvel appena usciti.

Gira prima di fetch_tmdb_metadata.py dentro la stessa automazione. Cerca due
cose diverse, perché "è uscito qualcosa di nuovo" ha due forme:

  1. Una nuova stagione di una serie già seguita (Loki S3, Daredevil S4...).
     Si guarda l'elenco stagioni della serie su TMDB e si aggiunge quello che
     ha già una data di messa in onda passata.
  2. Un titolo nuovo di zecca (Avengers: Doomsday...). Si interroga TMDB per
     le uscite delle case di produzione Marvel e si tiene quello che il
     tracker non ha ancora.

In entrambi i casi conta solo ciò che è uscito **da poco**, dentro una finestra
di 120 giorni. La distinzione è tutto: "già uscito" è vero per l'intero catalogo
Marvel dal 1967 in poi, e prendere quello significa seppellire una checklist
curata sotto cartoni animati, corti LEGO e serie anni '90. Una stagione del 2022
che manca non è una novità — è una lacuna del tracker, e va valutata a mano.

Il tracker resta comunque una checklist di cose da guardare, non un calendario
di annunci: un titolo con data futura non entra nella lista finché quella data
non arriva. Finisce però in assets/upcoming.js, da cui la pagina ricava il
riquadro "In arrivo".

Una casa di produzione giusta non basta a fare un titolo giusto: sotto Marvel
Studios TMDB archivia anche podcast, riedizioni al cinema e corti per bambini.
Ogni candidato passa quindi da reject_reason(), e ogni scarto viene stampato
con il suo motivo.

Il file assets/data.js viene riscritto solo se c'è davvero qualcosa da
aggiungere, e le voci nuove finiscono in fondo con "autoAdded": true, così si
distinguono a colpo d'occhio da quelle curate a mano.

Richiede TMDB_API_KEY. Con DISCOVER_DRY_RUN=1 stampa cosa farebbe senza
toccare niente.
"""
import json
import os
import re
import sys
import time
import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fetch_tmdb_metadata import (  # noqa: E402  (riuso: stessa gestione di retry, lingua e parsing)
    api_get, load_tracker_data, normalize, clean_title, parse_season_suffix,
    write_if_changed, DATA_JS_PATH, OUTPUT_PATH, REQUEST_DELAY, ROOT,
)

UPCOMING_PATH = os.path.join(ROOT, "assets", "upcoming.js")

DRY_RUN = os.environ.get("DISCOVER_DRY_RUN", "").strip() not in ("", "0", "false")

# Solo le due case che producono il canone che questo tracker segue. Marvel
# Animation e Marvel Entertainment esistono da decenni e trascinerebbero dentro
# tutto il catalogo storico — cartoni LEGO, serie animate anni '90 — che non
# c'entra con una checklist dell'MCU. Quelle voci si aggiungono a mano.
MARVEL_COMPANIES = (
    420,    # Marvel Studios
    19551,  # Marvel Television
)

# "Appena uscito" è una finestra, non "data già passata": senza questo vincolo
# l'intero catalogo Marvel soddisfa la condizione, perché è tutto già uscito.
WINDOW_DAYS = int(os.environ.get("DISCOVER_WINDOW_DAYS", "120"))

# Quante voci può aggiungere un singolo giro prima di fermarsi a chiedere.
# Una giornata vera ne porta zero o una; Marvel non pubblica otto contenuti in
# quattro mesi. Un numero più alto non è una settimana ricca, è un filtro che
# ha smesso di filtrare — ed è successo davvero: un giro ne aggiunse 67, con
# dentro cartoni del 1967, prima che la finestra temporale esistesse. Meglio
# non scrivere niente e farsi guardare, che sporcare una lista curata.
MAX_ADDITIONS = int(os.environ.get("DISCOVER_MAX_ADDITIONS", "8"))

# TMDB non conosce le Fasi: per i titoli nuovi si assume l'era corrente.
# Da aggiornare quando Marvel apre la Fase 7 — è l'unica riga da toccare.
CURRENT_PHASE = 6
CURRENT_SAGA = "Multiverse Saga"

# Generi da ignorare: "making of", documentari promozionali, talk show,
# notiziari e programmi per bambini escono con la stessa casa di produzione dei
# film ma non sono contenuti da spuntare.
SKIP_GENRES = {99, 10767, 10763, 10762}

# Titoli che dicono da soli di non essere un film o una serie del tracker.
JUNK_TITLE = re.compile(
    r"\b(podcast|making of|behind the scenes|featurette|special look|assembled|"
    r"trailer|lego|hot wheels|spidey)\b")

# Parole che indicano un'altra edizione di qualcosa che esiste già.
EDITION_WORDS = re.compile(
    r"\b(encore|re release|rerelease|extended|imax|remastered|anniversary|"
    r"director s|special|cut|edition|version|in concert)\b")

# Sotto questa durata è un corto promozionale: gli speciali veri partono da 48'.
MIN_MOVIE_MINUTES = 40
# Sotto questa è uno speciale, non un film.
SPECIAL_MAX_MINUTES = 75

# Una scheda che nessuno ha votato è quasi sempre un abbozzo o un doppione. Un
# titolo vero ci arriva in un giorno o due, e la finestra ne dura 120: qui si
# rimanda, non si perde niente.
MIN_VOTES = 10

# Scartati a mano: non devono rientrare nemmeno se un filtro cambia.
EXCLUDED = {
    ("movie", 1750432),   # Spidey and the Avengers: Halloween Team-Up!
    ("movie", 1788316),   # Avengers End Game: Encore (doppione della riedizione)
    ("movie", 1802674),   # Hot Wheels Let's Race: Attack of the T-Rex
    ("movie", 1823245),   # VisionQuest Official Podcast
}

# Fin dove guarda il riquadro "In arrivo": oltre, le date sono segnaposto.
UPCOMING_DAYS = 540

# Durata di ripiego per una stagione appena uscita, finché il fetch dei
# metadati non calcola le ore vere sui runtime dei singoli episodi.
TYPICAL_EPISODE_MINUTES = 45


def today():
    return datetime.date.today().isoformat()


def window_start():
    """La data più vecchia che conta ancora come "appena uscito"."""
    return (datetime.date.today() - datetime.timedelta(days=WINDOW_DAYS)).isoformat()


def just_released(date):
    """Uscito davvero, e uscito da poco."""
    return bool(date) and window_start() <= date <= today()


def load_metadata_items():
    """tmdbId dei titoli già risolti, per sapere quali serie interrogare."""
    try:
        with open(OUTPUT_PATH, encoding="utf-8") as f:
            content = f.read()
    except FileNotFoundError:
        return {}
    match = re.search(r"const\s+TMDB_METADATA\s*=\s*(\{.*\});", content, re.S)
    if not match:
        return {}
    try:
        return (json.loads(match.group(1)) or {}).get("items") or {}
    except ValueError:
        return {}


def title_key(title):
    """Chiave di confronto senza spazi: "Vision Quest" e "VisionQuest" sono la
    stessa serie, "End Game" e "Endgame" lo stesso film."""
    return normalize(clean_title(title)).replace(" ", "")


def reject_reason(data, media_type, known, upcoming=False):
    """Perché un candidato non va nel tracker, o None se va bene."""
    if (media_type, data.get("id")) in EXCLUDED:
        return "escluso a mano"
    names = [normalize(data.get(k)) for k in
             ("title", "name", "original_title", "original_name") if data.get(k)]
    if any(JUNK_TITLE.search(n) for n in names):
        return "materiale promozionale o per bambini"
    if any(EDITION_WORDS.search(n) and EDITION_WORDS.sub("", n).replace(" ", "") in known
           for n in names):
        return "riedizione di un titolo già presente"
    if {g.get("id") for g in data.get("genres") or []} & SKIP_GENRES:
        return "genere non pertinente"
    if not data.get("poster_path"):
        return "scheda senza locandina"
    runtime = data.get("runtime") or 0
    if media_type == "movie" and 0 < runtime < MIN_MOVIE_MINUTES:
        return f"corto di {runtime} minuti"
    if not upcoming and (data.get("vote_count") or 0) < MIN_VOTES:
        return f"solo {data.get('vote_count') or 0} voti: si riprova al prossimo giro"
    return None


def tracked_keys(items):
    """Titoli già presenti, normalizzati, per non aggiungere doppioni.

    Di ogni serie si registra sia il titolo come sta nel tracker ("Loki S1")
    sia quello senza suffisso di stagione ("Loki"), perché TMDB conosce solo
    il secondo: confrontando solo il primo, ogni serie già seguita risulterebbe
    sconosciuta e verrebbe riaggiunta come nuova.
    """
    keys = set()
    for item in items:
        keys.add(title_key(item["title"]))
        parsed = parse_season_suffix(item["title"])
        if parsed:
            keys.add(title_key(parsed[0]))
    return keys


def tracked_series(items):
    """Per ogni serie seguita: stagione più alta, voce da cui ereditare i campi,
    e *tutte* le stagioni note.

    L'elenco completo serve perché l'id TMDB della serie va cercato nei
    metadati, e una stagione appena aggiunta non ne ha ancora uno: tutte le
    stagioni puntano comunque alla stessa serie, quindi ne basta una qualsiasi
    già risolta. Senza questo, la prima stagione aggiunta in automatico
    bloccherebbe per sempre la scoperta di quelle successive.
    """
    series = {}
    for item in items:
        parsed = parse_season_suffix(item["title"])
        if not parsed:
            continue
        base, season = parsed
        key = normalize(clean_title(base))
        current = series.get(key)
        if not current:
            series[key] = {"base": clean_title(base), "max_season": season,
                           "template": item, "members": [item]}
            continue
        current["members"].append(item)
        if season > current["max_season"]:
            current["max_season"] = season
            current["template"] = item
    return series


def upcoming_entry(title, date, media_type, tmdb_id, season, poster):
    return {"title": title, "date": date, "mediaType": media_type,
            "tmdbId": tmdb_id, "seasonNumber": season, "posterPath": poster}


def is_upcoming(date):
    limit = (datetime.date.today() + datetime.timedelta(days=UPCOMING_DAYS)).isoformat()
    return bool(date) and today() < date <= limit


def discover_new_seasons(items, metadata, api_key, upcoming):
    """Stagioni uscite di serie che il tracker segue già.

    Quelle con una data futura finiscono in `upcoming`.
    """
    found = []
    for key, info in tracked_series(items).items():
        entry = next((m for m in (metadata.get(str(i["id"])) for i in info["members"])
                      if m and m.get("ok") and m.get("mediaType") == "tv"), None)
        if not entry:
            continue
        try:
            data = api_get(f"/tv/{entry['tmdbId']}", {}, api_key)
        except Exception as e:
            print(f"  [warn] stagioni non leggibili per {info['base']}: {e}", file=sys.stderr)
            continue
        time.sleep(REQUEST_DELAY)
        for season in data.get("seasons") or []:
            number = season.get("season_number") or 0
            air = season.get("air_date") or ""
            if number <= info["max_season"] or number == 0:
                continue
            if is_upcoming(air):
                upcoming.append(upcoming_entry(
                    f"{data.get('name') or info['base']} — Stagione {number}", air, "tv",
                    entry["tmdbId"], number, season.get("poster_path") or data.get("poster_path")))
                continue
            if not just_released(air):
                # Annunciata ma non ancora in onda, oppure vecchia: una stagione
                # del 2022 mancante non è una novità, è una lacuna del tracker,
                # e va valutata a mano invece che etichettata come era corrente.
                continue
            template = info["template"]
            episodes = season.get("episode_count") or 0
            found.append({
                "title": f"{info['base']} S{number}",
                "format": template["format"],
                "hours": round(episodes * TYPICAL_EPISODE_MINUTES / 60, 1) or template["hours"],
                "category": template["category"],
                "priority": template["priority"],
                # Una serie fuori dal canone MCU resta fuori anche con una
                # stagione nuova; una dentro il canone entra nell'era corrente.
                "phase": CURRENT_PHASE if template.get("phase") else None,
                "saga": CURRENT_SAGA if template.get("saga") else None,
                "year": int(air[:4]),
                "continuity": template.get("continuity") or "MCU",
            })
    return found


def discover_new_titles(items, metadata, api_key, upcoming):
    """Film e serie Marvel che il tracker non ha ancora.

    Quelli usciti da poco vengono restituiti, quelli con una data futura
    finiscono in `upcoming`.
    """
    known = tracked_keys(items)
    # L'id TMDB è il confronto più sicuro: non dipende da come è scritto il titolo.
    seen = {(m.get("mediaType"), m.get("tmdbId")) for m in metadata.values() if m.get("ok")}
    tomorrow = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
    horizon = (datetime.date.today() + datetime.timedelta(days=UPCOMING_DAYS)).isoformat()
    found = []
    for company_id in MARVEL_COMPANIES:
        for media_type in ("movie", "tv"):
            is_movie = media_type == "movie"
            field = "primary_release_date" if is_movie else "first_air_date"
            # La finestra si chiede direttamente a TMDB: così torna solo
            # l'uscito di fresco invece di tutto il catalogo della casa.
            for start, end in ((window_start(), today()), (tomorrow, horizon)):
                try:
                    results = api_get(f"/discover/{media_type}", {
                        "with_companies": company_id,
                        f"{field}.gte": start,
                        f"{field}.lte": end,
                    }, api_key).get("results") or []
                except Exception as e:
                    print(f"  [warn] discover {media_type} per la casa {company_id} fallito: {e}", file=sys.stderr)
                    continue
                time.sleep(REQUEST_DELAY)
                for result in results:
                    evaluate_candidate(result, media_type, known, seen, found, upcoming, api_key)
    return found


def evaluate_candidate(result, media_type, known, seen, found, upcoming, api_key):
    """Decide se un risultato va nel tracker, fra le uscite in arrivo o da nessuna parte."""
    is_movie = media_type == "movie"
    title = (result.get("original_title") or result.get("original_name") or "").strip()
    if not title or (media_type, result["id"]) in seen or title_key(title) in known:
        return
    seen.add((media_type, result["id"]))   # evita doppioni fra una casa e l'altra
    date = result.get("release_date") or result.get("first_air_date") or ""
    future = is_upcoming(date)
    if not future and not just_released(date):
        return
    try:
        # Durata e numero di voti attendibili stanno solo nella scheda completa.
        data = api_get(f"/{media_type}/{result['id']}", {}, api_key)
    except Exception as e:
        print(f"  [warn] scheda non leggibile per {title}: {e}", file=sys.stderr)
        return
    time.sleep(REQUEST_DELAY)
    reason = reject_reason(data, media_type, known, upcoming=future)
    if reason:
        print(f"  - scartato {title} ({media_type} {result['id']}, {date}): {reason}")
        return
    if future:
        upcoming.append(upcoming_entry(data.get("title") or data.get("name") or title, date,
                                       media_type, result["id"], None, data.get("poster_path")))
        return
    known.add(title_key(title))
    runtime = data.get("runtime") or 0
    episodes = data.get("number_of_episodes") or 0
    found.append({
        "title": title if is_movie else f"{title} S1",
        "format": "TV" if not is_movie else "Special" if 0 < runtime < SPECIAL_MAX_MINUTES else "Movie",
        "hours": (round(runtime / 60, 1) or 2.0) if is_movie
                 else (round(episodes * TYPICAL_EPISODE_MINUTES / 60, 1) or 4.5),
        "category": "MCU" if is_movie else "MCU Disney+",
        "priority": "Essential",
        "phase": CURRENT_PHASE,
        "saga": CURRENT_SAGA,
        "year": int(date[:4]),
        "continuity": "MCU",
    })


def write_upcoming(upcoming):
    """Riscrive l'elenco delle uscite in arrivo, dalla più vicina."""
    upcoming = sorted(upcoming, key=lambda u: (u["date"], u["title"]))
    for u in upcoming:
        print(f"  > in arrivo {u['date']}: {u['title']}")
    write_if_changed(UPCOMING_PATH,
                     "/* Generated by scripts/discover_new_titles.py — do not edit by hand. */\n"
                     "const UPCOMING_DATA = " + json.dumps(upcoming, ensure_ascii=False, indent=1) + ";\n")


def write_data_js(items):
    with open(DATA_JS_PATH, "w", encoding="utf-8") as f:
        f.write("const TRACKER_DATA = ")
        f.write(json.dumps(items, ensure_ascii=False, indent=1))
        f.write(";\n")


def main():
    api_key = os.environ.get("TMDB_API_KEY", "").strip()
    if not api_key:
        print("TMDB_API_KEY non impostata — esco.", file=sys.stderr)
        sys.exit(1)

    items = load_tracker_data()
    metadata = load_metadata_items()
    print(f"Tracker: {len(items)} titoli, metadati risolti: {sum(1 for v in metadata.values() if v.get('ok'))}")

    upcoming = []
    additions = (discover_new_seasons(items, metadata, api_key, upcoming)
                 + discover_new_titles(items, metadata, api_key, upcoming))
    if not DRY_RUN:
        write_upcoming(upcoming)

    if not additions:
        print("Nessun contenuto nuovo da aggiungere.")
        summary = os.environ.get("GITHUB_STEP_SUMMARY")
        if summary:
            with open(summary, "a", encoding="utf-8") as f:
                f.write("## Nuovi contenuti\n\nNessuna novità: il tracker è già aggiornato.\n\n")
        return

    if len(additions) > MAX_ADDITIONS:
        print(f"Trovati {len(additions)} contenuti da aggiungere, oltre il limite di {MAX_ADDITIONS}. "
              f"Non è un'annata ricca: è il segno che qualcosa non sta più filtrando. "
              f"assets/data.js non è stato toccato — controlla l'elenco qui sotto e, se è davvero "
              f"tutto legittimo, rilancia con DISCOVER_MAX_ADDITIONS più alto.", file=sys.stderr)
        for a in additions:
            print(f"    {a['title']} ({a['year']}, {a['format']})", file=sys.stderr)
        summary = os.environ.get("GITHUB_STEP_SUMMARY")
        if summary:
            with open(summary, "a", encoding="utf-8") as f:
                f.write(f"## Nuovi contenuti — fermato\n\n"
                        f"Trovati **{len(additions)}** contenuti, oltre il limite di {MAX_ADDITIONS}: "
                        f"il tracker non è stato modificato.\n\n")
                for a in additions:
                    f.write(f"- {a['title']} ({a['year']}, {a['format']})\n")
                f.write("\n")
        sys.exit(1)

    next_id = max(i["id"] for i in items) + 1
    # Un titolo appena uscito va in coda alla cronologia della SUA continuità:
    # è l'ultimo in ordine di eventi proprio perché è l'ultimo arrivato. Una
    # nuova stagione di una serie Netflix resta nel blocco Defenders, non
    # migra nell'MCU.
    coda = {}
    for i in items:
        c = i.get("continuity") or "MCU"
        coda[c] = max(coda.get(c, 0), i.get("chrono") or 0)
    for addition in additions:
        cont = addition.get("continuity") or "MCU"
        coda[cont] = coda.get(cont, 0) + 1
        addition["id"] = next_id
        addition["autoAdded"] = True
        addition["continuity"] = cont
        addition["chrono"] = coda[cont]
        next_id += 1
        print(f"  + #{addition['id']} {addition['title']} ({addition['year']}, {addition['format']})")

    # L'ordine dei campi segue quello delle voci curate a mano, così il diff
    # del file resta leggibile.
    ordered = [{k: a[k] for k in
                ("id", "title", "format", "hours", "category", "priority", "phase", "saga",
                 "year", "continuity", "chrono", "autoAdded")}
               for a in additions]

    if DRY_RUN:
        print("DISCOVER_DRY_RUN attivo: assets/data.js non è stato toccato.")
        return

    write_data_js(items + ordered)
    print(f"Aggiunti {len(ordered)} titoli: il tracker passa da {len(items)} a {len(items) + len(ordered)}.")

    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write(f"## Nuovi contenuti\n\n**{len(ordered)} aggiunti** al tracker:\n\n")
            for a in ordered:
                f.write(f"- #{a['id']} **{a['title']}** — {a['year']}, {a['format']}\n")
            f.write("\n")


if __name__ == "__main__":
    main()
