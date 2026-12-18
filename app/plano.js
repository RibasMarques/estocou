/* Estocou — plano da loja e pagamento pelo Asaas (Pix, boleto ou cartão). */
'use strict';

const PLANOS = {
  essencial: { nome: 'Essencial', mensal: 29.9, anual: 299, desc: 'Estoque, bipar, vendas, fotos e relatórios. 1 loja.' },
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
// Chamado pelo roteador: com a conta pronta (a loja é criada depois do pagamento), abre "Meu plano" uma vez com o plano já marcado
function abrirPlanoQuerido() {
  const g = planoQuerido();
  if (!g || !NUVEM.logado) return false;
  try { localStorage.removeItem(PLANO_QUER); } catch (_) {}
  planoEscolha = g; planoAbrirPagamento = true;
  if (location.hash === '#/plano') return false;
  location.hash = '#/plano';
  return true;
}
let planoAbrirPagamento = false;
const PLANO_ITENS = {
  essencial: [['', 'Controle de estoque'], ['', 'Cadastro de produtos (bipagem)'], ['', 'Registro de vendas'], ['', 'Relatórios de vendas e estoque'], ['', 'Gestão de <b>1 loja</b>']],
  completo: [['', '<b>Tudo do Essencial</b>'], ['', 'Cadastro e gestão de clientes'], ['', 'Controle de fiado (crediário)'], ['chat', 'Envio de mensagens por <b>WhatsApp</b>'], ['mail', 'Envio de mensagens por <b>e-mail</b>'], ['chart', 'Relatórios gerenciais completos'], ['store', 'Gestão de até <b>3 lojas</b>']],
};
const fmtD = (iso) => new Date(iso).toLocaleDateString('pt-BR');
async function viewPlano() {
  setHeader('Meu plano', { back: true, sub: 'Escolha o plano ideal para a sua loja.' });
  app.innerHTML = '<p class="muted" style="text-align:center;margin-top:30px">Carregando…</p>';
  await carregarPlano();
  const p = planoAtual() || {};
  let vagas = null;
  try { vagas = (await NUVEM.sb.rpc('vagas_fundador')).data; } catch (_) {}
  const ativo = planoAtivo(p);
  const emTeste = !ativo && p.teste_ate && new Date(p.teste_ate) > new Date();
  const pend = p.status === 'pendente' && p.link_pagamento && !ativo;
  const atual = ativo ? p.plano : null;

  // Faixa de situação
  let st;
  if (ativo) {
    st = { cls: 'ok', ic: 'tick', t: `Plano ${esc((PLANOS[p.plano] || {}).nome || p.plano)} ativo`, s: p.pago_ate ? 'A assinatura renova sozinha.' : 'Seu plano vale para sempre. 💛',
      ic2: 'calendar', t2: p.pago_ate ? `Válido até ${fmtD(p.pago_ate)}` : 'Vitalício', s2: p.pago_ate ? `${Math.max(0, diasRestantes(p.pago_ate))} dias restantes` : 'Sem mensalidade' };
  } else if (emTeste) {
    const d = diasRestantes(p.teste_ate);
    st = { cls: '', ic: 'gift', t: 'Teste grátis ativo', s: 'Aproveite todos os recursos do plano Completo.',
      ic2: 'calendar', t2: d === 1 ? 'Último dia' : `${d} dias restantes`, s2: `Válido até ${fmtD(p.teste_ate)}.` };
  } else if (!p.teste_ate && !pend) {
    st = { cls: '', ic: 'crown', t: 'Escolha o seu plano', s: 'Depois do pagamento, o plano fica ativo sozinho.',
      ic2: 'calendar', t2: 'Sem fidelidade', s2: 'Cancele quando quiser.' };
  } else {
    st = { cls: 'bad', ic: 'alert', t: pend ? 'Aguardando o pagamento' : 'Seu teste grátis acabou', s: pend ? 'Assim que for confirmado, o plano fica ativo sozinho.' : 'Seus dados continuam guardados. Escolha um plano para voltar a vender.',
      ic2: 'calendar', t2: p.teste_ate ? `Terminou em ${fmtD(p.teste_ate)}` : 'Sem plano ativo', s2: 'Escolha um plano abaixo.' };
  }

  const cardPlano = (k) => {
    const pl = PLANOS[k]; const top = k === 'completo';
    const eh = atual === k;
    return `<div class="pl-card ${top ? 'top' : ''}">
      ${top ? `<span class="pl-badge">${ic('star')} Mais escolhido</span>` : ''}
      <div class="pl-head"><span class="pl-ico">${ic(top ? 'crown' : 'layers')}</span>
        <div><h3>${pl.nome}</h3><p>${top ? 'Gestão completa, comunicação e relatórios.' : 'Estoque, vendas e controle da sua loja.'}</p></div></div>
      <div class="pl-price">${money(pl.mensal)}<small>/mês</small></div>
      <ul class="pl-list">${PLANO_ITENS[k].map(([icn, t]) => `<li>${ic('tick')}${icn ? `<span class="pl-li-ic">${ic(icn)}</span>` : ''}<span>${t}</span></li>`).join('')}</ul>
      <button class="btn ${top ? '' : 'outline'} block pl-go" data-pk="${k}" data-pp="mensal" ${eh ? 'disabled' : ''}>${eh ? 'Seu plano atual' : `${top ? ic('tick') : ''} Escolher plano`}</button>
    </div>`;
  };
  const esgot = vagas === 0;
  const semLoja = !brand();
  app.innerHTML = `${semLoja ? `<div class="pl-semloja"><div><b>Falta só o pagamento 💛</b><span>Depois de pagar, volte aqui para criar a sua loja e começar a usar.</span></div><a class="btn ghost" href="#/marcas">Criar minha loja e pagar depois</a></div>` : ''}
    <div class="pl-status ${st.cls}">
      <div class="pl-st"><span class="pl-st-ic">${ic(st.ic)}</span><div><b>${st.t}</b><span>${st.s}</span></div></div>
      <div class="pl-st pl-st2"><span class="pl-st-ic2">${ic(st.ic2)}</span><div><b>${st.t2}</b><span>${st.s2}</span></div></div>
    </div>
    ${pend ? `<div class="pl-pend"><span>Você já gerou um pagamento. Assim que ele for confirmado, o plano fica ativo sozinho.</span><a class="btn ok" href="${esc(p.link_pagamento)}" target="_blank" rel="noopener">Abrir pagamento</a></div>` : ''}
    <div class="pl-cards">${cardPlano('essencial')}${cardPlano('completo')}</div>
    <div class="pl-anual">
      <span class="pl-an-ic">${ic('calendar')}</span>
      <div class="pl-an-txt"><b>Planos anuais com 2 meses grátis</b><span>Pague o equivalente a 10 meses e use por 12 meses.</span></div>
      <button class="pl-an-opt pl-go" data-pk="essencial" data-pp="anual"><small>Essencial anual</small><b>${money(PLANOS.essencial.anual)}<i>/ano</i></b><span>2 meses grátis</span></button>
      <button class="pl-an-opt pl-go" data-pk="completo" data-pp="anual"><small>Completo anual</small><b>${money(PLANOS.completo.anual)}<i>/ano</i></b><span>2 meses grátis</span></button>
    </div>
    ${vagas !== null && atual !== 'fundador' ? `<div class="pl-fund">
      <div><b>Vitalício · lote fundador</b><span>Plano Completo para sempre, pagando uma vez só: <b>${money(PLANOS.fundador.unico)}</b>. ${esgot ? 'Vagas esgotadas.' : `Restam ${vagas} vaga${vagas === 1 ? '' : 's'}.`}</span></div>
      <button class="btn outline pl-go" data-pk="fundador" data-pp="unico" ${esgot ? 'disabled' : ''}>Quero ser fundadora</button>
    </div>` : ''}
    <p class="small muted" style="text-align:center;margin:16px 0 0">Pagamento seguro pelo Asaas: Pix, boleto ou cartão. Dá para cancelar quando quiser.</p>`;
  $$('.pl-go').forEach((b) => (b.onclick = () => { planoEscolha = { plano: b.dataset.pk, periodo: b.dataset.pp }; pagamentoSheet(); }));
  if (planoAbrirPagamento) { planoAbrirPagamento = false; pagamentoSheet(); }
}

// Janela de pagamento: escolhe mensal/anual, preenche os dados e vai para o Asaas
function pagamentoSheet() {
  const si = S.sync || {};
  const k = planoEscolha.plano; const pl = PLANOS[k];
  const preco = () => (k === 'fundador' ? `${money(pl.unico)} <small>pagamento único</small>` : planoEscolha.periodo === 'anual' ? `${money(pl.anual)} <small>/ano · 2 meses grátis</small>` : `${money(pl.mensal)} <small>/mês</small>`);
  openSheet(`
    <h3>Assinar o plano ${esc(pl.nome)}</h3>
    ${k === 'fundador' ? '' : `<div class="pl-per">
      <button type="button" data-per="mensal" class="${planoEscolha.periodo === 'mensal' ? 'on' : ''}">Mensal</button>
      <button type="button" data-per="anual" class="${planoEscolha.periodo === 'anual' ? 'on' : ''}">Anual <span>2 meses grátis</span></button></div>`}
    <div class="pl-total" id="plTot">${preco()}</div>
    <form id="payF">
      <label class="field"><span>Nome ou razão social (para a cobrança)</span><input name="nome" required value="${esc(si.cobNome || (brand() ? brand().name : ''))}"></label>
      <label class="field"><span>CPF ou CNPJ</span><input name="doc" required inputmode="numeric" value="${esc(si.cobDoc || '')}" placeholder="Somente números"></label>
      <label class="field"><span>Celular (opcional)</span><input name="tel" type="tel" inputmode="tel" value="${esc(si.cobTel || '')}"></label>
      <p class="small" id="payMsg" style="color:var(--bad);margin:0 0 8px" hidden></p>
      <div class="btn-row"><button type="button" class="btn ghost" id="payX">Voltar</button><button class="btn" id="payBtn">Ir para o pagamento</button></div>
      <p class="small muted" style="margin:10px 0 0;text-align:center">Pix, boleto ou cartão, pelo Asaas. A assinatura renova sozinha e dá para cancelar quando quiser.</p>
    </form>`, (sh) => {
    $$('[data-per]', sh).forEach((b) => (b.onclick = () => { planoEscolha.periodo = b.dataset.per; $$('[data-per]', sh).forEach((x) => x.classList.toggle('on', x === b)); $('#plTot', sh).innerHTML = preco(); }));
    $('#payX', sh).onclick = closeSheet;
    $('#payF', sh).onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target, msg = $('#payMsg', sh), btn = $('#payBtn', sh);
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
  });
}
