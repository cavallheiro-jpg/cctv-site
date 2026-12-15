// Gera a vitrine da página de vendas (roda no GitHub Actions, agendado).
// Lê o servidor IPTV com a conta dos segredos IPTV_USUARIO / IPTV_SENHA e o TMDB,
// e grava só arquivos estáticos em <saída>/dados: canais.json, vitrine.json e imagens .webp otimizadas.
// Nada de senha, endereço do servidor ou chave do TMDB vai para a saída nem para o log.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';

const SAIDA = path.resolve(process.argv[2] || '_site');
const DADOS = path.join(SAIDA, 'dados');
const CACHE = path.resolve(process.env.CACHE_DIR || '.cache-img'); // imagens já otimizadas (cache do Actions)
const CONFIG_URL = process.env.CCTV_CONFIG_URL || 'https://raw.githubusercontent.com/cavallheiro-jpg/cctv-config/main/config.json';
const UA = 'Mozilla/5.0 (Linux; Android 12; TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const NO_ACTIONS = !process.env.GITHUB_ACTIONS;
const mask = s => { if (s && !NO_ACTIONS) console.log('::add-mask::' + s); };
const semUrl = s => String(s).replace(/https?:\/\/\S+/g, '[endereço]');
const log = (...a) => console.log(...a.map(semUrl));

