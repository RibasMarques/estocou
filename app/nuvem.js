/* Estocou — conta na nuvem (Supabase): cadastro, login e sincronização entre aparelhos.
 * O app continua salvando tudo no aparelho (funciona sem internet) e envia/recebe as mudanças
 * da nuvem a cada poucos segundos. Quantidade em estoque é somada/subtraída no servidor
 * (somar_estoque), para duas vendedoras vendendo ao mesmo tempo não apagarem a venda uma da outra.
 */
'use strict';

const SB_URL = 'https://iopjhalhubehmofifdbe.supabase.co';
const SB_KEY = 'sb_publishable_TUXrWuxzAGfWOrvsD-3Oqw_TFj2rtna';
const TIPOS = ['brands', 'products', 'variants', 'moves', 'customers', 'sales', 'condicionais'];
const NUVEM = { sb: null, user: null, conta: null, logado: false, estado: 'off', busy: false, again: false, timer: null, loop: null, erro: '' };

// Texto estável (chaves em ordem) para comparar registros, e um hash curto dele
function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
function hashStr(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}
const recHash = (r) => hashStr(stable(r));
const syncInfo = () => (S.sync = S.sync || { snap: {} });

function nuvemLiberado() { return NUVEM.logado || !!(S.sync && S.sync.owner && !NUVEM.sb); }

function setEstado(e, erro = '') {
  NUVEM.estado = e; NUVEM.erro = erro;
  const el = document.getElementById('syncDot'); if (!el) return;
  const t = { ok: ['☁︎', 'Tudo salvo na nuvem'], sync: ['⟳', 'Salvando na nuvem…'], offline: ['☁︎̸', 'Sem internet: salvo no aparelho, envia quando voltar'], off: ['', ''] }[e] || ['', ''];
  el.textContent = t[0]; el.title = t[1]; el.className = 'sync-dot ' + e; el.hidden = !NUVEM.logado;
}

async function nuvemIniciar() {
  if (!window.supabase || !window.supabase.createClient) {
    // Biblioteca da nuvem não carregou (sem internet na abertura): usa o que está no aparelho
    setEstado('offline');
    return;
  }
  NUVEM.sb = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  // Voltou pelo link "esqueci a senha" do e-mail: entra e pede a senha nova
  const hp = new URLSearchParams(location.hash.replace(/^#\/?/, '').replace(/^.*?(access_token|error)/, '$1'));
  if (hp.get('error_description')) { NUVEM.avisoLogin = /expired|invalid/i.test(hp.get('error_description')) ? 'O link de nova senha venceu ou já foi usado. Peça outro em "Esqueci a senha".' : hp.get('error_description'); history.replaceState(null, '', location.pathname + '#/inicio'); }
  if (hp.get('access_token') && hp.get('type') === 'recovery') {
    history.replaceState(null, '', location.pathname + '#/inicio');
    try {
      const { data, error } = await NUVEM.sb.auth.setSession({ access_token: hp.get('access_token'), refresh_token: hp.get('refresh_token') || '' });
      if (!error && data.session) NUVEM.trocarSenha = true;
      else NUVEM.avisoLogin = 'O link de nova senha venceu ou já foi usado. Peça outro em "Esqueci a senha".';
    } catch (_) { NUVEM.avisoLogin = 'Não foi possível abrir o link. Peça outro em "Esqueci a senha".'; }
  }
  let session = null;
  try { session = (await NUVEM.sb.auth.getSession()).data.session; } catch (_) {}
  if (session && NUVEM.trocarSenha) { setTimeout(novaSenhaSheet, 300); }
  if (session) {
    try { await entrou(session.user); }
    catch (e) {
      // Sem internet agora: se este aparelho já era desta conta, segue usando os dados locais
      if (S.sync && S.sync.owner === session.user.id && S.sync.conta) { NUVEM.user = session.user; NUVEM.conta = S.sync.conta; NUVEM.logado = true; setEstado('offline'); iniciarLoop(); }
    }
  }
}

async function entrou(user, nomeLoja) {
  const sb = NUVEM.sb;
  // Outra conta entrou neste aparelho: não mistura os dados
  if (S.sync && S.sync.owner && S.sync.owner !== user.id) { S = blank(); }
  const { data: conta, error } = await sb.rpc('minha_conta', { p_nome: nomeLoja || null });
  if (error) throw error;
  const si = syncInfo();
  if (si.conta && si.conta !== conta) { si.snap = {}; si.lastPull = null; si.baixou = false; }
  si.owner = user.id; si.conta = conta; si.email = user.email;
  NUVEM.user = user; NUVEM.conta = conta; NUVEM.logado = true;
  save();
  await nuvemSincronizar();
  iniciarLoop();
  if (typeof offerDraft === 'function') setTimeout(offerDraft, 600);
}

function iniciarLoop() {
  clearInterval(NUVEM.loop);
  NUVEM.loop = setInterval(() => { if (document.visibilityState === 'visible') nuvemSincronizar(); }, 15000);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && NUVEM.logado) nuvemSincronizar(); });
