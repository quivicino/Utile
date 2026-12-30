/*
 * Qui Utile – logica pura (nessun accesso a DOM o rete).
 * Funziona sia nel browser (window.QU) sia in Node (module.exports) per i test.
 */
(function (root) {
  "use strict";

  const NON_INDICATO = "non indicato";

  // ---------- Distanze ----------
  function distanza(lat1, lon1, lat2, lon2) {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(a));
  }
  function formattaDistanza(m) {
    if (m < 995) return Math.round(m / 10) * 10 + " m";
    return (m / 1000).toFixed(1).replace(".", ",").replace(",0", "") + " km";
  }
  function minutiAPiedi(m) { return Math.max(1, Math.round(m / 80)); }   // ~4,8 km/h

  // Metri tra due riquadri [sud, ovest, nord, est]: 0 se si toccano. Un punto è un riquadro senza lati.
  function distanzaRiquadri(a, b) {
    const dLat = Math.max(0, a[0] - b[2], b[0] - a[2]);
    const dLon = Math.max(0, a[1] - b[3], b[1] - a[3]);
    const lat = (a[0] + b[2]) / 2 * Math.PI / 180;
    return Math.hypot(dLat * 111320, dLon * 111320 * Math.cos(lat));
  }

  // ---------- OpenStreetMap ----------
  function queryOverpass(lat, lon, raggio) {
    const a = `(around:${Math.round(raggio)},${lat.toFixed(6)},${lon.toFixed(6)})`;
    return `[out:json][timeout:25];
(
  nwr["amenity"~"^(atm|bank|post_office|toilets|drinking_water|bar|cafe|pub)$"]${a};
  nwr["atm"="yes"]${a};
  nwr["toilets"="yes"]${a};
  nwr["drinking_water"="yes"]["amenity"="fountain"]${a};
  nwr["drinking_water"="yes"]["man_made"~"^(water_tap|water_well)$"]${a};
  nwr["drinking_water"="yes"]["natural"="spring"]${a};
);
out tags bb;`;
  }

  // Nomi diversi della stessa banca: servono solo a riconoscere i doppioni.
  const STESSA_BANCA = [
    [/intesa|san ?paolo/, "intesa"], [/unicredit/, "unicredit"], [/\bbper\b|popolare dell emilia/, "bper"],
    [/poste|posta(mat|le)|bancoposta/, "poste"], [/\bbpm\b|popolare di milano|banco popolare/, "bpm"],
    [/\bmps\b|paschi/, "mps"], [/credit agricole|cariparma|creval|credito valtellinese/, "agricole"],
    [/\bbnl\b|nazionale del lavoro/, "bnl"], [/popolare di sondrio/, "sondrio"],
    [/\bbcc\b|credito cooperativo/, "bcc"], [/deutsche/, "deutsche"], [/desio/, "desio"]
  ];
  function chiaveBanca(nome) {
    if (!nome) return null;
    const s = nome.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/s\.p\.a\.?/g, "").replace(/[^a-z0-9]+/g, " ").trim();
    for (const [re, k] of STESSA_BANCA) if (re.test(s)) return k;
    const corto = s.replace(/\b(banca|banco|spa|filiale|agenzia|sportello|atm|bancomat|di|del|della)\b/g, "")
      .replace(/\s+/g, " ").trim();
    return corto || s || null;
  }

  const GENERICO = /^(atm|bancomat|sportello( automatico| bancomat)?|cash ?point|prelievo|banca)$/i;
  const primo = (...v) => {
    const x = v.find((s) => s && s.trim() && !GENERICO.test(s.trim()));
    return x ? x.trim() : null;
  };

  function riquadro(el) {
    if (el.lat != null) return [el.lat, el.lon, el.lat, el.lon];
    const b = el.bounds;
    return b ? [b.minlat, b.minlon, b.maxlat, b.maxlon] : null;
  }

  // Un elemento può valere per più categorie: una stazione può avere sia il bancomat sia il bagno.
  function leggiElemento(el) {
    const t = el.tags || {}, bbox = riquadro(el);
    if (!bbox) return [];
    const base = { id: el.type + "/" + el.id, bbox, lat: (bbox[0] + bbox[2]) / 2, lon: (bbox[1] + bbox[3]) / 2, quanti: 1 };
    return [leggiBancomat(t), leggiBagno(t), leggiFontanella(t), leggiBar(t)].filter(Boolean).map((v) => ({ ...base, ...v }));
  }
  const chiuso = (accesso) => /^(private|no)$/.test(accesso || "");

  // Bagni pubblici: amenity=toilets, tranne quelli per i soli clienti di un locale, che stanno con i bar.
  function leggiBagno(t) {
    if (t.amenity !== "toilets" || t.access === "customers" || chiuso(t.access)) return null;
    return { categoria: "bagno", tipo: "bagno", sede: t.name || null, ...datiBagno(t) };
  }
  const datiBagno = (t) => ({
    costo: t.fee || null, prezzo: t.charge || null, orari: t.opening_hours || null,
    rotelle: t["toilets:wheelchair"] || t.wheelchair || null, fasciatoio: t.changing_table || t.diaper || null
  });

  /*
   * Bar: bar, caffè e pub, con o senza bagno (tipo "bar"). Nella stessa categoria stanno gli altri luoghi che
   * hanno un bagno, come ristoranti, stazioni e municipi (toilets=yes, tipo "locale"), e i bagni segnati da soli
   * ma per i soli clienti (tipo "servizi"). Il campo bagno dice se c'è e chi può usarlo.
   */
  function leggiBar(t) {
    if (chiuso(t.access)) return null;
    if (t.amenity === "toilets") {
      return t.access === "customers" ? { categoria: "bar", tipo: "servizi", sede: t.name || null, bagno: "clienti", ...datiBagno(t) } : null;
    }
    const bar = /^(bar|cafe|pub)$/.test(t.amenity || "");
    if (!bar && t.toilets !== "yes") return null;
    const accesso = t["toilets:access"] || "", stazione = /^(station|halt)$/.test(t.railway || "");
    const bagno = t.toilets === "no" ? "no" : t.toilets !== "yes" ? null
      : /^(yes|public|permissive)$/.test(accesso) || (stazione && !accesso) ? "aperto"
        : accesso === "customers" ? "clienti" : accesso === "key" ? "chiave" : chiuso(accesso) ? "chiuso" : "ignoto";
    if (!bar && /^(chiave|chiuso)$/.test(bagno)) return null;
    return {
      categoria: "bar", tipo: bar ? "bar" : "locale", genere: genere(t), sede: t.name || null, stazione, bagno,
      via: t["addr:street"] ? t["addr:street"] + (t["addr:housenumber"] ? " " + t["addr:housenumber"] : "") : null,
      costo: t["toilets:fee"] || null, prezzo: t["toilets:charge"] || null,
      orari: (bar ? t.opening_hours : t["toilets:opening_hours"]) || null, orariSede: bar ? null : t.opening_hours || null,
      rotelle: (bar ? t.wheelchair : t["toilets:wheelchair"]) || null, rotelleSede: bar ? null : t.wheelchair || null,
      bagnoRotelle: t["toilets:wheelchair"] || null, fasciatoio: t.changing_table || t.diaper || null
    };
  }
  const GENERI = {
    bar: "Bar", cafe: "Bar", pub: "Pub", restaurant: "Ristorante", fast_food: "Fast food", ice_cream: "Gelateria", fuel: "Distributore",
    townhall: "Municipio", library: "Biblioteca", place_of_worship: "Luogo di culto", bank: "Banca", post_office: "Ufficio postale",
    pharmacy: "Farmacia", hospital: "Ospedale", cinema: "Cinema", theatre: "Teatro", marketplace: "Mercato", parking: "Parcheggio",
    hotel: "Hotel", museum: "Museo", alpine_hut: "Rifugio", camp_site: "Campeggio", caravan_site: "Area camper", information: "Punto informazioni",
    picnic_site: "Area picnic", park: "Parco", sports_centre: "Centro sportivo", playground: "Parco giochi"
  };
  const genere = (t) => GENERI[t.amenity] || (/^(station|halt)$/.test(t.railway || "") ? "Stazione" : null) ||
    GENERI[t.tourism] || GENERI[t.leisure] || (t.shop ? "Negozio" : "Locale");

  // Fontanelle: amenity=drinking_water, più fontane, rubinetti, pozzi e sorgenti segnati come potabili.
  function leggiFontanella(t) {
    const propria = t.amenity === "drinking_water";
    const altra = t.drinking_water === "yes" &&
      (t.amenity === "fountain" || /^(water_tap|water_well)$/.test(t.man_made || "") || t.natural === "spring");
    if ((!propria && !altra) || t.drinking_water === "no" || chiuso(t.access)) return null;
    return {
      categoria: "acqua", sede: t.name || null,
      tipo: t.natural === "spring" ? "sorgente" : t.amenity === "fountain" ? "fontana" : t.man_made === "water_well" ? "pozzo" : "fontanella",
      orari: t.opening_hours || null, bottiglia: t.bottle || null, rotelle: t.wheelchair || null,
      soloClienti: t.access === "customers" ? "yes" : null
    };
  }

  function leggiBancomat(t) {
    const atm = t.amenity === "atm";
    // Banche e uffici postali di cui OpenStreetMap non dice né che hanno il bancomat né che non ce l'hanno
    const probabile = !t.atm && (t.amenity === "bank" || t.amenity === "post_office") && !/banca d.italia/i.test(t.name || "");
    if (!atm && t.atm !== "yes" && !probabile) return null;
    if (chiuso(t.access)) return null;
    let tipo, banca, sede = null;
    if (atm) {
      tipo = "sportello";
      banca = primo(t.operator, t.brand, t.name);
      if (banca && chiaveBanca(banca) === "poste") banca = "Poste Italiane";
    } else if (t.amenity === "bank") {
      tipo = "banca";
      banca = primo(t.brand, t.name, t.operator);
      sede = t.name || null;
    } else if (t.amenity === "post_office") {
      tipo = "posta";
      banca = "Poste Italiane";
      sede = t.name || "Ufficio postale";
    } else {
      // Negozi, stazioni, centri commerciali: il nome è quello del locale, non della banca.
      tipo = t.shop ? "negozio" : "altro";
      banca = primo(t["atm:operator"], t["operator:atm"], t["atm:brand"]);
      sede = primo(t.name, t.brand, t.operator);
    }
    return {
      categoria: "bancomat", tipo, banca, sede, probabile,
      via: t["addr:street"] ? t["addr:street"] + (t["addr:housenumber"] ? " " + t["addr:housenumber"] : "") : null,
      // Gli orari e l'accesso di una banca o di un negozio non sono per forza quelli dello sportello:
      // si tengono separati e l'app lo scrive.
      orari: (atm ? t.opening_hours : t["opening_hours:atm"]) || null,
      orariSede: atm ? null : t.opening_hours || null,
      versamento: (atm ? t.cash_in : t["atm:cash_in"] || t.cash_in) || null,
      rotelle: atm ? t.wheelchair || null : null,
      rotelleSede: atm ? null : t.wheelchair || null
    };
  }

  // ---------- Doppioni ----------
  const CAMPI = ["banca", "sede", "via", "orari", "orariSede", "versamento", "rotelle", "rotelleSede", "costo", "prezzo", "fasciatoio", "bottiglia", "bagno", "bagnoRotelle"];
  function completa(a, b) { for (const c of CAMPI) if (!a[c] && b[c]) a[c] = b[c]; }

  /*
   * In OpenStreetMap lo stesso bancomat può esserci due volte: come punto (amenity=atm) e come
   * caratteristica della banca o del negozio (atm=yes). Regole:
   * - banche diverse e note: mai unite, anche se vicine;
   * - sportelli della stessa banca entro 20 m: una voce sola, che dice quanti sono;
   * - la stessa sede segnata due volte (punto + edificio) entro 40 m: una voce sola;
   * - sportello e sede entro 40 m (25 m se la banca di uno dei due non è nota): resta lo sportello,
   *   che ha la posizione precisa, completato con i dati della sede;
   * - una banca con il bancomat solo probabile sparisce se lì vicino ce n'è uno confermato della stessa banca.
   */
  function unisciBancomat(voci) {
    const k = (v) => chiaveBanca(v.banca);
    const sportelli = [], sedi = [];
    for (const v of voci.filter((x) => x.tipo === "sportello")) {
      const g = sportelli.find((s) => {
        const d = distanzaRiquadri(s.bbox, v.bbox), a = k(s), b = k(v);
        return a && a === b ? d <= 20 : (!a || !b) && d <= 5;
      });
      if (g) { g.quanti++; completa(g, v); } else sportelli.push({ ...v });
    }
    // Prima le sedi confermate: se la stessa banca è segnata due volte, vince quella con il bancomat certo
    for (const v of voci.filter((x) => x.tipo !== "sportello").sort((a, b) => a.probabile - b.probabile)) {
      const g = sedi.find((s) => {
        const stessa = k(s) || k(v) ? k(s) === k(v) : s.sede && v.sede && s.sede.toLowerCase() === v.sede.toLowerCase();
        return stessa && distanzaRiquadri(s.bbox, v.bbox) <= 40;
      });
      if (g) completa(g, v); else sedi.push({ ...v });
    }
    // Prima le sedi con la banca nota, così uno sportello senza nome va alla banca e non al negozio accanto
    sedi.sort((a, b) => (k(b) ? 1 : 0) - (k(a) ? 1 : 0) || a.probabile - b.probabile);
    const rimaste = [];
    for (const s of sedi) {
      const ks = k(s);
      const vicini = sportelli.map((x) => ({ x, d: distanzaRiquadri(x.bbox, s.bbox), kx: k(x) }));
      let suoi = vicini.filter((v) => ks && v.kx === ks && v.d <= 40);
      if (!suoi.length) {
        suoi = vicini.filter((v) => (!ks || !v.kx) && !v.x.conSede && v.d <= 25)
          .sort((a, b) => a.d - b.d).slice(0, 1);
      }
      if (!suoi.length) { rimaste.push(s); continue; }
      for (const { x } of suoi) { completa(x, s); x.conSede = true; }
    }
    return sportelli.concat(rimaste);
  }

  /*
   * Bagni: uomini e donne segnati a parte, o punto + edificio, entro 15 m diventano una voce.
   * Fontanelle: una voce entro 5 m.
   */
  function unisciVicini(voci, metri) {
    const out = [];
    for (const v of voci) {
      const g = out.find((x) => distanzaRiquadri(x.bbox, v.bbox) <= metri);
      if (g) completa(g, v); else out.push({ ...v });
    }
    return out;
  }

  /*
   * Bar e altri locali con bagno:
   * - stesso nome entro 15 m (punto + edificio): una voce sola; locali diversi restano separati anche se confinano;
   * - uno senza nome entro 3 m da un altro è lo stesso;
   * - un bagno per i clienti entro 15 m da un locale diventa un dato del locale più vicino;
   * - un locale che non è un bar sparisce se il suo bagno è già tra i pubblici: dentro la stazione o entro 40 m,
   *   dentro un altro luogo o entro 5 m.
   */
  function unisciBar(voci, bagni) {
    const nome = (v) => (v.sede || "").toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "").replace(/^(bar|caffe|cafe|pub)(?=.)/, "");
    const posti = [];
    for (const v of voci.filter((x) => x.tipo !== "servizi").sort((a, b) => (a.tipo !== "bar") - (b.tipo !== "bar") || !a.sede - !b.sede)) {
      const n = nome(v);
      const g = posti.find((x) => Math.abs(x.lat - v.lat) < 0.02 && (n && x.nome ? n === x.nome && distanzaRiquadri(x.bbox, v.bbox) <= 15
        : v.tipo === x.tipo && distanzaRiquadri(x.bbox, v.bbox) <= 3));
      if (g) completa(g, v); else posti.push({ ...v, nome: n });
    }
    const servizi = unisciVicini(voci.filter((v) => v.tipo === "servizi"), 15).filter((s) => {
      const p = posti.map((x) => ({ x, d: distanzaRiquadri(x.bbox, s.bbox) })).filter((y) => y.d <= 15).sort((a, b) => a.d - b.d)[0];
      if (!p) return true;
      if (!p.x.bagno || p.x.bagno === "ignoto") p.x.bagno = "clienti";
      completa(p.x, { costo: s.costo, prezzo: s.prezzo, fasciatoio: s.fasciatoio, bagnoRotelle: s.rotelle });
      return false;
    });
    return posti.filter((o) => {
      if (o.tipo === "bar") return true;
      const suoi = bagni.filter((b) => distanzaRiquadri(b.bbox, o.bbox) <= (o.stazione ? 40 : 5));
      // I dati di un locale per clienti non si attribuiscono al bagno pubblico accanto
      if (o.bagno === "aperto") suoi.forEach((b) => completa(b, o));
      return !suoi.length;
    }).concat(servizi);
  }
  function unisci(voci) {
    const di = (c) => voci.filter((v) => v.categoria === c);
    const bagni = unisciVicini(di("bagno"), 15);
    return [...unisciBancomat(di("bancomat")), ...bagni, ...unisciVicini(di("acqua"), 5), ...unisciBar(di("bar"), bagni)];
  }

  function analizza(json, lat, lon, raggio) {
    const visti = new Set(), voci = [];
    // I doppioni si cercano un po' oltre il cerchio, altrimenti sul bordo cambierebbero
    for (const el of (json && json.elements) || []) {
      const id = el.type + "/" + el.id;
      if (visti.has(id)) continue;
      visti.add(id);
      for (const v of leggiElemento(el)) if (distanza(lat, lon, v.lat, v.lon) <= raggio + 150) voci.push(v);
    }
    return unisci(voci)
      .map((v) => ({ ...v, distanza: distanza(lat, lon, v.lat, v.lon) }))
      .filter((v) => v.distanza <= raggio)
      .sort((a, b) => a.distanza - b.distanza);
  }

  // ---------- Testi ----------
  const GIORNI = { Mo: "lun", Tu: "mar", We: "mer", Th: "gio", Fr: "ven", Sa: "sab", Su: "dom", PH: "festivi" };
  function testoOrari(o) {
    if (/^\s*(24\/7|00:00-24:00|Mo-Su 00:00-24:00)\s*$/.test(o)) return "sempre, 24 ore su 24";
    return o.replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH)\b/g, (g) => GIORNI[g])
      .replace(/\b(off|closed)\b/g, "chiuso").replace(/\bopen\b/g, "aperto")
      .replace(/\s*;\s*/g, "; ").replace(/,(?=\S)/g, ", ");
  }
  const ROTELLE = { yes: "sì", designated: "sì", limited: "parziale", no: "no" };
  const VERSAMENTO = { yes: "sì", no: "no", customers: "solo clienti della banca" };
  const ETICHETTA = { sportello: "Sportello automatico", banca: "Sportello in banca", posta: "Sportello in ufficio postale",
    negozio: "Sportello in negozio", altro: "Sportello all'interno" };

  const ETICHETTA_ACQUA = { fontanella: "Acqua potabile", fontana: "Fontana con acqua potabile", pozzo: "Pozzo con acqua potabile", sorgente: "Sorgente con acqua potabile" };
  const PRESENTE = { yes: "sì", no: "no", limited: "parziale" };

  const BAGNO = { aperto: "sì, aperto a tutti", clienti: "sì, solo clienti", chiave: "sì, si chiede la chiave",
    ignoto: "sì, accesso non indicato", chiuso: "non accessibile", no: "no" };
  const haBagno = (v) => /^(aperto|clienti|chiave|ignoto)$/.test(v.bagno || "");

  // I dettagli di ogni categoria, [nome, valore], sempre tutti: se il dato manca c'è scritto «non indicato».
  function dettagli(v) {
    const sede = /^(negozio|altro|bagno|locale)$/.test(v.tipo) ? "del luogo" : "della sede";
    const orari = ["Orari", v.orari ? testoOrari(v.orari) : v.orariSede ? testoOrari(v.orariSede) + ` (orari ${sede})` : NON_INDICATO];
    const rotelle = ["Sedia a rotelle", ROTELLE[v.rotelle] || (ROTELLE[v.rotelleSede] ? ROTELLE[v.rotelleSede] + ` (accesso ${sede})` : NON_INDICATO)];
    const costo = v.prezzo && v.costo !== "no" ? `a pagamento (${v.prezzo})`
      : v.costo === "no" ? "gratuito" : v.costo ? "a pagamento" : NON_INDICATO;
    if (v.categoria === "bar") {
      const altro = [costo !== NON_INDICATO && costo, ROTELLE[v.bagnoRotelle] === "sì" && "accessibile in sedia a rotelle",
        v.fasciatoio === "yes" && "con fasciatoio"].filter(Boolean);
      const bagno = !v.bagno ? NON_INDICATO : haBagno(v) ? [BAGNO[v.bagno], ...altro].join(", ") : BAGNO[v.bagno];
      return [["Bagno", bagno], orari, rotelle];
    }
    if (v.categoria === "bagno") {
      return [["Costo", costo], orari, rotelle, ["Fasciatoio", PRESENTE[v.fasciatoio] || NON_INDICATO]];
    }
    if (v.categoria === "acqua") return [orari, ["Adatta a riempire bottiglie", PRESENTE[v.bottiglia] || NON_INDICATO], rotelle];
    return [["Banca", v.banca || NON_INDICATO], orari, ["Versamento contanti", VERSAMENTO[v.versamento] || NON_INDICATO], rotelle];
  }
  function titolo(v) {
    if (v.categoria === "bagno") return v.sede || "Bagno pubblico";
    if (v.categoria === "bar") return v.sede || (v.tipo === "servizi" ? "Bagno per i clienti" : v.genere);
    if (v.categoria === "acqua") return v.sede || (v.tipo === "fontanella" ? "Fontanella" : v.tipo[0].toUpperCase() + v.tipo.slice(1));
    return v.banca || v.sede || "Bancomat";
  }
  function sottotitolo(v) {
    const clienti = v.soloClienti ? " · solo clienti" : "";
    if (v.categoria === "bagno") return "Bagno pubblico";
    if (v.categoria === "bar") return (v.tipo === "servizi" ? "Bagno per i clienti" : v.genere) + (v.via ? " · " + v.via : "");
    if (v.categoria === "acqua") return ETICHETTA_ACQUA[v.tipo] + clienti;
    if (v.probabile) return (v.tipo === "posta" ? "Ufficio postale" : "Banca") + " · bancomat probabile, non confermato";
    const t = v.quanti > 1 ? v.quanti + " sportelli vicini" : ETICHETTA[v.tipo];
    const dove = v.sede && v.sede !== titolo(v) ? v.sede : v.via;
    return dove ? t + " · " + dove : t;
  }
  const accessibile = (v) => /^(yes|designated)$/.test(v.rotelle || v.rotelleSede || "");
  const versa = (v) => /^(yes|customers)$/.test(v.versamento || "");

  const API = { distanza, formattaDistanza, minutiAPiedi, queryOverpass, chiaveBanca, leggiElemento, unisci, analizza,
    testoOrari, dettagli, titolo, sottotitolo, accessibile, versa, haBagno, NON_INDICATO };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.QU = API;
})(typeof window !== "undefined" ? window : globalThis);
