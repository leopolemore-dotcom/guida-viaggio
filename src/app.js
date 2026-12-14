/* Guida Vietnam — app (vanilla JS). I dati arrivano da:
   1) window.DATI: copia integrata al momento della build;
   2) localStorage: ultima copia scaricata dal Google Sheet;
   3) il Google Sheet (window.CONFIG.sheetId), scaricato all'avvio se c'è rete. */
(function () {
  'use strict';

  var CFG = window.CONFIG || {};
  var TZ = 'Asia/Ho_Chi_Minh';
  var SCHEDE = ['tappe', 'giorni', 'voli', 'luoghi', 'eventi', 'info'];
  var LS = { dati: 'vn-dati', fatto: 'vn-fatto', meteo: 'vn-meteo', cambio: 'vn-cambio', tab: 'vn-tab' };

  var D = null;            // dati correnti
  var fonte = { tipo: 'integrata', quando: CFG.buildTime || '' };
  var meteo = null;        // risposta Open-Meteo (array, uno per tappa)
  var cambio = null;       // { vnd: 27000, quando: iso }
  var mappa = null;

  // ---------- utilità ----------
  function $(s, el) { return (el || document).querySelector(s); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  function oggiISO() {
    var q = new URLSearchParams(location.search).get('oggi');
    if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) return q;
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }
  function dataObj(iso) { var p = iso.split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], 12)); }
  function addGiorni(iso, n) { var d = dataObj(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function diffGiorni(a, b) { return Math.round((dataObj(b) - dataObj(a)) / 864e5); }
  function fmt(iso, opt) { return new Intl.DateTimeFormat('it-IT', Object.assign({ timeZone: 'UTC' }, opt)).format(dataObj(iso)); }
  function fmtLungo(iso) { var s = fmt(iso, { weekday: 'long', day: 'numeric', month: 'long' }); return s.charAt(0).toUpperCase() + s.slice(1); }
  function fmtBreve(iso) { return fmt(iso, { weekday: 'short', day: 'numeric', month: 'short' }); }
  function ora(iso) { return new Date(iso).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }); }
  function numIt(n, dec) { return Number(n).toLocaleString('it-IT', { maximumFractionDigits: dec || 0 }); }

  // ---------- dati ----------
  function parseCSV(txt) {
    var rows = [], row = [], f = '', q = false;
    for (var i = 0; i < txt.length; i++) {
      var c = txt[i];
      if (q) {
        if (c === '"') { if (txt[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && txt[i + 1] === '\n') i++;
        row.push(f); rows.push(row); row = []; f = '';
      } else f += c;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    var head = (rows.shift() || []).map(function (h) { return h.trim(); });
    return rows.filter(function (r) { return r.some(function (x) { return x.trim() !== ''; }); })
      .map(function (r) { var o = {}; head.forEach(function (h, j) { o[h] = (r[j] || '').trim(); }); return o; });
  }

  function scaricaFoglio() {
    if (!CFG.sheetId || !navigator.onLine) return Promise.resolve(false);
    var base = 'https://docs.google.com/spreadsheets/d/' + encodeURIComponent(CFG.sheetId) + '/gviz/tq?tqx=out:csv&headers=1&sheet=';
    return Promise.all(SCHEDE.map(function (s) {
      return fetch(base + encodeURIComponent(s), { cache: 'no-store' }).then(function (r) {
        if (!r.ok) throw new Error(s + ' ' + r.status);
        return r.text();
      }).then(function (t) {
        if (/^\s*</.test(t)) throw new Error('foglio non condiviso');   // pagina di login al posto del CSV
        return [s, parseCSV(t)];
      });
    })).then(function (coppie) {
      var nuovi = {};
      coppie.forEach(function (c) { nuovi[c[0]] = c[1]; });
      if (!nuovi.tappe.length || !nuovi.giorni.length) throw new Error('foglio vuoto');
      D = nuovi;
      fonte = { tipo: 'foglio', quando: new Date().toISOString() };
      save(LS.dati, { dati: D, fonte: fonte });
      return true;
    }).catch(function (e) {
      fonte.errore = /fetch|network|load/i.test(e.message) || e.message === 'foglio non condiviso'
        ? 'foglio non raggiungibile (deve essere condiviso con «chiunque abbia il link»)' : e.message;
      return false;
    });
  }

  function inizializzaDati() {
    var c = load(LS.dati);
    if (c && c.dati && c.dati.tappe && c.dati.tappe.length) { D = c.dati; fonte = c.fonte; }
    else D = window.DATI;
  }

  function luogo(id) { return (D.luoghi || []).find(function (l) { return l.id === id; }); }
  function tappaById(id) { return D.tappe.find(function (t) { return t.id === id; }); }
  function tappaDi(iso) {
    var t = D.tappe.find(function (t) { return iso >= t.dal && iso < t.al; });
    if (!t) { var ult = D.tappe[D.tappe.length - 1]; if (ult && iso === ult.al) t = ult; }
    return t;
  }
  function inizio() { return D.voli.length ? D.voli[0].data : D.tappe[0].dal; }
  function fine() { return D.voli.length ? D.voli[D.voli.length - 1].data : D.tappe[D.tappe.length - 1].al; }
  function giorniViaggio() { var a = [], d = inizio(), f = fine(); while (d <= f) { a.push(d); d = addGiorni(d, 1); } return a; }
  function attivita(iso) { return D.giorni.filter(function (g) { return g.data === iso; }); }
  function eventi(iso) { return (D.eventi || []).filter(function (e) { return iso >= e.dal && iso <= (e.al || e.dal); }); }
  function voliDel(iso) { return D.voli.filter(function (v) { return v.data === iso; }); }

  function mapsUrl(l, citta) {
    if (!l) return '';
    if (l.maps) return l.maps;
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(l.nome + ', ' + (citta || 'Vietnam'));
  }
  function nomeTappa(id) { var t = tappaById(id); return t ? t.nome : ''; }

  // ---------- spunte ----------
  var fatto = load(LS.fatto) || {};
  function chiave(g) { return g.data + '|' + g.momento + '|' + g.testo.slice(0, 40); }

  // ---------- meteo ----------
  var WMO = {
    0: ['☀️', 'Sereno'], 1: ['🌤️', 'Poco nuvoloso'], 2: ['⛅', 'Parzialmente nuvoloso'], 3: ['☁️', 'Coperto'],
    45: ['🌫️', 'Nebbia'], 48: ['🌫️', 'Nebbia'], 51: ['🌦️', 'Pioviggine'], 53: ['🌦️', 'Pioviggine'], 55: ['🌦️', 'Pioviggine'],
    61: ['🌧️', 'Pioggia debole'], 63: ['🌧️', 'Pioggia'], 65: ['🌧️', 'Pioggia forte'], 80: ['🌦️', 'Rovesci'],
    81: ['🌧️', 'Rovesci'], 82: ['⛈️', 'Rovesci forti'], 95: ['⛈️', 'Temporale'], 96: ['⛈️', 'Temporale'], 99: ['⛈️', 'Temporale']
  };
  function wmo(c) { return WMO[c] || ['🌡️', '—']; }

  function caricaMeteo(forza) {
    var c = load(LS.meteo);
    if (c && c.dati) meteo = c;
    var vecchio = !c || (Date.now() - new Date(c.quando)) > 36e5;
    if (!(forza || vecchio) || !navigator.onLine) return Promise.resolve();
    var lat = D.tappe.map(function (t) { return t.lat; }).join(','), lon = D.tappe.map(function (t) { return t.lon; }).join(',');
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon +
      '&current=temperature_2m,apparent_temperature,weather_code,relative_humidity_2m,wind_speed_10m' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max' +
      '&timezone=Asia%2FBangkok&forecast_days=16';
    return fetch(url).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (j) {
      var arr = Array.isArray(j) ? j : [j];
      meteo = { quando: new Date().toISOString(), dati: arr, ids: D.tappe.map(function (t) { return t.id; }) };
      save(LS.meteo, meteo);
    }).catch(function () {});
  }
  function meteoTappa(id) {
    if (!meteo || !meteo.dati) return null;
    var i = (meteo.ids || []).indexOf(id);
    return i >= 0 ? meteo.dati[i] : null;
  }
  function meteoGiorno(id, iso) {
    var m = meteoTappa(id); if (!m || !m.daily) return null;
    var i = m.daily.time.indexOf(iso); if (i < 0) return null;
    return { code: m.daily.weather_code[i], max: m.daily.temperature_2m_max[i], min: m.daily.temperature_2m_min[i],
      pioggia: m.daily.precipitation_probability_max[i], uv: m.daily.uv_index_max[i] };
  }

  // ---------- cambio ----------
  function caricaCambio() {
    var c = load(LS.cambio);
    if (c) cambio = c;
    if ((c && Date.now() - new Date(c.quando) < 432e5) || !navigator.onLine) return Promise.resolve();
    return fetch('https://open.er-api.com/v6/latest/EUR').then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.rates && j.rates.VND) { cambio = { vnd: j.rates.VND, quando: new Date().toISOString() }; save(LS.cambio, cambio); }
    }).catch(function () {});
  }

  // ---------- componenti ----------
  function rigaAttivita(g, conSpunta) {
    var l = luogo(g.luogo), t = tappaDi(g.data);
    var k = chiave(g), on = !!fatto[k];
    var lead = g.ora || g.momento;
    return '<li class="row top' + (on ? ' done' : '') + '">' +
      (conSpunta ? '<button class="check" type="button" data-k="' + esc(k) + '" aria-pressed="' + on + '" aria-label="Segna come fatto"></button>' : '') +
      '<span class="row-lead">' + esc(lead) + '</span>' +
      '<span class="row-main"><span class="body-text">' + esc(g.testo) + '</span>' +
      (g.ora && g.momento ? '<span class="row-sub">' + esc(g.momento) + '</span>' : '') +
      (l ? '<a class="row-sub inline-link" href="' + esc(mapsUrl(l, t && t.nome)) + '" target="_blank" rel="noopener">' + esc(l.nome) + ' · Mappa</a>' : '') +
      '</span></li>';
  }

  function cardVolo(v) {
    return '<div class="card">' +
      '<div class="card-title"><span class="subheadline secondary">Volo ' + esc(v.volo || '') + ' · ' + esc(v.compagnia) + '</span>' +
      '<span class="pill">' + esc(fmtBreve(v.data)) + '</span></div>' +
      '<div class="headline">' + esc(v.da) + ' → ' + esc(v.a) + '</div>' +
      '<div class="metric">' + esc(v.partenza) + ' → ' + esc(v.arrivo) + '</div>' +
      (v.note ? '<div class="footnote secondary">' + esc(v.note) + '</div>' : '') + '</div>';
  }

  function cardEventi(lista, titolo) {
    if (!lista.length) return '';
    return '<section class="section"><h2 class="section-header">' + esc(titolo) + '</h2><ul class="list">' +
      lista.map(function (e) {
        return '<li class="row top"><span class="row-main"><span class="headline">' + esc(e.titolo) + '</span> ' +
          (e.stato ? '<span class="pill warn">' + esc(e.stato) + '</span>' : '') +
          '<span class="row-sub">' + esc(e.testo) + '</span>' +
          (e.link ? '<a class="row-sub inline-link" href="' + esc(e.link) + '" target="_blank" rel="noopener">Fonte</a>' : '') +
          '</span></li>';
      }).join('') + '</ul></section>';
  }

  function cardMeteoOra(t) {
    var m = meteoTappa(t.id);
    if (!m || !m.current) {
      return '<div class="card"><div class="subheadline secondary">Meteo a ' + esc(t.nome) + '</div>' +
        '<div class="body">' + esc(t.clima || '') + '</div><div class="footnote secondary">Clima tipico del periodo. Le previsioni arrivano con la rete.</div></div>';
    }
    var c = m.current, w = wmo(c.weather_code);
    return '<div class="card"><div class="subheadline secondary">Adesso a ' + esc(t.nome) + '</div>' +
      '<div class="wx-now"><span class="wx-icon" aria-hidden="true">' + w[0] + '</span>' +
      '<div><div class="metric">' + Math.round(c.temperature_2m) + ' °C</div><div class="footnote secondary">' + esc(w[1]) +
      ' · percepita ' + Math.round(c.apparent_temperature) + ' °C · umidità ' + c.relative_humidity_2m + ' %</div></div></div>' +
      '<div class="footnote secondary">Aggiornato alle ' + ora(meteo.quando) + '</div></div>';
  }

  function giorniMeteo(t, evidenzia) {
    var m = meteoTappa(t.id); if (!m || !m.daily) return '';
    var html = '';
    m.daily.time.forEach(function (d, i) {
      var nel = d >= t.dal && d <= t.al;
      if (evidenzia && !nel) return;
      var w = wmo(m.daily.weather_code[i]);
      html += '<div class="wx-day' + (nel && !evidenzia ? ' trip' : '') + '"><div class="caption-1 secondary">' + esc(fmt(d, { weekday: 'short', day: 'numeric' })) + '</div>' +
        '<div class="wx-icon" aria-label="' + esc(w[1]) + '">' + w[0] + '</div>' +
        '<div class="footnote numeric"><b>' + Math.round(m.daily.temperature_2m_max[i]) + '°</b> ' + Math.round(m.daily.temperature_2m_min[i]) + '°</div>' +
        '<div class="caption-1 secondary numeric">💧' + (m.daily.precipitation_probability_max[i] == null ? '–' : m.daily.precipitation_probability_max[i]) + '%</div></div>';
    });
    return html ? '<div class="wx-days">' + html + '</div>' : '';
  }

  function righeFonte() {
    var s;
    if (fonte.tipo === 'foglio') s = 'Programma dal Google Sheet, aggiornato ' + new Date(fonte.quando).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    else s = 'Programma: copia integrata nel sito' + (fonte.quando ? ' (' + new Date(fonte.quando).toLocaleDateString('it-IT') + ')' : '');
    if (fonte.errore) s += '. Ultimo aggiornamento non riuscito: ' + fonte.errore + '.';
    if (!navigator.onLine) s += ' Sei offline.';
    return s;
  }

  // ---------- viste ----------
  function vistaOggi() {
    var oggi = oggiISO(), ini = inizio(), fin = fine(), h = '';
    if (oggi < ini) {
      var n = diffGiorni(oggi, ini), v0 = D.voli[0];
      setTitolo('Vietnam'); setTesta(null, 'Xin chào Việt Nam');
      h += '<div class="card"><div class="subheadline secondary">Alla partenza mancano</div>' +
        '<div class="countdown">' + n + ' ' + (n === 1 ? 'giorno' : 'giorni') + '</div>' +
        '<div class="footnote secondary">' + esc(fmtLungo(ini)) + (v0 ? ' · ' + esc(v0.da) + ' alle ' + esc(v0.partenza) : '') + '</div></div>';
      h += '<section class="section"><h2 class="section-header">Le tappe</h2><ul class="list">' + D.tappe.map(function (t) {
        return '<li><a class="row chevron" href="#programma/' + t.dal + '"><span class="row-main">' + esc(t.nome) +
          '<span class="row-sub">' + esc(t.hotel) + '</span></span><span class="row-value numeric">' + esc(fmt(t.dal, { day: 'numeric', month: 'short' })) + '</span></a></li>';
      }).join('') + '</ul><p class="section-footer">Durante il viaggio questa pagina mostra il programma del giorno.</p></section>';
      h += cardEventi(eventi(ini), 'Primo giorno');
    } else if (oggi > fin) {
      setTitolo('Bentornati'); setTesta(null, 'Hẹn gặp lại');
      h += '<div class="card"><div class="headline">Il viaggio è finito</div><div class="body muted">Il programma resta consultabile nella sezione Programma.</div></div>';
    } else {
      setTitolo(fmtLungo(oggi));
      var t = tappaDi(oggi);
      setTesta(t && t.id, saluto() + ' · ' + dataVi(oggi));
      if (t) {
        var nNotte = diffGiorni(t.dal, oggi) + 1, tot = diffGiorni(t.dal, t.al), lh = luogo(t.luogo_hotel);
        h += '<div class="card"><div class="card-title"><span class="subheadline secondary">Tappa</span>' +
          (oggi < t.al ? '<span class="pill">Notte ' + nNotte + ' di ' + tot + '</span>' : '<span class="pill">Partenza</span>') + '</div>' +
          '<div class="title-2">' + esc(t.nome) + '</div><div class="vi-name">' + esc(nomeVi(t)) + '</div><div class="body muted">' + esc(t.hotel) + '</div>' +
          '<div class="actions"><a class="btn btn-gray" href="' + esc(mapsUrl(lh, t.nome)) + '" target="_blank" rel="noopener">Indicazioni per l\'hotel</a></div></div>';
      } else {
        h += '<div class="card"><div class="headline">In viaggio</div></div>';
      }
      var prossimi = D.voli.filter(function (v) { return v.data >= oggi && v.data <= addGiorni(oggi, 1); });
      h += '<div class="stack" style="margin-top:12px">' + prossimi.map(cardVolo).join('') + (t ? cardMeteoOra(t) : '') + '</div>';
      var att = attivita(oggi);
      h += '<section class="section"><h2 class="section-header">Programma di oggi</h2>' +
        (att.length ? '<ul class="list">' + att.map(function (g) { return rigaAttivita(g, true); }).join('') + '</ul>' : '<div class="card muted">Nessuna attività in programma.</div>') +
        '</section>';
      h += cardEventi(eventi(oggi), 'Da sapere oggi');
      var dom = addGiorni(oggi, 1);
      if (dom <= fin) h += '<section class="section"><ul class="list"><li><a class="row chevron" href="#programma/' + dom + '"><span class="row-title">Domani</span><span class="row-value">' + esc(fmtBreve(dom)) + '</span></a></li></ul></section>';
    }
    h += '<p class="footnote secondary" style="padding:0 16px;margin-top:20px">' + esc(righeFonte()) + '</p>';
    return h;
  }

  function vistaProgramma() {
    setTitolo('Programma'); setTesta(idOggi(), 'Lịch trình');
    var oggi = oggiISO(), h = '', gruppi = [], corrente = null;
    giorniViaggio().forEach(function (d) {
      var t = tappaDi(d), id = t ? t.id : 'viaggio';
      if (!corrente || corrente.id !== id) { corrente = { id: id, nome: t ? t.nome : 'In viaggio', giorni: [] }; gruppi.push(corrente); }
      corrente.giorni.push(d);
    });
    gruppi.forEach(function (gr) {
      h += '<section class="section"><h2 class="section-header">' + esc(gr.nome) + '</h2><ul class="list">' + gr.giorni.map(function (d) {
        var a = attivita(d), v = voliDel(d);
        var sotto = a.length ? a.slice(0, 2).map(function (g) { return g.testo; }).join(' · ') : 'Programma libero';
        return '<li><a class="row chevron" href="#programma/' + d + '"><span class="row-main">' +
          (d === oggi ? '<b>Oggi · </b>' : '') + esc(fmtLungo(d)) +
          '<span class="row-sub" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(sotto) + '</span></span>' +
          (v.length ? '<span class="pill">✈︎ ' + esc(v[0].partenza) + '</span>' : '') + '</a></li>';
      }).join('') + '</ul></section>';
    });
    return h;
  }

  function vistaGiorno(d) {
    setTitolo(fmtLungo(d), true);
    var t = tappaDi(d), h = '';
    setTesta(t && t.id, dataVi(d) + (t ? ' · ' + nomeVi(t) : ''));
    if (t) {
      var w = meteoGiorno(t.id, d), lh = luogo(t.luogo_hotel);
      h += '<div class="card"><div class="subheadline secondary">Notte a ' + esc(t.nome) + '</div>' +
        '<div class="headline">' + esc(t.hotel) + '</div>' +
        (w ? '<div class="footnote secondary">' + wmo(w.code)[0] + ' ' + esc(wmo(w.code)[1]) + ' · ' + Math.round(w.max) + '° / ' + Math.round(w.min) + '° · pioggia ' + (w.pioggia == null ? '–' : w.pioggia) + ' %</div>'
          : '<div class="footnote secondary">' + esc(t.clima || '') + '</div>') +
        '<div class="actions"><a class="btn btn-gray" href="' + esc(mapsUrl(lh, t.nome)) + '" target="_blank" rel="noopener">Hotel su Maps</a></div></div>';
    }
    var v = voliDel(d);
    if (v.length) h += '<div class="stack" style="margin-top:12px">' + v.map(cardVolo).join('') + '</div>';
    var a = attivita(d);
    h += '<section class="section"><h2 class="section-header">Programma</h2>' +
      (a.length ? '<ul class="list">' + a.map(function (g) { return rigaAttivita(g, true); }).join('') + '</ul>' : '<div class="card muted">Programma libero.</div>') + '</section>';
    h += cardEventi(eventi(d), 'Da sapere');
    var prev = addGiorni(d, -1), next = addGiorni(d, 1), nav = '';
    if (prev >= inizio()) nav += '<li><a class="row chevron" href="#programma/' + prev + '"><span class="row-title">Giorno prima</span><span class="row-value">' + esc(fmtBreve(prev)) + '</span></a></li>';
    if (next <= fine()) nav += '<li><a class="row chevron" href="#programma/' + next + '"><span class="row-title">Giorno dopo</span><span class="row-value">' + esc(fmtBreve(next)) + '</span></a></li>';
    if (nav) h += '<section class="section"><ul class="list">' + nav + '</ul></section>';
    return h;
  }

  function vistaMeteo() {
    setTitolo('Meteo'); setTesta(idOggi(), 'Thời tiết');
    var h = '<p class="footnote secondary" style="padding:0 16px;margin:0 0 12px">' +
      (meteo && meteo.quando ? 'Previsioni Open-Meteo, aggiornate alle ' + ora(meteo.quando) + '. ' : 'Previsioni non ancora scaricate. ') +
      'Per ogni tappa sono mostrati solo i giorni di permanenza, quando rientrano nei 16 giorni di previsione.</p>';
    D.tappe.forEach(function (t) {
      var giorni = giorniMeteo(t, true), m = meteoTappa(t.id);
      if (!giorni) giorni = '<div class="footnote secondary" style="margin-top:8px">Previsioni per questa tappa disponibili dal ' +
        esc(fmt(addGiorni(t.dal, -15), { day: 'numeric', month: 'long' })) + '.</div>';
      h += '<div class="card" style="margin-top:12px"><div class="card-title"><span class="headline">' + esc(t.nome) + '</span>' +
        '<span class="pill">' + esc(fmt(t.dal, { day: 'numeric', month: 'short' })) + ' – ' + esc(fmt(t.al, { day: 'numeric', month: 'short' })) + '</span></div>' +
        (m && m.current ? '<div class="footnote secondary">Adesso ' + wmo(m.current.weather_code)[0] + ' ' + Math.round(m.current.temperature_2m) + ' °C, ' + esc(wmo(m.current.weather_code)[1]) + '</div>' : '') +
        '<div class="footnote secondary">Clima tipico: ' + esc(t.clima || '—') + '</div>' + giorni + '</div>';
    });
    h += '<section class="section"><button class="btn btn-gray btn-block" type="button" id="btnMeteo">Aggiorna previsioni</button></section>';
    return h;
  }

  function vistaMappa() {
    setTitolo('Mappa'); setTesta(idOggi(), 'Bản đồ');
    var oggi = oggiISO(), t = tappaDi(oggi), sel = (t && t.id) || 'tutte';
    return '<div class="map-tools"><label class="sr-only" for="selTappa">Tappa</label>' +
      '<select class="select" id="selTappa"><option value="tutte">Tutte le tappe</option>' +
      D.tappe.map(function (x) { return '<option value="' + x.id + '"' + (x.id === sel ? ' selected' : '') + '>' + esc(x.nome) + '</option>'; }).join('') +
      '</select></div><div class="map-wrap"><div id="map" role="region" aria-label="Mappa dei luoghi"></div></div>' +
      '<div class="legend">' + Object.keys(COLORI).map(function (k) { return '<span><i style="background:' + COLORI[k] + '"></i>' + k + '</span>'; }).join('') + '</div>' +
      '<div id="senzaPos"></div>';
  }
  var COLORI = { hotel: '#FF383C', visita: '#0088FF', ristorante: '#FF8D28', locale: '#CB30E0', 'caffè': '#AC7F5E', negozio: '#00C3D0', aeroporto: '#8E8E93' };

  function avviaMappa() {
    caricaLeaflet().then(function () {
      var el = $('#map'); if (!el) return;
      if (mappa) { mappa.remove(); mappa = null; }
      mappa = L.map(el, { zoomControl: true });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }).addTo(mappa);
      var strato = L.layerGroup().addTo(mappa);
      function disegna() {
        var id = $('#selTappa').value, pts = [], senza = [];
        strato.clearLayers();
        (D.luoghi || []).forEach(function (l) {
          if (id !== 'tutte' && l.tappa !== id) return;
          if (!l.lat || !l.lon) { senza.push(l); return; }
          var ll = [parseFloat(l.lat), parseFloat(l.lon)]; pts.push(ll);
          var col = COLORI[l.tipo] || '#8E8E93';
          L.circleMarker(ll, { radius: l.tipo === 'hotel' ? 10 : 8, color: '#FFFFFF', weight: 2, fillColor: col, fillOpacity: 1 })
            .bindPopup('<b>' + esc(l.nome) + '</b><br><span class="muted">' + esc(l.tipo) + ' · ' + esc(nomeTappa(l.tappa)) + '</span>' +
              '<div class="popup-links"><a href="' + esc(mapsUrl(l, nomeTappa(l.tappa))) + '" target="_blank" rel="noopener">Google Maps</a>' +
              '<a href="https://maps.apple.com/?q=' + encodeURIComponent(l.nome) + '&ll=' + l.lat + ',' + l.lon + '" target="_blank" rel="noopener">Mappe Apple</a></div>')
            .addTo(strato);
        });
        if (pts.length) mappa.fitBounds(pts, { padding: [30, 30], maxZoom: 15 });
        else mappa.setView([16, 106], 5);
        $('#senzaPos').innerHTML = senza.length ? '<section class="section"><h2 class="section-header">Senza posizione sulla mappa</h2><ul class="list">' +
          senza.map(function (l) { return '<li><a class="row chevron" href="' + esc(mapsUrl(l, nomeTappa(l.tappa))) + '" target="_blank" rel="noopener"><span class="row-main">' + esc(l.nome) + '<span class="row-sub">' + esc(l.tipo) + ' · ' + esc(nomeTappa(l.tappa)) + '</span></span></a></li>'; }).join('') +
          '</ul><p class="section-footer">Tocca per cercarli su Google Maps. Le posizioni senza link sono indicative.</p></section>' : '';
      }
      $('#selTappa').addEventListener('change', disegna);
      disegna();
    }).catch(function () {
      var el = $('#map'); if (el) el.innerHTML = '<div class="empty-state">La mappa non è disponibile offline la prima volta. Riprova con la rete.</div>';
    });
  }
  var leafletP = null;
  function caricaLeaflet() {
    if (window.L) return Promise.resolve();
    if (leafletP) return leafletP;
    leafletP = new Promise(function (ok, ko) {
      var css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; css.crossOrigin = '';
      css.integrity = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
      document.head.appendChild(css);
      var s = document.createElement('script');
      s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; s.crossOrigin = '';
      s.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
      s.onload = ok; s.onerror = function (e) { leafletP = null; ko(e); };
      document.head.appendChild(s);
    });
    return leafletP;
  }

  var GUIDA = [
    ['Semafori', 'Fermati col giallo e col rosso. Col rosso non si svolta a destra, salvo freccia verde. Multa fino a circa 1.000 USD.'],
    ['Velocità', 'In città 50 km/h, salvo cartelli diversi. In autostrada ci sono limiti minimi e massimi: usa il cruise control. Multe da 50 a 760 USD in base all’eccesso.'],
    ['Caselli', 'Rallenta: il limite è sul cartello a destra. La polizia ferma spesso gli stranieri in questi punti.'],
    ['Alcol', 'Tolleranza zero: niente alcol se guidi. Multa fino a circa 2.000 USD.'],
    ['Frecce', 'Usale sempre quando entri o esci da autostrade e statali, quando sorpassi e quando cambi corsia (multa circa 200 USD).'],
    ['Corsie', 'Non attraversare le linee continue. Sulle tratteggiate puoi sorpassare se è sicuro, poi rientra nella tua corsia. Rispetta i cartelli delle corsie per auto e di quelle riservate ai bus.'],
    ['Incroci e strisce', 'Ai cartelli di incrocio o passaggio pedonale rallenta: moto e pedoni arrivano da ogni lato. Negli incroci a griglia (Hanoi) svolta a destra solo con la freccia verde.'],
    ['Orari', 'Il noleggiatore consiglia di guidare solo tra le 6 e le 18, anche per poter ricevere assistenza.']
  ];
  function vistaInfo() {
    setTitolo('Info'); setTesta(idOggi(), 'Thông tin');
    var h = '<section class="section" style="margin-top:0"><h2 class="section-header">Cambio euro – dong</h2><div class="card">' +
      '<div class="conv"><label class="field"><span class="field-label" style="padding:0">Euro</span><input class="text-field" id="eur" inputmode="decimal" value="10" style="background:var(--surface-2)"></label>' +
      '<label class="field"><span class="field-label" style="padding:0">Dong</span><input class="text-field" id="vnd" inputmode="numeric" style="background:var(--surface-2)"></label></div>' +
      '<div class="footnote secondary" id="cambioNota" style="margin-top:8px"></div></div></section>';
    var sezioni = {};
    (D.info || []).forEach(function (r) { (sezioni[r.sezione] = sezioni[r.sezione] || []).push(r); });
    Object.keys(sezioni).forEach(function (s) {
      h += '<section class="section"><h2 class="section-header">' + esc(s) + '</h2><ul class="list">' + sezioni[s].map(function (r) {
        var inner = '<span class="row-main">' + esc(r.titolo) + '<span class="row-sub">' + esc(r.testo) + '</span></span>';
        return r.link ? '<li><a class="row chevron" href="' + esc(r.link) + '"' + (/^https?:/.test(r.link) ? ' target="_blank" rel="noopener"' : '') + '>' + inner + '</a></li>'
          : '<li class="row top">' + inner + '</li>';
      }).join('') + '</ul></section>';
    });
    h += '<section class="section"><h2 class="section-header">Guidare in Vietnam</h2><ul class="list">' + GUIDA.map(function (r) {
      return '<li class="row top"><span class="row-main">' + esc(r[0]) + '<span class="row-sub">' + esc(r[1]) + '</span></span></li>';
    }).join('') +
      '<li><a class="row chevron" href="https://carforrenthanoi.jimdofree.com/self-drive-service/vietnam-traffic-signs/" target="_blank" rel="noopener"><span class="row-main">Guida completa con le foto dei cartelli<span class="row-sub">Car For Rent Hanoi · in inglese · serve la rete</span></span></a></li>' +
      '</ul><p class="section-footer">Riassunto della guida del noleggiatore. Le multe sono sue stime in dollari, non verificate sulle norme ufficiali.</p></section>';
    h += '<section class="section"><h2 class="section-header">Voli</h2><div class="stack">' + D.voli.map(cardVolo).join('') + '</div></section>';
    var perTappa = {};
    (D.eventi || []).forEach(function (e) { var k = e.tappa ? nomeTappa(e.tappa) : 'Tutto il Vietnam'; (perTappa[k] = perTappa[k] || []).push(e); });
    Object.keys(perTappa).forEach(function (k) { h += cardEventi(perTappa[k], 'Eventi · ' + k); });
    h += '<p class="section-footer">Non esiste un servizio di eventi affidabile per il Vietnam: gli eventi sono raccolti a mano nel foglio, con lo stato della verifica.</p>';
    h += '<section class="section"><h2 class="section-header">Dati</h2><ul class="list">' +
      '<li class="row top"><span class="row-main">' + esc(righeFonte()) + '</span></li>' +
      '<li><button class="row tinted" type="button" id="btnAggiorna">Aggiorna dal foglio</button></li>' +
      (CFG.sheetId ? '<li><a class="row chevron" href="https://docs.google.com/spreadsheets/d/' + esc(CFG.sheetId) + '/edit" target="_blank" rel="noopener"><span class="row-title">Modifica il programma</span></a></li>' : '') +
      '<li><button class="row" type="button" id="btnReset">Azzera le spunte "fatto"</button></li>' +
      '</ul><p class="section-footer">Le spunte restano solo su questo telefono.</p></section>';
    return h;
  }

  function aggiornaCambio(daEur) {
    var e = $('#eur'), v = $('#vnd'), n = $('#cambioNota'); if (!e) return;
    if (!cambio) { n.textContent = 'Cambio non ancora disponibile: serve la rete la prima volta.'; return; }
    var r = cambio.vnd;
    if (daEur) { var x = parseFloat(e.value.replace(',', '.')); v.value = isNaN(x) ? '' : numIt(x * r); }
    else { var y = parseFloat(v.value.replace(/\./g, '').replace(',', '.')); e.value = isNaN(y) ? '' : numIt(y / r, 2); }
    n.textContent = '1 € = ' + numIt(r) + ' ₫ · 100.000 ₫ = ' + numIt(100000 / r, 2) + ' € · aggiornato il ' +
      new Date(cambio.quando).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  // ---------- titolo e router ----------
  // ---------- carattere vietnamita: testata illustrata e sottotitoli ----------
  var NOMI_VI = { hanoi: 'Hà Nội', ninhbinh: 'Ninh Bình', puluong: 'Pù Luông', hoian: 'Hội An', phuquoc: 'Phú Quốc', hcmc: 'TP. Hồ Chí Minh' };
  var SCENA_DI = { hanoi: 'hanoi', ninhbinh: 'carsi', puluong: 'risaie', hoian: 'lanterne', phuquoc: 'mare', hcmc: 'saigon' };
  function nomeVi(t) { return t.nome_vi || NOMI_VI[t.id] || t.nome; }
  function idOggi() { var t = tappaDi(oggiISO()); return t && t.id; }
  function dataVi(iso) { return new Intl.DateTimeFormat('vi-VN', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(dataObj(iso)); }
  function saluto() {
    var h = +new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(new Date());
    return h < 11 ? 'Chào buổi sáng' : h < 13 ? 'Chào buổi trưa' : h < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
  }
  function setTesta(tappaId, vi) {
    $('#viSub').textContent = vi || '';
    var nome = SCENA_DI[tappaId] || 'carsi';
    var hero = $('#hero');
    if (hero.dataset.scena !== nome) { hero.innerHTML = SCENE[nome]; hero.dataset.scena = nome; }
  }
  var SV = '<svg viewBox="0 0 400 130" preserveAspectRatio="xMidYMax slice" xmlns="http://www.w3.org/2000/svg">';
  var SCENE = {
    carsi: SV +
      '<path fill="var(--sc1)" d="M0 130V88c14-2 18-40 32-42s16 30 26 28 14-52 30-54 18 50 30 52 12-26 24-26 14 30 26 28 16-60 34-62 18 56 32 58 14-20 26-20 14 26 28 24 16-44 32-46 18 40 30 42 16-12 30-14V130z"/>' +
      '<path fill="var(--sc2)" d="M0 130V100c20 0 22-34 40-36s20 34 36 34 18-48 38-50 20 46 36 48 20-22 36-22 18 26 34 26 20-40 38-42 20 38 36 40 18-16 34-16 20 18 52 18V130z"/>' +
      '<path fill="var(--water)" d="M0 112c60-6 120 4 200-2s140 6 200 0v20H0z"/>' +
      '<path fill="var(--sc3)" d="M0 130v-10c40-6 60 4 90 2s50-8 80-4 60 6 100 2 90-6 130 0v10z"/>' +
      '<path fill="var(--ink)" d="M232 111h26l-4 4h-18zM244 111l2-9 2 9z"/></svg>',
    risaie: SV +
      '<path fill="var(--sc1)" d="M0 130V70c50-20 110-36 180-30s130 26 220 10V130z"/>' +
      '<path fill="var(--sc2)" d="M0 130V82c60-14 120-16 190-10s140 18 210 6V130z"/>' +
      '<path fill="var(--sc3)" d="M0 130V94c70-10 130-10 200-4s130 12 200 2V130z"/>' +
      '<path fill="var(--sc2)" d="M0 130v-24c70-8 140-6 210-2s130 8 190 0v26z"/>' +
      '<path fill="var(--sc3)" d="M0 130v-12c80-6 150-4 220 0s120 4 180-2v14z"/>' +
      '<path fill="none" stroke="var(--water)" stroke-width="1.5" d="M0 94c70-10 130-10 200-4s130 12 200 2M0 106c70-8 140-6 210-2s130 8 190 0"/>' +
      '<path fill="var(--ink)" d="M292 90l17-9 17 9zM296 90h26v6h-26zM298 96h2v7h-2zM318 96h2v7h-2zM308 96h2v7h-2z"/></svg>',
    lanterne: SV +
      '<path fill="var(--sc1)" d="M0 130V84h22l18-12 18 12h30V76l20-12 20 12v8h40l16-10 16 10h40V78l20-12 20 12v6h36l16-11 16 11h32V130z"/>' +
      '<path fill="var(--sc2)" d="M0 130V96h40l14-9 14 9h50V90l14-9 14 9v6h60l12-8 12 8h56V92l14-9 14 9v4h34l12-8 12 8h26V130z"/>' +
      '<path fill="var(--water)" d="M0 108h400v22H0z"/>' +
      '<path fill="none" stroke="var(--ink)" stroke-width="1" d="M0 34q100 26 200 6t200 8"/>' +
      [[40, 45, 'var(--lan1)'], [95, 53, 'var(--lan2)'], [150, 49, 'var(--lan1)'], [205, 40, 'var(--lan3)'], [260, 40, 'var(--lan2)'], [315, 43, 'var(--lan1)'], [365, 46, 'var(--lan3)']].map(function (l) {
        return '<line x1="' + l[0] + '" y1="' + (l[1] - 6) + '" x2="' + l[0] + '" y2="' + l[1] + '" stroke="var(--ink)"/>' +
          '<ellipse cx="' + l[0] + '" cy="' + (l[1] + 9) + '" rx="8" ry="10" fill="' + l[2] + '"/>' +
          '<ellipse cx="' + l[0] + '" cy="' + (l[1] + 9) + '" rx="3" ry="10" fill="none" stroke="rgba(0,0,0,.18)"/>';
      }).join('') +
      '<circle cx="120" cy="118" r="3" fill="var(--lan2)" opacity=".8"/><circle cx="250" cy="121" r="3" fill="var(--lan1)" opacity=".8"/></svg>',
    mare: SV +
      '<circle cx="300" cy="70" r="22" fill="var(--sun)" opacity=".55"/>' +
      '<path fill="var(--sc1)" d="M0 130V96c40-10 80-14 120-8s40 10 60 10V130z"/>' +
      '<path fill="var(--water)" d="M0 104c50-4 100 4 150 0s100-6 150-2 70 4 100 2v26H0z"/>' +
      '<path fill="none" stroke="var(--sc2)" stroke-width="2" d="M180 112q20-4 40 0t40 0M260 120q20-4 40 0t40 0"/>' +
      '<path fill="var(--sc3)" d="M0 130v-10c50-4 100 2 160 0s140-4 240 2v8z"/>' +
      '<path fill="none" stroke="var(--ink)" stroke-width="3" d="M70 122q4-30 14-48"/>' +
      '<path fill="var(--sc3)" d="M84 74q-22-6-34 6 18-4 34-6zm0 0q20-10 34 0-18-2-34 0zm0 0q-14 10-18 26 8-16 18-26zm0 0q12 8 16 24-6-16-16-24z"/></svg>',
    hanoi: SV +
      '<path fill="var(--sc1)" d="M0 130V84h20v-8h14v8h30V70h12v14h40v-6h18v6h36V64h10v20h44v-10h16v10h60v-6h14v6h66V130z"/>' +
      '<path fill="var(--water)" d="M0 100c80-4 160 4 240 0s120 2 160 0v30H0z"/>' +
      '<path fill="none" stroke="var(--lan1)" stroke-width="3" stroke-linecap="round" d="M96 104q26-16 56-2"/>' +
      '<path stroke="var(--lan1)" stroke-width="1.5" d="M106 99v6M118 95v9M130 95v9M142 99v5"/>' +
      '<path fill="var(--sc3)" d="M178 100h44v-6h-44zM184 94v-10h32v10M188 84v-8h24v8M194 76l6-6 6 6z"/>' +
      '<path fill="var(--sc2)" d="M0 130v-14c30-12 50-10 70-6s30 10 50 8 40-6 60 0 60 8 100 2 80-6 120 2v8z"/>' +
      '<circle cx="40" cy="104" r="14" fill="var(--sc3)"/><circle cx="350" cy="106" r="16" fill="var(--sc3)"/></svg>',
    saigon: SV +
      '<path fill="var(--sc1)" d="M0 130V96h24V78h16v18h20V70h18v26h14V60h20v36h18V82h14v14h40V48l8-10 8 10v48h20V66h22v30h16V74h18v22h30V84h14v12h22V130z"/>' +
      '<path fill="var(--sc2)" d="M206 96V34l8-14 8 14v62z"/><path fill="var(--sc1)" d="M210 52h12v-4h-14z"/>' +
      '<path fill="var(--water)" d="M0 106c90-6 180 4 270-2s100 2 130 0v26H0z"/>' +
      '<path fill="var(--sc3)" d="M0 130v-10c60-6 120 0 200-2s140-4 200 2v10z"/></svg>'
  };

  function setTitolo(t, indietro) {
    $('#largeTitle').textContent = t;
    $('#navTitle').textContent = t;
    $('#btnBack').hidden = !indietro;
    document.title = t + ' · Vietnam';
  }

  function render() {
    var hash = location.hash.replace(/^#/, '') || load(LS.tab) || 'oggi';
    var parti = hash.split('/'), tab = parti[0];
    if (['oggi', 'programma', 'meteo', 'mappa', 'info'].indexOf(tab) < 0) tab = 'oggi';
    var html;
    if (tab === 'programma' && parti[1]) html = vistaGiorno(parti[1]);
    else html = ({ oggi: vistaOggi, programma: vistaProgramma, meteo: vistaMeteo, mappa: vistaMappa, info: vistaInfo })[tab]();
    $('#view').innerHTML = html;
    document.querySelectorAll('.tab-bar a').forEach(function (a) {
      if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    save(LS.tab, hash);
    if (tab === 'mappa') avviaMappa();
    else if (mappa) { mappa.remove(); mappa = null; }
    if (tab === 'info') aggiornaCambio(true);
    aggiornaBarra();
  }

  function aggiornaBarra() {
    var bar = $('#navBar'), title = $('#largeTitle');
    bar.classList.toggle('scrolled', title.getBoundingClientRect().bottom < bar.getBoundingClientRect().bottom);
  }

  // ---------- eventi ----------
  document.addEventListener('click', function (e) {
    var c = e.target.closest('.check');
    if (c) {
      var k = c.dataset.k, on = !fatto[k];
      if (on) fatto[k] = 1; else delete fatto[k];
      save(LS.fatto, fatto);
      c.setAttribute('aria-pressed', String(on));
      c.closest('.row').classList.toggle('done', on);
      return;
    }
    if (e.target.closest('#btnBack')) { history.length > 1 ? history.back() : (location.hash = '#programma'); return; }
    if (e.target.closest('#btnMeteo')) { e.target.textContent = 'Aggiornamento…'; caricaMeteo(true).then(render); return; }
    if (e.target.closest('#btnAggiorna')) { e.target.textContent = 'Aggiornamento…'; scaricaFoglio().then(render); return; }
    if (e.target.closest('#btnReset')) { if (confirm('Azzerare tutte le spunte su questo telefono?')) { fatto = {}; save(LS.fatto, fatto); render(); } }
  });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'eur') aggiornaCambio(true);
    if (e.target.id === 'vnd') aggiornaCambio(false);
  });
  window.addEventListener('hashchange', function () { render(); window.scrollTo(0, 0); });
  window.addEventListener('scroll', aggiornaBarra, { passive: true });
  window.addEventListener('online', function () { scaricaFoglio().then(render); });
  window.addEventListener('offline', render);

  // ---------- avvio ----------
  inizializzaDati();
  meteo = load(LS.meteo); cambio = load(LS.cambio);
  render();
  Promise.all([scaricaFoglio(), caricaMeteo(false), caricaCambio()]).then(function () {
    if (!$('#map')) render();   // non ridisegnare la mappa mentre la si usa
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