window.addEventListener('online', () => { if (NUVEM.logado) nuvemSincronizar(); });

// Chamado a cada save(): espera um pouquinho e envia
function nuvemAgendar() {
  if (!NUVEM.logado || !NUVEM.sb) return;
  clearTimeout(NUVEM.timer);
  NUVEM.timer = setTimeout(nuvemSincronizar, 1200);
}

async function nuvemSincronizar() {
  if (!NUVEM.logado || !NUVEM.sb || !NUVEM.conta) return false;
  if (NUVEM.busy) { NUVEM.again = true; return false; }
  NUVEM.busy = true; setEstado('sync');
  let ok = true;
  try {
    await enviar();
    const mudou = await receber();
    if (typeof carregarPlano === 'function') await carregarPlano();
    setEstado('ok');
    if (mudou) redesenhar();
  } catch (e) {
    ok = false;
    setEstado('offline', String(e && e.message || e));
  } finally {
    NUVEM.busy = false;
    if (NUVEM.again) { NUVEM.again = false; setTimeout(nuvemSincronizar, 300); }
  }
  return ok;
}

async function enviar() {
  const sb = NUVEM.sb, conta = NUVEM.conta, si = syncInfo(), snap = si.snap;
  const rows = [], meta = [], deltas = [];
  const vivos = new Set();
  for (const tipo of TIPOS) {
    for (const rec of S[tipo] || []) {
      if (!rec || !rec.id) continue;
      const key = tipo + ':' + rec.id; vivos.add(key);
      const txt = stable(rec), h = hashStr(txt), sn = snap[key];
      if (sn && sn.h === h) continue;
      const dados = JSON.parse(txt);
      rows.push({ conta_id: conta, tipo, id: rec.id, dados, apagado: false });
      meta.push({ key, h, q: dados.qty });
      if (sn && tipo === 'variants' && Number(rec.qty) !== Number(sn.q)) deltas.push({ key, rec, base: Number(sn.q) || 0, d: (Number(dados.qty) || 0) - (Number(sn.q) || 0) });
    }
  }
  for (const key of Object.keys(snap)) {
    if (vivos.has(key)) continue;
    const i = key.indexOf(':');
    rows.push({ conta_id: conta, tipo: key.slice(0, i), id: key.slice(i + 1), dados: {}, apagado: true });
    meta.push({ key, del: true });
  }
  if (!rows.length) return;
  // Envia em pacotes (fotos deixam alguns registros grandes)
  let pack = [], packMeta = [], size = 0;
  const flush = async () => {
    if (!pack.length) return;
    const { error } = await sb.from('registros').upsert(pack, { onConflict: 'conta_id,tipo,id' });
    if (error) throw error;
    packMeta.forEach((m) => {
      if (m.del) delete snap[m.key];
      else if (deltas.some((d) => d.key === m.key)) snap[m.key] = { h: '', q: snap[m.key] ? snap[m.key].q : m.q }; // estoque acertado abaixo
      else snap[m.key] = { h: m.h, q: m.q };
    });
    pack = []; packMeta = []; size = 0;
  };
  for (let i = 0; i < rows.length; i++) {
    const s = JSON.stringify(rows[i].dados).length;
    if (pack.length && (size + s > 900000 || pack.length >= 200)) await flush();
    pack.push(rows[i]); packMeta.push(meta[i]); size += s;
  }
  await flush();
  // Estoque: soma a diferença no servidor (não sobrescreve o que outra vendedora fez)
  for (const d of deltas) {
    const { data: nova, error } = await sb.rpc('somar_estoque', { p_conta: conta, p_id: d.rec.id, p_delta: d.d });
    if (error) throw error;
    if (nova === null || nova === undefined) continue;
    d.rec.qty = Number(d.rec.qty) + (Number(nova) - (d.base + d.d));
    snap[d.key] = { h: recHash(d.rec), q: Number(nova) };
  }
  save(true);
}