async function get(url, { ms = 20000, bin = false, tent = 2 } = {}) {
  let erro;
  for (let i = 0; i < tent; i++) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
    try {
      const r = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': UA, Accept: bin ? 'image/*,*/*' : 'application/json,*/*' }, redirect: 'follow' });
      if (!r.ok) throw new Error('http ' + r.status);
      const v = bin ? Buffer.from(await r.arrayBuffer()) : JSON.parse(await r.text());
      clearTimeout(t); return v;
    } catch (e) { clearTimeout(t); erro = e.name == 'AbortError' ? 'tempo esgotado' : semUrl(e.message || e); }
  }
  throw new Error(erro);
}
// roda tarefas com limite de simultâneas
async function pool(itens, n, fn) {
  const out = new Array(itens.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, itens.length) }, async () => { while (i < itens.length) { const k = i++; out[k] = await fn(itens[k], k); } }));
  return out;
}

/* ---------- mesmas regras do app (index.html do cctv-android) ---------- */
const nz = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const clean = n => { let t = n.replace(/[\[(].*?[\])]/g, ' ').replace(/\b(\d{3,4}p|S\d+\s*E\d+|4K|UHD|FHD|HD|SD|HDR10|HDR|DV|dublado|legendado|dual|nacional|bluray|web-?dl|hdcam|cam|webrip|dvdrip|remux|imax|atmos|dts|hevc|x26[45]|h\.?26[45]|10bit)\b\+?/gi, ' ').replace(/\b[257][._][01]\b/g, ' ').replace(/[._]/g, ' ').replace(/\s[+]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim(); for (let i = 0; i < 3; i++) t = t.replace(/\s[257]\s[01]\s*$/, ' ').replace(/(?:^|\s)(?:[-–|:]\s*)?(?:leg|dub|nac|dual|l)\s*$/i, ' ').replace(/^\s*(?:\|?\s*(?:leg|dub|nac)\s*\|?\s*[-–:]\s+)/i, ' ').trim(); return t.replace(/[-–|:+\s]+$/, '').trim(); };
const ADULT = /\b(adult\w*|xxx|porn\w*|sex(y|o|ual)?|er[oó]tic\w*|hentai|playboy)\b|\+\s?18|18\s?\+/i;
const CAMG = /baixa\s*qualidade|hd[\s.\-]?cam/i, camX = c => /\bHD[\s.\-]?CAM\b/i.test(c.name) || CAMG.test(c.group || '');
const QTOK = /(?:^|[\s\-_|:\/\[\(])(8K|4K|UHD|FHD|FULL\s?HD|HD\+|HD|SD|H\.?265|HEVC|1080[pi]?|720p?|576p?|480p?)[\s\]\)]*$/i;
const LEGR = /(?:^|[\s\-–_|:.\[(])leg(?:endado)?[\s\])]*$/i;
const no24 = s => s.replace(/[\[(]\s*24\s*h(rs?)?\s*[\])]/gi, ' ').replace(/\b24\s*h(rs?)?\b/gi, ' ').replace(/\s{2,}/g, ' ').replace(/^[\s|:\-–_.]+|[\s|:\-–_.]+$/g, '').trim();
const QRK = { '8K': 5, '4K': 4.1, UHD: 4, FHD: 3, 'HD+': 2.5, HD: 2, SD: 1 };
function splitName(raw) {
  let n = raw.trim(), q = '', srv = false, m;
  for (let i = 0; i < 4 && (m = QTOK.exec(n)); i++) {
    if (m[0].trim().length == n.length) break;
    const t = m[1].toUpperCase().replace(/\s/g, '').replace('.', '');
    if (t == 'H265' || t == 'HEVC') srv = true;
    else if (!q) q = (t == 'FULLHD' || t == '1080P' || t == '1080I' || t == '1080') ? 'FHD' : (t == '720P' || t == '720') ? 'HD' : (t == '480P' || t == '576P') ? 'SD' : t;
    n = n.slice(0, m.index).trim();
  }
  return { base: n || raw.trim(), q, srv };
}
const EUA = 'EUA ESPORTES';
const SPG = [[/^combate/, 'COMBATE | + FIGHT', 0], [/^espn$/, 'ESPN', 2], [/^premiere$/, 'PREMIERE', 3], [/^hbomax$/, 'HBO MAX', 5], [/^primevideo$/, 'PRIME VÍDEO', 6], [/^paramount(plus)?$/, 'PARAMOUNT+', 7], [/^disney(plus)?$/, 'DISNEY+', 8], [/^streaming$/, '+STREAMING', 9]];
const SPL = [[/cazetv/, 'CAZE TV', 1], [/dazn/, 'DAZN', 10], [/sportynet/, 'SPORTYNET', 11]];
const EUR = [/mlbextra/, /mlsseason/, /nbaleague/, /nflgame/, /nhlcenter/];
function segOf(c) {
  const n = nz(c.group);
  if (n == 'infantis' || n == 'infantil') return { seg: 'infantil', group: 'Canais Kids', ord: 0 };
  if (/^animes24h?$/.test(n)) return { seg: 'infantil', group: 'ANIMES', ord: 2 };
  if (/^animes24h?portemp/.test(n)) return { seg: 'infantil', group: 'ANIMES (POR TEMPORADA)', ord: 3 };
  if (n.slice(0, 5) == 'desen' && /24h?$/.test(n) && n.length < 15) return { seg: 'infantil', group: 'DESENHO 24h', ord: 1 };
  if (n == 'esportes') return /sportt?v|^getv|^ge(tv)?$/.test(nz(c.name)) ? { seg: 'esportes', group: 'SPORT TV', ord: 4 } : { seg: 'esportes', group: 'OUTROS', ord: 12 };
  let i = SPG.find(r => r[0].test(n)); if (i) return { seg: 'esportes', group: i[1], ord: i[2] };
  if (n == 'topstreaming') { const m = nz(c.name), s = SPL.find(x => x[0].test(m)); return s ? { seg: 'esportes', group: s[1], ord: s[2] } : null; }
  i = EUR.findIndex(r => r.test(n)); if (i >= 0) return { seg: 'esportes', group: 'EUA: ' + c.group.replace(/^\s*EUA\s*[:\-|]?\s*/i, '').trim(), ord: 101 + i, parent: EUA };
  return null;
}
// plataformas, na ordem e com as mesmas fontes de ícone do app
const PLAT = [
  { n: 'AMAZON PRIME', re: /amazon|prime/i, ids: [119], dom: 'primevideo.com', sh: 'amazon-prime-video', pr: /prime video/i, col: '#00A8E1', ab: 'P' },
  { n: 'APPLE TV', re: /apple/i, ids: [350], dom: 'tv.apple.com', si: 'appletv', pr: /apple tv/i, col: '#1d1d1f', ab: 'tv' },
  { n: 'BBC ONE', re: /bbc/i, dom: 'bbc.co.uk', sh: 'bbc-iplayer', pr: /bbc/i, col: '#BB1919', ab: 'BBC' },
  { n: 'BRASIL PARALELO', re: /brasil\s*paralelo/i, dom: 'brasilparalelo.com.br', pr: /brasil\s*paralelo/i, col: '#2e7d32', ab: 'BP' },
  { n: 'DISCOVERY PLUS', re: /discovery/i, ids: [510], dom: 'discoveryplus.com', sh: 'discovery-plus', pr: /discovery/i, col: '#1b6bff', ab: 'D+' },
  { n: 'DISNEY + STAR', re: /disney|star\s*(\+|plus)/i, ids: [337], dom: 'disneyplus.com', sh: 'disney-plus', pr: /disney/i, col: '#113CCF', ab: 'D+' },
  { n: 'GLOBOPLAY', re: /globo\s*play/i, ids: [307], dom: 'globoplay.globo.com', sh: 'globoplay', pr: /globoplay/i, col: '#e8502a', ab: 'G' },
  { n: 'HBO MAX', re: /hbo|\bmax\b/i, ids: [1899, 384], dom: 'hbomax.com', si: 'hbomax', pr: /hbo|\bmax\b/i, col: '#5822b4', ab: 'HBO' },
  { n: 'NETFLIX', re: /netflix/i, ids: [8], dom: 'netflix.com', si: 'netflix', pr: /netflix/i, col: '#E50914', ab: 'N' },
  { n: 'PARAMOUNT', re: /paramount/i, ids: [531], dom: 'paramountplus.com', si: 'paramountplus', pr: /paramount/i, col: '#0064FF', ab: 'P+' }
];

/* ---------- imagens: baixa uma vez, guarda otimizada no cache e copia para a saída ---------- */
const USADOS = new Set(); // arquivos do cache usados nesta execução (o resto é apagado no fim)
const hash = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
async function imagem(url, pasta, { w, h, fit = 'cover', q = 72, bg } = {}) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const nome = hash(url + '|' + w + 'x' + h + fit) + '.webp', dest = path.join(DADOS, pasta, nome), cache = path.join(CACHE, pasta, nome);
  try { await fs.copyFile(cache, dest); USADOS.add(pasta + '/' + nome); return pasta + '/' + nome; } catch (e) {}
  try {
    const buf = await get(url, { bin: true, ms: 15000, tent: 2 });
    let img = sharp(buf, { failOn: 'none', animated: false }).rotate();
    const meta = await img.metadata(); if (!meta.width || meta.width < 16) return null;
    img = img.resize({ width: w, height: h, fit, withoutEnlargement: fit != 'cover', background: bg || { r: 0, g: 0, b: 0, alpha: 0 } });
    const out = await img.webp({ quality: q, effort: 5 }).toBuffer();
    await fs.mkdir(path.dirname(cache), { recursive: true }); await fs.writeFile(cache, out); await fs.copyFile(cache, dest); USADOS.add(pasta + '/' + nome);
    return pasta + '/' + nome;
  } catch (e) { return null; }
}

/* ---------- servidor IPTV ---------- */
async function servidor(cfg) {
  const user = process.env.IPTV_USUARIO, pass = process.env.IPTV_SENHA;
  if (!user || !pass) { log('Sem IPTV_USUARIO/IPTV_SENHA nos segredos: canais e cruzamento do catálogo ficam de fora.'); return null; }
  mask(user); mask(pass);
  const lista = (process.env.IPTV_SERVIDOR ? [process.env.IPTV_SERVIDOR] : cfg.dns || []).map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
  lista.forEach(mask);
  const U = encodeURIComponent(user), P = encodeURIComponent(pass);
  for (const [i, sv] of lista.entries()) {
    const api = (a, ms = 30000) => get(`${sv}/player_api.php?username=${U}&password=${P}${a ? '&action=' + a : ''}`, { ms });
    try {
      const info = await api('', 20000);
      if (!info || !info.user_info || info.user_info.auth == 0) { log(`Servidor ${i + 1}: login recusado (${info && info.user_info ? info.user_info.status || 'auth=0' : 'sem user_info'}).`); continue; }
      const arr = a => Array.isArray(a) ? a : [];
      const [lc, ls, vc, vs, sc, ss] = await Promise.all([
        api('get_live_categories'), api('get_live_streams', 120000), api('get_vod_categories'), api('get_vod_streams', 180000), api('get_series_categories'), api('get_series', 180000)
      ]);
      log(`Servidor ${i + 1}: ${arr(ls).length} canais, ${arr(vs).length} filmes, ${arr(ss).length} séries.`);
      return { lc: arr(lc), ls: arr(ls), vc: arr(vc), vs: arr(vs), sc: arr(sc), ss: arr(ss) };
    } catch (e) { log(`Servidor ${i + 1}: falhou (${e.message}).`); }
  }
  return null;
}

async function canais(sv, cfg) {
  const hide = (cfg.hide || []).map(nz).filter(Boolean), hidden = g => { const n = nz(g); return hide.some(m => n.includes(m)); };
  const catNome = Object.fromEntries(sv.lc.map(c => [String(c.category_id), c.category_name])), catOrd = Object.fromEntries(sv.lc.map((c, i) => [String(c.category_id), i]));
  const map = new Map();
  for (const x of sv.ls) {
    const c = { name: String(x.name || '').trim(), logo: String(x.stream_icon || '').trim(), group: catNome[String(x.category_id)] || 'Outros', co: catOrd[String(x.category_id)] ?? 9999 };
    if (!c.name || hidden(c.group) || ADULT.test(c.group + ' ' + c.name)) continue;
    const sp = splitName(c.name); if (sp.q == 'SD') continue; // nunca abaixo de HD
    const sg = segOf(c), grp = sg ? sg.group : c.group, key = grp + '|' + sp.base.toLowerCase().replace(/\s+/g, ' ');
    let g = map.get(key); if (!g) map.set(key, g = { n: sp.base, logos: [], grp, seg: sg ? sg.seg : 'live', ord: sg ? sg.ord : c.co, q: 0 });
    if (c.logo && !g.logos.includes(c.logo)) g.logos.push(c.logo);
    const r = sp.srv && !sp.q ? 2 : (QRK[sp.q] || 2); if (r > g.q) g.q = r;
  }
  const todos = [...map.values()].filter(g => g.logos.length);
  log(`Canais com logo (sem SD, sem grupos ocultos/adultos): ${todos.length}. Baixando logos…`);
  let ok = 0;
  await pool(todos, 16, async g => { for (const u of g.logos) { const f = await imagem(u, 'logos', { w: 96, h: 64, fit: 'contain', q: 80 }); if (f) { g.f = f; ok++; return; } } });
  log(`Logos prontas: ${ok} de ${todos.length}.`);
  const ql = r => r >= 4.1 ? '4K' : r >= 4 ? 'UHD' : r >= 3 ? 'FHD' : 'HD';
  const areas = [['live', 'Canais ao vivo'], ['esportes', 'Esportes'], ['infantil', 'Kids']].map(([seg, nome]) => {
    const gs = new Map();
    for (const g of todos) { if (g.seg != seg || !g.f) continue; let G = gs.get(g.grp); if (!G) gs.set(g.grp, G = { n: g.grp, o: g.ord, c: [] }); G.o = Math.min(G.o, g.ord); G.c.push([g.seg == 'infantil' && g.ord >= 1 && g.ord <= 3 ? no24(g.n) || g.n : g.n, g.f, ql(g.q)]); }
    const grupos = [...gs.values()].sort((a, b) => a.o - b.o).map(G => ({ n: G.n, c: G.c }));
    return { n: nome, g: grupos };
  }).filter(a => a.g.length);
  return areas;
}

/* ---------- TMDB: capas atuais, de preferência só o que existe no servidor ---------- */
async function vitrine(sv, key) {
  if (!key) { log('Sem chave do TMDB: vitrine fica de fora.'); return null; }
  mask(key);
  const tm = (p, ms = 20000) => get(`https://api.themoviedb.org/3/${p}${p.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(key)}&language=pt-BR`, { ms });
  const pags = async (p, n) => (await Promise.all(Array.from({ length: n }, (_, i) => tm(`${p}${p.includes('?') ? '&' : '?'}page=${i + 1}`).catch(() => ({}))))).flatMap(r => r.results || []);
  const [gm, gt] = await Promise.all([tm('genre/movie/list').catch(() => ({})), tm('genre/tv/list').catch(() => ({}))]);
  const gen = Object.fromEntries([...(gm.genres || []), ...(gt.genres || [])].map(g => [g.id, g.name]));
  // índice do catálogo do servidor (nome limpo, sem ano), filmes HDCAM e adultos fora
  const idx = lista => { const m = new Map(); for (const c of lista) { const k = nz(clean(c.name).replace(/\b(19|20)\d{2}\b/g, ' ')); if (!k) continue; const e = m.get(k) || { q: 0 }; const q = QRK[splitName(c.name.replace(LEGR, ' ')).q] || 0; if (q > e.q) e.q = q; m.set(k, e); } return m; };
  let im = null, is = null;
  if (sv) {
    const cm = Object.fromEntries(sv.vc.map(c => [String(c.category_id), c.category_name])), cs = Object.fromEntries(sv.sc.map(c => [String(c.category_id), c.category_name]));
    im = idx(sv.vs.map(x => ({ name: String(x.name || ''), group: cm[String(x.category_id)] || '' })).filter(c => !camX(c) && !ADULT.test(c.group + ' ' + c.name)));
    is = idx(sv.ss.map(x => ({ name: String(x.name || ''), group: cs[String(x.category_id)] || '' })).filter(c => !ADULT.test(c.group + ' ' + c.name)));
  }
  const acha = (m, ...ts) => { if (!m) return true; for (const t of ts) { const e = m.get(nz(String(t || '').replace(/\b(19|20)\d{2}\b/g, ' '))); if (e) return e; } return null; };
  const escolhe = (lista, m, max) => {
    const vistos = new Set(), out = [];
    for (const r of lista) {
      if (!r || !r.poster_path || vistos.has(r.id) || r.adult) continue; vistos.add(r.id);
      const e = acha(m, r.title || r.name, r.original_title || r.original_name); if (!e) continue;
      out.push({ r, q: e === true ? 0 : e.q }); if (out.length >= max) break;
    }
    return out;
  };
  const ql = r => r >= 4.1 ? '4K' : r >= 4 ? 'UHD' : r >= 3 ? 'FHD' : r >= 2 ? 'HD' : '';
  const itens = async l => (await pool(l, 8, async ({ r, q }) => {
    const f = await imagem('https://image.tmdb.org/t/p/w342' + r.poster_path, 'capas', { w: 300, h: 450, q: 70 }); if (!f) return null;
    const g = (r.genre_ids || []).map(i => gen[i]).filter(Boolean)[0], a = String(r.release_date || r.first_air_date || '').slice(0, 4);
    return { t: r.title || r.name, s: [a, g].filter(Boolean).join(' · '), q: ql(q), f, _r: r };
  })).filter(Boolean);

  const [fs1, fs2, ts1] = await Promise.all([pags('trending/movie/week', 5), pags('movie/now_playing?region=BR', 3), pags('trending/tv/week', 5)]);
  const filmes = await itens(escolhe([...fs2, ...fs1], im, 20)), series = await itens(escolhe(ts1, is, 20));
  log(`Vitrine: ${filmes.length} filmes e ${series.length} séries ${sv ? 'que existem no servidor' : '(sem cruzar com o servidor)'}.`);
  // destaque da TV no topo da página: primeiro filme com imagem de fundo e sinopse
  let destaque = null;
  for (const it of filmes) {
    const r = it._r; if (!r.backdrop_path || !r.overview) continue;
    const f = await imagem('https://image.tmdb.org/t/p/w780' + r.backdrop_path, 'capas', { w: 720, h: 405, q: 68 }); if (!f) continue;
    destaque = { t: it.t, s: r.overview.length > 120 ? r.overview.slice(0, 117).replace(/\s+\S*$/, '') + '…' : r.overview, f }; break;
  }

  // plataformas (prévia de até 50 filmes e 50 séries de cada): como no app, o conteúdo vem das categorias
  // do servidor com o nome da plataforma; a ordem segue o que está em alta no TMDB (região BR) e depois
  // os mais recentes do servidor. Capa: TMDB quando acha, senão a do servidor.
  const MAXP = 50;
  const [pm, pt] = await Promise.all([tm('watch/providers/movie?watch_region=BR').catch(() => ({})), tm('watch/providers/tv?watch_region=BR').catch(() => ({}))]);
  const provs = [...(pm.results || []), ...(pt.results || [])];
  const chave = t => nz(clean(String(t || '')).replace(/\b(19|20)\d{2}\b/g, ' '));
  const doServ = (lista, cats, re, img, dt, filme) => {
    const cn = Object.fromEntries(cats.map(c => [String(c.category_id), c.category_name]));
    return lista.map(x => ({ name: String(x.name || ''), group: cn[String(x.category_id)] || '', img: String(x[img] || ''), dt: +x[dt] || 0 }))
      .filter(c => re.test(c.group) && !ADULT.test(c.group + ' ' + c.name) && !(filme && camX(c)))
      .sort((a, b) => b.dt - a.dt);
  };
  const monta = async (tmdbL, servL, m) => {
    const out = [], vistos = new Set(), sk = new Map(); for (const c of servL) { const k = chave(c.name); if (k && !sk.has(k)) sk.set(k, c); }
    // 1) em alta no TMDB que existem nas categorias da plataforma (ou no catálogo, se a plataforma não tem categoria desse tipo)
    for (const r of tmdbL) {
      if (out.length >= MAXP) break; if (!r || !r.poster_path || r.adult) continue;
      const tt = [r.title || r.name, r.original_title || r.original_name], ks = tt.map(chave).filter(Boolean); if (!ks.length || ks.some(k => vistos.has(k))) continue;
      const sc = ks.map(k => sk.get(k)).find(Boolean);
      let q = null;
      if (sc) q = QRK[splitName(sc.name.replace(LEGR, ' ')).q] || 0;
      else if (!servL.length) { const e = acha(m, ...tt); if (e) q = e === true ? 0 : e.q; }
      if (q === null) continue;
      ks.forEach(k => vistos.add(k)); out.push({ r, q });
    }
    const a = await itens(out);
    // 2) completa com os mais recentes do servidor, com a capa do servidor
    const rest = []; for (const c of servL) { if (a.length + rest.length >= MAXP + 15) break; const k = chave(c.name); if (!k || vistos.has(k) || !c.img) continue; vistos.add(k); rest.push(c); }
    const b = (await pool(rest, 8, async c => {
      const f = await imagem(c.img, 'capas', { w: 300, h: 450, q: 70 }); if (!f) return null;
      const ano = (/\b(19|20)\d{2}\b/.exec(c.name) || [''])[0];
      return { t: clean(c.name).replace(/\b(19|20)\d{2}\b/g, ' ').replace(/\s+/g, ' ').trim(), s: ano, q: ql(QRK[splitName(c.name.replace(LEGR, ' ')).q] || 0), f };
    })).filter(Boolean);
    return [...a, ...b].slice(0, MAXP);
  };
  const plat = {};
  await pool(PLAT, 2, async x => {
    const ok = x.pr ? provs.filter(y => x.pr.test(y.provider_name) && !/channel|store|amazon video|with ads|com an[uú]ncios/i.test(y.provider_name)) : [];
    const ids = [...new Set([...(x.ids || []).filter(i => provs.some(y => y.provider_id == i)), ...ok.map(y => y.provider_id)])];
    const logo = (ok.find(y => x.ids && x.ids.includes(y.provider_id)) || ok[0] || {}).logo_path;
    let lm = [], lt = [];
    if (ids.length) { const q = `with_watch_providers=${ids.join('|')}&watch_region=BR&sort_by=popularity.desc&include_adult=false`; [lm, lt] = await Promise.all([pags('discover/movie?' + q, 8), pags('discover/tv?' + q, 8)]); }
    const sm = sv ? doServ(sv.vs, sv.vc, x.re, 'stream_icon', 'added', true) : [], ss = sv ? doServ(sv.ss, sv.sc, x.re, 'cover', 'last_modified', false) : [];
    const f = await monta(lm, sm, im), s = await monta(lt, ss, is);
    plat[x.n] = { logo, filmes: f, series: s };
    log(`Plataforma ${x.n}: ${f.length} filmes e ${s.length} séries (no servidor: ${sm.length} filmes e ${ss.length} séries nas categorias dela; TMDB: ${ids.length ? 'sim' : 'não'}).`);
  });
  const limpa = l => l.map(({ _r, ...i }) => i);
  return { filmes: limpa(filmes), series: limpa(series), destaque, plat: Object.fromEntries(Object.entries(plat).map(([k, v]) => [k, { logo: v.logo, filmes: limpa(v.filmes), series: limpa(v.series) }])) };
}

// ícones das plataformas, na mesma ordem de fontes do app
async function plataformas(key, vt) {
  let prov = {};
  for (const x of PLAT) { const p = vt && vt.plat && vt.plat[x.n]; if (p && p.logo) prov[x.n] = p.logo; }
  if (key && !Object.keys(prov).length) try {
    const r = await get(`https://api.themoviedb.org/3/watch/providers/tv?api_key=${encodeURIComponent(key)}&language=pt-BR&watch_region=BR`);
    for (const x of PLAT) { if (!x.pr) continue; const v = (r.results || []).find(y => x.pr.test(y.provider_name)); if (v && v.logo_path) prov[x.n] = v.logo_path; }
  } catch (e) { log('Logos das plataformas no TMDB: falhou (' + e.message + ').'); }
  return pool(PLAT, 5, async (x, i) => {
    const cands = [
      ...(prov[x.n] ? [{ s: 'https://image.tmdb.org/t/p/w154' + prov[x.n], bg: '#fff', full: 1 }] : []),
      ...(x.si ? [{ s: `https://cdn.simpleicons.org/${x.si}/white`, bg: x.col }] : []),
      ...(x.sh ? [{ s: `https://cdn.jsdelivr.net/gh/selfhst/icons/png/${x.sh}.png`, bg: '#fff' }] : []),
      { s: `https://www.google.com/s2/favicons?domain=${x.dom}&sz=128`, bg: '#fff' }
    ];
    const p = vt && vt.plat && vt.plat[x.n], k = 'p' + i;
    let lista = '';
    if (p && (p.filmes.length || p.series.length)) { await grava('plat/' + k + '.json', { filmes: p.filmes, series: p.series }); lista = 'plat/' + k + '.json'; }
    const base = { n: x.n, col: x.col, ab: x.ab, l: lista, nf: p ? p.filmes.length : 0, ns: p ? p.series.length : 0 };
    for (const c of cands) { const f = await imagem(c.s, 'plat', { w: 200, h: 200, fit: c.full ? 'cover' : 'contain', q: 85 }); if (f) return { ...base, f, bg: c.bg, full: c.full || 0 }; }
    return { ...base, f: '', bg: x.col, full: 0 };
  });
}

/* ---------- principal ---------- */
const anterior = async f => { try { return JSON.parse(await fs.readFile(path.join(CACHE, 'json', f), 'utf8')); } catch (e) { return null; } };
const grava = async (f, v) => { const s = JSON.stringify(v); await fs.writeFile(path.join(DADOS, f), s); await fs.mkdir(path.dirname(path.join(CACHE, 'json', f)), { recursive: true }); await fs.writeFile(path.join(CACHE, 'json', f), s); };

await Promise.all(['logos', 'capas', 'plat'].map(p => fs.mkdir(path.join(DADOS, p), { recursive: true })));
let cfg = {};
try { cfg = await get(CONFIG_URL); } catch (e) { log('Configuração remota: falhou (' + e.message + ').'); }
const key = process.env.TMDB_KEY || cfg.tmdb || '';
const sv = await servidor(cfg);
const agora = new Date().toISOString();

let ch = sv ? await canais(sv, cfg) : null;
if (!ch || !ch.length) {
  const a = await anterior('canais.json');
  if (a) { log('Canais: usando a última lista boa.'); ch = a.areas; for (const ar of ch) for (const g of ar.g) for (const c of g.c) { USADOS.add(c[1]); await fs.copyFile(path.join(CACHE, c[1]), path.join(DADOS, c[1])).catch(() => {}); } }
}
if (ch) await grava('canais.json', { em: sv ? agora : ((await anterior('canais.json')) || {}).em || agora, areas: ch });

// sem o servidor, prefere a última vitrine boa (cruzada com o catálogo) a uma vitrine sem cruzar
let vt = sv || !(await anterior('vitrine-dados.json')) ? await vitrine(sv, key).catch(e => (log('Vitrine: falhou (' + e.message + ').'), null)) : null;
if (!vt || !(vt.filmes.length + vt.series.length)) {
  const a = await anterior('vitrine-dados.json');
  if (a) {
    log('Vitrine: usando a última boa.'); vt = a;
    const fs0 = [...a.filmes, ...a.series, ...Object.values(a.plat || {}).flatMap(p => [...p.filmes, ...p.series])].map(i => i.f);
    if (a.destaque) fs0.push(a.destaque.f);
    for (const f of new Set(fs0)) { USADOS.add(f); await fs.copyFile(path.join(CACHE, f), path.join(DADOS, f)).catch(() => {}); }
  }
}
if (vt) { await fs.mkdir(path.join(CACHE, 'json'), { recursive: true }); await fs.writeFile(path.join(CACHE, 'json', 'vitrine-dados.json'), JSON.stringify({ em: vt.em || agora, ...vt })); }
const pl = await plataformas(key, vt);
await grava('vitrine.json', { em: (vt && vt.em) || agora, filmes: vt ? vt.filmes : [], series: vt ? vt.series : [], destaque: vt ? vt.destaque : null, plat: pl });

// limpa do cache as imagens que saíram da lista (mantém o cache do tamanho certo)
for (const p of ['logos', 'capas', 'plat']) for (const f of await fs.readdir(path.join(CACHE, p)).catch(() => [])) if (!USADOS.has(p + '/' + f)) await fs.rm(path.join(CACHE, p, f)).catch(() => {});
const tam = async d => { let t = 0, n = 0; for (const f of await fs.readdir(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = await tam(p); t += r.t; n += r.n; } else { t += (await fs.stat(p)).size; n++; } } return { t, n }; };
const { t, n } = await tam(DADOS);
log(`Pronto: ${n} arquivos em dados/ (${(t / 1048576).toFixed(1)} MB).`);
if (!ch && !NO_ACTIONS && process.env.IPTV_USUARIO) { console.log('::error::Não foi possível ler os canais do servidor e não há lista anterior.'); process.exitCode = 1; }
