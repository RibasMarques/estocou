/* Estocou — plano da loja e pagamento pelo Asaas (Pix, boleto ou cartão). */
'use strict';

const PLANOS = {
  essencial: { nome: 'Essencial', mensal: 19.9, anual: 199, desc: 'Estoque, bipar, vendas, fotos e relatórios. 1 loja.' },
  completo: { nome: 'Completo', mensal: 39.9, anual: 399, desc: 'Tudo do Essencial + clientes, fiado, mensagens e até 3 lojas.' },
  fundador: { nome: 'Vitalício · lote fundador', unico: 997, desc: 'Plano Completo para sempre, pagando uma vez só. Só 30 vagas.' },
};
async function carregarPlano() {
  if (!NUVEM.sb || !NUVEM.conta) return;
  try {
    const { data } = await NUVEM.sb.from('assinaturas').select('plano,periodo,status,teste_ate,pago_ate,link_pagamento').eq('conta_id', NUVEM.conta).maybeSingle();
    if (data) { NUVEM.plano = data; syncInfo().plano = data; }
  } catch (_) {}
}
function planoAtual() { return NUVEM.plano || (S.sync && S.sync.plano) || null; }
function diasRestantes(iso) { return Math.ceil((new Date(iso) - Date.now()) / 864e5); }
function planoAtivo(p) { return p && p.status === 'ativa' && (!p.pago_ate || new Date(p.pago_ate) > new Date()); }
function planoLiberado() {
  const p = planoAtual();
  if (!p) return true; // sem informação (sem internet): não trava a loja
  return planoAtivo(p) || new Date(p.teste_ate) > new Date();
}
function planoAviso() {
  const p = planoAtual(); if (!p || !NUVEM.logado || planoAtivo(p)) return '';
  if (new Date(p.teste_ate) > new Date()) {
    const d = diasRestantes(p.teste_ate);
    return `<a class="plan-banner ${d <= 3 ? 'warn' : ''}" href="#/plano">🎁 Teste grátis: ${d === 1 ? 'último dia' : `faltam ${d} dias`}${p.status === 'pendente' ? ' · pagamento aguardando' : ''} · <b>Assinar</b></a>`;
  }
  return `<a class="plan-banner bad" href="#/plano">${p.status === 'pendente' ? '⏳ Aguardando a confirmação do pagamento.' : '🔒 Seu teste grátis acabou.'} <b>${p.status === 'pendente' ? 'Ver pagamento' : 'Assinar para continuar vendendo'}</b></a>`;
}
// Trava vender e dar entrada quando o plano venceu (o estoque continua visível)
function exigirPlano() {
  if (planoLiberado()) return true;
  openSheet(`<h3>🔒 Assine para continuar</h3>
    <p class="muted">O período de teste da sua loja acabou. Seu estoque, clientes e vendas continuam guardados; para voltar a vender e dar entrada, escolha um plano.</p>
    <a class="btn big block" href="#/plano">Ver planos</a>
    <button class="btn ghost block" style="margin-top:8px" id="plX">Agora não</button>`, (sh) => { $('#plX', sh).onclick = closeSheet; });
  return false;
}

let planoEscolha = { plano: 'completo', periodo: 'mensal' };