async function receber() {
  const sb = NUVEM.sb, si = syncInfo(), snap = si.snap;
  // Volta 1 minuto para não perder nada gravado quase ao mesmo tempo (aplicar de novo não faz mal)
  const desde = si.lastPull ? new Date(new Date(si.lastPull).getTime() - 60000).toISOString() : '1970-01-01T00:00:00Z';
  let mudou = false, maior = si.lastPull || null, from = 0;
  const PAGE = 500;
  for (;;) {
    const { data, error } = await sb.from('registros').select('tipo,id,dados,apagado,atualizado_em')
      .eq('conta_id', NUVEM.conta).gt('atualizado_em', desde).order('atualizado_em', { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw error;
    for (const row of data) {
      if (!maior || row.atualizado_em > maior) maior = row.atualizado_em;
      if (aplicar(row, snap)) mudou = true;
    }
    if (data.length < PAGE) break;
    from += PAGE;
  }
  si.lastPull = maior;
  const primeiraVez = !si.baixou; si.baixou = true;
  if (primeiraVez) mudou = true;
  if (mudou) {
    if (S.currentBrandId && !S.brands.some((b) => b.id === S.currentBrandId)) S.currentBrandId = null;
    if (!S.currentBrandId && S.brands.length === 1) S.currentBrandId = S.brands[0].id;
  }
  save(true);
  return mudou;
}

function aplicar(row, snap) {
  const lista = S[row.tipo]; if (!Array.isArray(lista)) return false;
  const key = row.tipo + ':' + row.id;
  const i = lista.findIndex((r) => r && r.id === row.id);
  const local = i >= 0 ? lista[i] : null;
  const sn = snap[key];
  const sujo = local && (!sn || recHash(local) !== sn.h);
  if (row.apagado) {
    if (i >= 0) { lista.splice(i, 1); delete snap[key]; return true; }
    delete snap[key]; return false;
  }
  const h = recHash(row.dados);
  if (!local) { lista.push(row.dados); snap[key] = { h, q: row.dados.qty }; return true; }
  if (sujo) {
    // Mudou aqui e ainda não subiu: mantém o que é daqui, mas acompanha o estoque do servidor
    if (row.tipo === 'variants' && sn && Number(row.dados.qty) !== Number(sn.q)) {
      local.qty = Number(local.qty) + (Number(row.dados.qty) - Number(sn.q));
      sn.q = Number(row.dados.qty);
      return true;
    }
    return false;
  }
  if (recHash(local) === h) { snap[key] = { h, q: row.dados.qty }; return false; }
  // Atualiza o mesmo objeto (telas abertas continuam apontando para ele)
  Object.keys(local).forEach((k) => delete local[k]);
  Object.assign(local, row.dados);
  snap[key] = { h, q: row.dados.qty };
  return true;
}

function redesenhar() {
  const sheetOpen = !document.getElementById('sheet').hidden;
  const scanOpen = !document.getElementById('scanOverlay').hidden;
  const r = location.hash.replace(/^#\/?/, '').split('/')[0];
  if (sheetOpen || scanOpen || r === 'form') { NUVEM.redesenharDepois = true; return; }
  const y = window.scrollY;
  render();
  window.scrollTo(0, y);
}

async function nuvemSair() {
  const ok = await nuvemSincronizar();
  if (!ok && !(await confirmSheet('Sair sem internet?', 'Algumas mudanças deste aparelho ainda não foram para a nuvem e <b>vão se perder</b> se você sair agora. Conecte à internet e tente de novo.', 'Sair mesmo assim', true))) return;
  clearInterval(NUVEM.loop);
  try { await NUVEM.sb.auth.signOut(); } catch (_) {}
  NUVEM.logado = false; NUVEM.user = null; NUVEM.conta = null;
  S = blank(); save();
  setEstado('off');
  location.hash = '#/entrar'; render();
}

// ---------- Tela: entrar / criar conta ----------
let loginModo = /[?&](cadastro|plano)=/.test(location.search) || (() => { try { return !!localStorage.getItem('estocou.planoQuer'); } catch (_) { return false; } })() ? 'criar' : 'entrar';
function viewLogin() {
  $('#pageTitle').textContent = 'Estocou';
  $('#brandName').textContent = '';
  ['#backBtn', '#switchBrandBtn', '#moreBtn', '#bottomNav', '#tbNav'].forEach((s) => { const el = $(s); if (el) el.hidden = true; });
  const temLocal = (S.products || []).length || (S.brands || []).length;
  const criar = loginModo === 'criar';
  app.innerHTML = `
    <div class="login">
      <div class="login-logo"><span>${ic('package')}</span></div>
      <h1>Estocou</h1>
      <p class="muted" style="text-align:center;margin-top:0">Estoque da loja no celular, salvo na nuvem.</p>
      <div class="chips" style="justify-content:center;margin:14px 0">
        <button class="chip big ${!criar ? 'active' : ''}" data-lm="entrar">Entrar</button>
        <button class="chip big ${criar ? 'active' : ''}" data-lm="criar">Criar conta grátis</button>
      </div>
      <form class="card" id="loginF">
        ${criar ? `<label class="field"><span>Nome da loja</span><input name="loja" required placeholder="Ex.: Minha Loja" autocomplete="organization"></label>` : ''}
        <label class="field"><span>E-mail</span><input name="email" type="email" required inputmode="email" autocapitalize="off" autocomplete="email" placeholder="voce@email.com"></label>
        <label class="field"><span>Senha ${criar ? '(mínimo 6 letras ou números)' : ''}</span><input name="senha" type="password" required minlength="6" autocomplete="${criar ? 'new-password' : 'current-password'}"></label>
        <p class="small" id="loginMsg" style="color:var(--bad);margin:0 0 8px" ${NUVEM.avisoLogin ? '' : 'hidden'}>${NUVEM.avisoLogin ? esc(NUVEM.avisoLogin) : ''}</p>
        <button class="btn big block" id="loginBtn">${criar ? 'Criar minha conta' : 'Entrar'}</button>
        ${criar ? '<p class="small muted" style="margin:10px 0 0;text-align:center">7 dias grátis. Não pedimos cartão.</p>' : '<button type="button" class="btn ghost block" id="esqueciBtn" style="margin-top:10px">Esqueci a senha</button>'}
      </form>
      ${temLocal ? `<div class="alert ok small">Este aparelho já tem ${S.products.length} produto${S.products.length === 1 ? '' : 's'} cadastrado${S.products.length === 1 ? '' : 's'}. Ao ${criar ? 'criar a conta' : 'entrar'}, eles vão junto para a nuvem.</div>` : ''}
      ${!NUVEM.sb ? '<div class="alert warn small">Sem internet agora. Conecte para entrar ou criar a conta.</div>' : ''}
      <p class="small" style="text-align:center;margin-top:16px"><a href="../">Conheça o Estocou: como funciona e planos →</a></p>
    </div>`;
  $$('[data-lm]').forEach((b) => b.onclick = () => { loginModo = b.dataset.lm; NUVEM.avisoLogin = ''; viewLogin(); });
  const eq = $('#esqueciBtn'); if (eq) eq.onclick = () => esqueciSheet($('#loginF').email.value.trim());
  $('#loginF').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, msg = $('#loginMsg'), btn = $('#loginBtn');
    const email = f.email.value.trim().toLowerCase(), senha = f.senha.value;
    const erro = (t) => { msg.textContent = t; msg.hidden = false; btn.disabled = false; btn.textContent = criar ? 'Criar minha conta' : 'Entrar'; };
    if (!NUVEM.sb) return erro('Sem internet. Conecte e tente de novo.');
    msg.hidden = true; btn.disabled = true; btn.textContent = 'Aguarde…';
    try {
      let res;
      if (criar) {
        res = await NUVEM.sb.auth.signUp({ email, password: senha, options: { data: { loja: f.loja.value.trim() } } });
        if (res.error) return erro(traduzErro(res.error));
        if (!res.data.session) {
          res = await NUVEM.sb.auth.signInWithPassword({ email, password: senha });
          if (res.error) return erro(/confirm/i.test(res.error.message) ? 'Conta criada! Confirme pelo link que enviamos para o seu e-mail e depois entre.' : traduzErro(res.error));
        }
      } else {
        res = await NUVEM.sb.auth.signInWithPassword({ email, password: senha });
        if (res.error) return erro(traduzErro(res.error));
      }
      await entrou(res.data.session.user, criar ? f.loja.value.trim() : null);
      toast(criar ? 'Conta criada. Seus dados agora ficam salvos na nuvem.' : 'Bem-vinda de volta', 3500);
      location.hash = S.currentBrandId ? '#/inicio' : '#/marcas';
      render();
    } catch (err) {
      erro(traduzErro(err));
    }
  };
}
function traduzErro(e) {
  const m = String((e && e.message) || e || '');
  if (/invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
  if (/already registered|already been registered|user already exists/i.test(m)) return 'Já existe uma conta com esse e-mail. Toque em "Entrar".';
  if (/password should be at least|weak password/i.test(m)) return 'A senha precisa ter pelo menos 6 caracteres.';
  if (/rate limit|too many/i.test(m)) return 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.';
  if (/email.*invalid|invalid.*email/i.test(m)) return 'Esse e-mail não parece válido.';
  if (/not confirmed/i.test(m)) return 'Confirme o seu e-mail pelo link que enviamos e depois entre.';
  if (/fetch|network|failed to/i.test(m)) return 'Sem conexão com a internet. Tente de novo.';
  return 'Não deu certo: ' + m;
}


// ---------- Esqueci a senha ----------
function esqueciSheet(emailInicial = '') {
  openSheet(`<h3>Esqueci a senha</h3>
    <p class="small muted" style="margin:0 0 10px">Digite o e-mail da sua conta. Vamos mandar um link para você criar uma senha nova.</p>
    <form id="esqF">
      <label class="field"><span>E-mail</span><input name="email" type="email" required inputmode="email" autocapitalize="off" autocomplete="email" value="${esc(emailInicial)}" placeholder="voce@email.com"></label>
      <p class="small" id="esqMsg" hidden></p>
      <button class="btn ok big block" id="esqBtn">Mandar o link</button>
      <button type="button" class="btn danger block" style="margin-top:8px" id="esqVoltar">Voltar</button>
    </form>`, (sh) => {
    $('#esqVoltar', sh).onclick = closeSheet;
    $('#esqF', sh).onsubmit = async (e) => {
      e.preventDefault();
      const email = e.target.email.value.trim().toLowerCase(), msg = $('#esqMsg', sh), btn = $('#esqBtn', sh);
      if (!NUVEM.sb) { msg.hidden = false; msg.textContent = 'Sem internet. Conecte e tente de novo.'; return; }
      btn.disabled = true; btn.textContent = 'Enviando…';
      const destino = location.origin + location.pathname.replace(/index\.html$/, '');
      const { error } = await NUVEM.sb.auth.resetPasswordForEmail(email, { redirectTo: destino });
      btn.disabled = false; btn.textContent = 'Mandar o link';
      msg.hidden = false;
      if (error) { msg.style.color = 'var(--bad)'; msg.textContent = traduzErro(error); return; }
      msg.style.color = 'var(--ok)';
      msg.innerHTML = `Pronto. Se existir uma conta com <b>${esc(email)}</b>, chega um e-mail em alguns minutos. Abra o link <b>neste celular</b> e crie a senha nova. Olhe também o spam.`;
    };
  });
}
function novaSenhaSheet() {
  openSheet(`<h3>Criar senha nova</h3>
    <form id="nsF">
      <label class="field"><span>Senha nova (mínimo 6 letras ou números)</span><input name="s1" type="password" required minlength="6" autocomplete="new-password"></label>
      <label class="field"><span>Repita a senha nova</span><input name="s2" type="password" required minlength="6" autocomplete="new-password"></label>
      <p class="small" id="nsMsg" style="color:var(--bad)" hidden></p>
      <button class="btn ok big block" id="nsBtn">Salvar senha nova</button>
    </form>`, (sh) => {
    $('#nsF', sh).onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target, msg = $('#nsMsg', sh), btn = $('#nsBtn', sh);
      if (f.s1.value !== f.s2.value) { msg.hidden = false; msg.textContent = 'As duas senhas não são iguais.'; return; }
      btn.disabled = true; btn.textContent = 'Salvando…';
      const { error } = await NUVEM.sb.auth.updateUser({ password: f.s1.value });
      btn.disabled = false; btn.textContent = 'Salvar senha nova';
      if (error) { msg.hidden = false; msg.textContent = /different from the old/i.test(error.message) ? 'A senha nova precisa ser diferente da antiga.' : traduzErro(error); return; }
      NUVEM.trocarSenha = false; closeSheet(); toast('Senha nova salva. Use ela da próxima vez que entrar.', 4000);
      location.hash = S.currentBrandId ? '#/inicio' : '#/marcas'; render();
    };
  });
}