// Plano escolhido no site (ex.: /app/?plano=completo&periodo=anual): guarda até a conta e a loja existirem
const PLANO_QUER = 'estocou.planoQuer';
(function lerPlanoDoSite() {
  const q = new URLSearchParams(location.search);
  const pk = q.get('plano');
  if (!pk || !PLANOS[pk]) return;
  const periodo = pk === 'fundador' ? 'unico' : (q.get('periodo') === 'anual' ? 'anual' : 'mensal');
  try { localStorage.setItem(PLANO_QUER, JSON.stringify({ plano: pk, periodo })); } catch (_) {}
  history.replaceState(null, '', location.pathname + location.hash);
})();
function planoQuerido() {
  try { const g = JSON.parse(localStorage.getItem(PLANO_QUER) || 'null'); return g && PLANOS[g.plano] ? g : null; } catch (_) { return null; }
}
// Chamado pelo roteador: com conta e loja prontas, abre "Meu plano" uma vez com o plano já marcado
function abrirPlanoQuerido() {
  const g = planoQuerido();
  if (!g || !NUVEM.logado || !brand()) return false;
  try { localStorage.removeItem(PLANO_QUER); } catch (_) {}
  planoEscolha = g;
  if (location.hash === '#/plano') return false;
  location.hash = '#/plano';
  return true;
}
async function viewPlano() {
  setHeader('Meu plano', { back: true });
  app.innerHTML = '<p class="muted" style="text-align:center;margin-top:30px">Carregando…</p>';
  await carregarPlano();
  const p = planoAtual() || {};
  let vagas = null;
  try { vagas = (await NUVEM.sb.rpc('vagas_fundador')).data; } catch (_) {}
  const ativo = planoAtivo(p);
  const situacao = ativo
    ? `<div class="alert ok">✔ Plano <b>${esc((PLANOS[p.plano] || {}).nome || p.plano)}</b> ativo${p.pago_ate ? ` até ${new Date(p.pago_ate).toLocaleDateString('pt-BR')} (renova sozinho)` : ' para sempre'}.</div>`
    : p.teste_ate && new Date(p.teste_ate) > new Date()
      ? `<div class="alert ok">🎁 Teste grátis até <b>${new Date(p.teste_ate).toLocaleDateString('pt-BR')}</b> (${diasRestantes(p.teste_ate)} dia${diasRestantes(p.teste_ate) === 1 ? '' : 's'}).</div>`
      : `<div class="alert bad">🔒 O teste grátis acabou. Assine para voltar a vender.</div>`;
  const pend = p.status === 'pendente' && p.link_pagamento && !ativo;
  const card = (k, per) => {
    const pl = PLANOS[k]; const v = pl[per];
    const on = planoEscolha.plano === k && planoEscolha.periodo === per;
    const esgot = k === 'fundador' && vagas === 0;
    return `<button type="button" class="plan-opt ${on ? 'on' : ''}" data-pk="${k}" data-pp="${per}" ${esgot ? 'disabled' : ''}>
      <b>${pl.nome}${per === 'anual' ? ' · anual' : per === 'mensal' ? ' · mensal' : ''}</b>
      <span class="plan-price">${money(v)}<small>${per === 'mensal' ? '/mês' : per === 'anual' ? '/ano' : ' único'}</small></span>
      <span class="small muted">${pl.desc}${per === 'anual' ? ' 2 meses grátis.' : ''}${k === 'fundador' && vagas !== null ? ` <b>${esgot ? 'Esgotado' : `Restam ${vagas} vaga${vagas === 1 ? '' : 's'}`}</b>` : ''}</span></button>`;
  };
  const si = S.sync || {};
  app.innerHTML = `
    ${situacao}
    ${pend ? `<div class="card"><p style="margin:0 0 10px">Você já gerou um pagamento. Assim que ele for confirmado, o plano fica ativo sozinho.</p><a class="btn ok block" href="${esc(p.link_pagamento)}" target="_blank" rel="noopener">Abrir pagamento</a></div>` : ''}
    <div class="section-title">${ativo ? 'Trocar de plano' : 'Escolha o plano'}</div>
    <div class="plan-list">${card('essencial', 'mensal')}${card('completo', 'mensal')}${card('essencial', 'anual')}${card('completo', 'anual')}${card('fundador', 'unico')}</div>
    <form class="card" id="payF">
      <label class="field"><span>Nome ou razão social (para a cobrança)</span><input name="nome" required value="${esc(si.cobNome || (brand() ? brand().name : ''))}"></label>
      <label class="field"><span>CPF ou CNPJ</span><input name="doc" required inputmode="numeric" value="${esc(si.cobDoc || '')}" placeholder="Somente números"></label>
      <label class="field"><span>Celular (opcional)</span><input name="tel" type="tel" inputmode="tel" value="${esc(si.cobTel || '')}"></label>
      <p class="small" id="payMsg" style="color:var(--bad);margin:0 0 8px" hidden></p>
      <button class="btn big block" id="payBtn">Ir para o pagamento</button>
      <p class="small muted" style="margin:10px 0 0;text-align:center">Pagamento seguro pelo Asaas: Pix, boleto ou cartão. A assinatura renova sozinha e dá para cancelar quando quiser.</p>
    </form>`;
  $$('[data-pk]').forEach((b) => b.onclick = () => { planoEscolha = { plano: b.dataset.pk, periodo: b.dataset.pp }; $$('[data-pk]').forEach((x) => x.classList.toggle('on', x === b)); });
  $('#payF').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, msg = $('#payMsg'), btn = $('#payBtn');
    const erro = (t) => { msg.textContent = t; msg.hidden = false; btn.disabled = false; btn.textContent = 'Ir para o pagamento'; };
    const doc = f.doc.value.replace(/\D/g, '');
    if (doc.length !== 11 && doc.length !== 14) return erro('Digite um CPF (11 números) ou CNPJ (14 números).');
    if (!NUVEM.sb || !NUVEM.logado) return erro('Sem internet agora. Conecte e tente de novo.');
    const s2 = syncInfo(); s2.cobNome = f.nome.value.trim(); s2.cobDoc = f.doc.value.trim(); s2.cobTel = f.tel.value.trim(); save(true);
    msg.hidden = true; btn.disabled = true; btn.textContent = 'Gerando pagamento…';
    try {
      const { data, error } = await NUVEM.sb.functions.invoke('assinar', { body: { ...planoEscolha, cpfCnpj: doc, nome: s2.cobNome, telefone: s2.cobTel } });
      let res = data;
      if (error) { try { res = await error.context.json(); } catch (_) { res = { erro: error.message }; } }
      if (!res || res.erro || !res.url) return erro((res && res.erro) || 'Não foi possível gerar o pagamento. Tente de novo.');
      await carregarPlano();
      location.href = res.url;
    } catch (err) { erro(traduzErro(err)); }
  };
}
