// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Lenderson Macedo — licença comercial disponível (ver COPYRIGHT.md).
/** DANFE — Documento Auxiliar da NF-e, A4 retrato (Manual de Orientação do Contribuinte, anexo do DANFE). */
import PDFDocument from 'pdfkit';
import { XMLParser } from 'fast-xml-parser';
import { NfceError } from '../errors/index.js';
import { modulosCode128C } from '../util/code128.js';

export interface DanfeOpcoes {
  /** Imprime o canhoto (padrão true). */
  canhoto?: boolean;
  /** Texto extra em "Informações complementares". */
  observacao?: string;
}

export interface ItemDanfe {
  codigo: string; descricao: string; ncm: string; cst: string; cfop: string; un: string; qtd: string; unit: string; total: string;
  vBC: string; vICMS: string; vIPI: string; pICMS: string; pIPI: string;
}

export interface DadosDanfe {
  chave: string; numero: string; serie: string; tpNF: string; tpAmb: string; tpEmis: string; natOp: string;
  emissao: string; saida?: string; dhCont?: string; xJust?: string;
  emitente: { nome: string; fantasia?: string; cnpj: string; ie: string; ieSt?: string; endereco: string; cidade: string; cep: string; fone?: string };
  destinatario: { nome: string; doc: string; endereco: string; bairro: string; cep: string; municipio: string; uf: string; fone: string; ie: string };
  duplicatas: Array<{ numero: string; vencimento: string; valor: string }>;
  totais: Record<'vBC' | 'vICMS' | 'vBCST' | 'vST' | 'vII' | 'vPIS' | 'vProd' | 'vFrete' | 'vSeg' | 'vDesc' | 'vOutro' | 'vIPI' | 'vCOFINS' | 'vNF' | 'vTotTrib', string>;
  transporte: {
    modFrete: string; nome: string; doc: string; ie: string; endereco: string; municipio: string; uf: string; placa: string; ufPlaca: string; rntc: string;
    qVol: string; esp: string; marca: string; nVol: string; pesoB: string; pesoL: string;
  };
  itens: ItemDanfe[];
  infCpl: string; infAdFisco: string;
  protocolo?: string; dhAutorizacao?: string;
}

const arr = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const s = (v: unknown) => (v === undefined || v === null ? '' : String(v));
const brl = (v: string | number | undefined, casas = 2) =>
  v === undefined || v === '' ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const qtdFmt = (v: string) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 4 });
const data = (iso?: string) => { const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? ''); return d ? `${d[3]}/${d[2]}/${d[1]}` : ''; };
const hora = (iso?: string) => /T(\d{2}:\d{2}:\d{2})/.exec(iso ?? '')?.[1] ?? '';
const cnpjCpf = (v: string) => v.length === 14 ? v.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
  : v.length === 11 ? v.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : v;
const cep = (v: string) => v.replace(/^(\d{5})(\d{3})$/, '$1-$2');
export const formatarChaveNfe = (c: string) => c.replace(/(\d{4})/g, '$1 ').trim();
const MOD_FRETE: Record<string, string> = {
  '0': '0-Por conta do Remet', '1': '1-Por conta do Dest', '2': '2-Por conta de Terceiros', '3': '3-Próprio Remet', '4': '4-Próprio Dest', '9': '9-Sem Transporte',
};

/** Lê do XML (nfeProc ou NFe) os dados impressos no DANFE. */
export function extrairDadosDanfe(xml: string): DadosDanfe {
  const o: any = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, parseTagValue: false }).parse(xml);
  const nfe = o.nfeProc?.NFe ?? o.NFe;
  const inf = nfe?.infNFe;
  if (!inf) throw new NfceError('XML sem NFe/infNFe: informe o XML da NF-e (nfeProc ou NFe assinada).');
  if (s(inf.ide.mod) !== '55') throw new NfceError('O XML não é de uma NF-e (modelo 55). Para NFC-e use o DANFCE.');
  const prot = o.nfeProc?.protNFe?.infProt;
  const em = inf.emit, en = em.enderEmit ?? {};
  const de = inf.dest ?? {}, ed = de.enderDest ?? {};
  const tot = inf.total?.ICMSTot ?? {};
  const tr = inf.transp ?? {}, ta = tr.transporta ?? {}, ve = tr.veicTransp ?? {}, vol = arr<any>(tr.vol)[0] ?? {};
  return {
    chave: s(inf['@Id']).replace(/^NFe/, ''), numero: s(inf.ide.nNF), serie: s(inf.ide.serie), tpNF: s(inf.ide.tpNF), tpAmb: s(inf.ide.tpAmb),
    tpEmis: s(inf.ide.tpEmis), natOp: s(inf.ide.natOp), emissao: s(inf.ide.dhEmi), saida: inf.ide.dhSaiEnt, dhCont: inf.ide.dhCont, xJust: inf.ide.xJust,
    emitente: {
      nome: s(em.xNome), fantasia: em.xFant, cnpj: s(em.CNPJ ?? em.CPF), ie: s(em.IE), ieSt: em.IEST,
      endereco: `${s(en.xLgr)}, ${s(en.nro)}${en.xCpl ? ' ' + en.xCpl : ''} - ${s(en.xBairro)}`, cidade: `${s(en.xMun)} - ${s(en.UF)}`, cep: cep(s(en.CEP)), fone: en.fone,
    },
    destinatario: {
      nome: s(de.xNome), doc: cnpjCpf(s(de.CNPJ ?? de.CPF ?? de.idEstrangeiro)), endereco: `${s(ed.xLgr)}, ${s(ed.nro)}${ed.xCpl ? ' ' + ed.xCpl : ''}`,
      bairro: s(ed.xBairro), cep: cep(s(ed.CEP)), municipio: s(ed.xMun), uf: s(ed.UF), fone: s(ed.fone), ie: s(de.IE),
    },
    duplicatas: arr<any>(inf.cobr?.dup).map((d) => ({ numero: s(d.nDup), vencimento: data(d.dVenc), valor: brl(d.vDup) })),
    totais: Object.fromEntries((['vBC', 'vICMS', 'vBCST', 'vST', 'vII', 'vPIS', 'vProd', 'vFrete', 'vSeg', 'vDesc', 'vOutro', 'vIPI', 'vCOFINS', 'vNF', 'vTotTrib'] as const)
      .map((k) => [k, brl(tot[k] ?? 0)])) as DadosDanfe['totais'],
    transporte: {
      modFrete: MOD_FRETE[s(tr.modFrete)] ?? s(tr.modFrete), nome: s(ta.xNome), doc: cnpjCpf(s(ta.CNPJ ?? ta.CPF)), ie: s(ta.IE), endereco: s(ta.xEnder),
      municipio: s(ta.xMun), uf: s(ta.UF), placa: s(ve.placa), ufPlaca: s(ve.UF), rntc: s(ve.RNTC),
      qVol: s(vol.qVol), esp: s(vol.esp), marca: s(vol.marca), nVol: s(vol.nVol), pesoB: vol.pesoB ? brl(vol.pesoB, 3) : '', pesoL: vol.pesoL ? brl(vol.pesoL, 3) : '',
    },
    itens: arr<any>(inf.det).map((d) => {
      const p = d.prod, imp = d.imposto ?? {};
      const icms: any = Object.values(imp.ICMS ?? {})[0] ?? {};
      const ipi: any = imp.IPI?.IPITrib ?? {};
      return {
        codigo: s(p.cProd), descricao: s(p.xProd) + (d.infAdProd ? ` - ${s(d.infAdProd)}` : ''), ncm: s(p.NCM), cst: s(icms.orig) + s(icms.CST ?? icms.CSOSN),
        cfop: s(p.CFOP), un: s(p.uCom), qtd: qtdFmt(s(p.qCom)), unit: brl(p.vUnCom, 4).replace(/(,\d\d)00$/, '$1'), total: brl(p.vProd),
        vBC: brl(icms.vBC ?? 0), vICMS: brl(icms.vICMS ?? 0), vIPI: brl(ipi.vIPI ?? 0), pICMS: icms.pICMS ? brl(icms.pICMS) : '', pIPI: ipi.pIPI ? brl(ipi.pIPI) : '',
      };
    }),
    infCpl: s(inf.infAdic?.infCpl), infAdFisco: s(inf.infAdic?.infAdFisco),
    protocolo: prot?.nProt, dhAutorizacao: prot?.dhRecbto,
  };
}

const mm = (v: number) => (v * 72) / 25.4;
const X0 = mm(5), LARG = mm(200);
const COLS: Array<[keyof ItemDanfe, string, number, 'left' | 'right' | 'center']> = [
  ['codigo', 'CÓDIGO', 17, 'left'], ['descricao', 'DESCRIÇÃO DO PRODUTO / SERVIÇO', 52, 'left'], ['ncm', 'NCM/SH', 13, 'center'],
  ['cst', 'CST', 8, 'center'], ['cfop', 'CFOP', 8, 'center'], ['un', 'UN', 8, 'center'], ['qtd', 'QUANT.', 13, 'right'],
  ['unit', 'V. UNIT.', 15, 'right'], ['total', 'V. TOTAL', 15, 'right'], ['vBC', 'BC ICMS', 14, 'right'], ['vICMS', 'V. ICMS', 12, 'right'],
  ['vIPI', 'V. IPI', 11, 'right'], ['pICMS', '% ICMS', 7, 'right'], ['pIPI', '% IPI', 7, 'right'],
];

/** DANFE A4 retrato em PDF. Itens que não cabem na 1ª folha continuam nas seguintes. */
export async function gerarDanfePdf(xml: string, op: DanfeOpcoes = {}): Promise<Buffer> {
  const d = extrairDadosDanfe(xml);
  const doc = new PDFDocument({ autoFirstPage: false, size: 'A4', margin: 0, info: { Title: `NF-e ${d.numero}` } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(chunks))));

  const campo = (x: number, y: number, w: number, h: number, rotulo: string, valor: string, o: { align?: 'left' | 'right' | 'center'; size?: number; bold?: boolean } = {}) => {
    doc.lineWidth(0.5).rect(x, y, w, h).stroke();
    doc.font('Helvetica').fontSize(5).text(rotulo, x + 1.5, y + 1.2, { width: w - 3, lineBreak: false, height: 6 });
    doc.font(o.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.size ?? 7.5)
      .text(valor, x + 1.5, y + h - (o.size ?? 7.5) - 2.2, { width: w - 3, align: o.align ?? 'left', lineBreak: false, height: (o.size ?? 7.5) + 1, ellipsis: true });
  };
  const titulo = (y: number, t: string) => { doc.font('Helvetica-Bold').fontSize(6).text(t, X0, y, { lineBreak: false }); return y + mm(3); };
  const linha = (y: number, h: number, campos: Array<[number, string, string, ('left' | 'right' | 'center')?]>) => {
    let x = X0;
    for (const [w, r, v, a] of campos) { campo(x, y, mm(w), h, r, v, { align: a }); x += mm(w); }
    return y + h;
  };
  const H = mm(7.5);

  const cabecalho = (y: number, folha: number, folhas: number): number => {
    const h = mm(34);
    // Emitente
    const we = mm(80);
    doc.lineWidth(0.5).rect(X0, y, we, h).stroke();
    doc.font('Helvetica').fontSize(5).text('IDENTIFICAÇÃO DO EMITENTE', X0 + 2, y + 2);
    doc.font('Helvetica-Bold').fontSize(9.5).text(d.emitente.nome, X0 + 3, y + mm(5), { width: we - 6, align: 'center' });
    doc.font('Helvetica').fontSize(7).text(
      `${d.emitente.endereco}\n${d.emitente.cidade} - CEP ${d.emitente.cep}${d.emitente.fone ? `\nFone: ${d.emitente.fone}` : ''}`,
      X0 + 3, doc.y + 3, { width: we - 6, align: 'center' },
    );
    // Quadro DANFE
    const xd = X0 + we, wd = mm(35);
    doc.rect(xd, y, wd, h).stroke();
    doc.font('Helvetica-Bold').fontSize(12).text('DANFE', xd, y + 3, { width: wd, align: 'center' });
    doc.font('Helvetica').fontSize(6).text('Documento Auxiliar da\nNota Fiscal Eletrônica', xd, y + 17, { width: wd, align: 'center' });
    doc.fontSize(7).text('0 - ENTRADA\n1 - SAÍDA', xd + 6, y + 38);
    doc.rect(xd + wd - 22, y + 38, 14, 14).stroke();
    doc.font('Helvetica-Bold').fontSize(10).text(d.tpNF, xd + wd - 22, y + 41, { width: 14, align: 'center' });
    doc.fontSize(8).text(`Nº ${d.numero.padStart(9, '0').replace(/(\d{3})(\d{3})(\d{3})/, '$1.$2.$3')}`, xd, y + 58, { width: wd, align: 'center' });
    doc.text(`SÉRIE ${d.serie.padStart(3, '0')}`, xd, y + 68, { width: wd, align: 'center' });
    doc.font('Helvetica').fontSize(7).text(`FOLHA ${folha}/${folhas}`, xd, y + 79, { width: wd, align: 'center' });
    // Código de barras e chave
    const xc = xd + wd, wc = LARG - we - wd;
    doc.rect(xc, y, wc, mm(13)).stroke();
    const mods = modulosCode128C(d.chave);
    const total = mods.reduce((a, b) => a + b, 0);
    const largBarras = wc - mm(8);
    const mw = largBarras / total;
    let bx = xc + mm(4);
    mods.forEach((w, i) => { if (i % 2 === 0) doc.rect(bx, y + mm(1.5), w * mw, mm(10)).fill('black'); bx += w * mw; });
    campo(xc, y + mm(13), wc, mm(8), 'CHAVE DE ACESSO', formatarChaveNfe(d.chave), { align: 'center', size: 8, bold: true });
    doc.lineWidth(0.5).rect(xc, y + mm(21), wc, h - mm(21)).stroke();
    doc.font('Helvetica').fontSize(7).fillColor('black').text(
      'Consulta de autenticidade no portal nacional da NF-e www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora',
      xc + 3, y + mm(23), { width: wc - 6, align: 'center' },
    );
    y += h;
    const proto = d.protocolo ? `${d.protocolo} - ${data(d.dhAutorizacao)} ${hora(d.dhAutorizacao)}` : d.tpEmis === '1' ? 'NF-E NÃO AUTORIZADA' : 'EMITIDA EM CONTINGÊNCIA';
    y = linha(y, H, [[115, 'NATUREZA DA OPERAÇÃO', d.natOp], [85, 'PROTOCOLO DE AUTORIZAÇÃO DE USO', proto, 'center']]);
    return linha(y, H, [[67, 'INSCRIÇÃO ESTADUAL', d.emitente.ie], [67, 'INSCRIÇÃO ESTADUAL DO SUBST. TRIB.', d.emitente.ieSt ?? ''], [66, 'CNPJ / CPF', cnpjCpf(d.emitente.cnpj)]]);
  };

  // Paginação dos itens: mede a altura de cada linha (a descrição pode quebrar).
  doc.font('Helvetica').fontSize(6.5);
  const wDesc = mm(COLS[1]![2]) - 3;
  const alturas = d.itens.map((it) => Math.max(mm(3.6), doc.heightOfString(it.descricao, { width: wDesc }) + 3));
  const RODAPE = mm(32);
  const BASE_PAG = mm(292) - RODAPE;
  const yItens1 = mm(5) + (op.canhoto === false ? 0 : mm(19)) + mm(34) + 2 * H + mm(3) + 3 * H + (d.duplicatas.length ? mm(3) + H : 0)
    + mm(3) + 2 * H + mm(3) + 3 * H + mm(3) + mm(6);
  const yItensN = mm(5) + mm(34) + 2 * H + mm(3) + mm(6);
  const paginas: number[][] = [[]];
  let yCur = yItens1;
  d.itens.forEach((_, i) => {
    const lim = paginas.length === 1 ? BASE_PAG : mm(292);
    if (yCur + alturas[i]! > lim && paginas[paginas.length - 1]!.length) { paginas.push([]); yCur = yItensN; }
    paginas[paginas.length - 1]!.push(i);
    yCur += alturas[i]!;
  });

  paginas.forEach((idx, p) => {
    doc.addPage({ size: 'A4', margin: 0 });
    let y = mm(5);
    if (p === 0 && op.canhoto !== false) {
      const wn = mm(40);
      doc.lineWidth(0.5).rect(X0, y, LARG - wn, mm(7)).stroke();
      doc.font('Helvetica').fontSize(6).text(
        `RECEBEMOS DE ${d.emitente.nome} OS PRODUTOS E/OU SERVIÇOS CONSTANTES DA NOTA FISCAL ELETRÔNICA INDICADA AO LADO. ` +
          `EMISSÃO: ${data(d.emissao)} VALOR TOTAL: R$ ${d.totais.vNF} DESTINATÁRIO: ${d.destinatario.nome}`,
        X0 + 2, y + 2, { width: LARG - wn - 4, height: mm(6), ellipsis: true },
      );
      campo(X0, y + mm(7), mm(40), mm(8), 'DATA DE RECEBIMENTO', '');
      campo(X0 + mm(40), y + mm(7), LARG - wn - mm(40), mm(8), 'IDENTIFICAÇÃO E ASSINATURA DO RECEBEDOR', '');
      doc.rect(X0 + LARG - wn, y, wn, mm(15)).stroke();
      doc.font('Helvetica-Bold').fontSize(10).text('NF-e', X0 + LARG - wn, y + 4, { width: wn, align: 'center' });
      doc.fontSize(8).text(`Nº ${d.numero}\nSÉRIE ${d.serie}`, X0 + LARG - wn, y + 18, { width: wn, align: 'center' });
      y += mm(16.5);
      doc.lineWidth(0.5).dash(3, { space: 2 }).moveTo(X0, y).lineTo(X0 + LARG, y).stroke().undash();
      y += mm(2.5);
    }
    y = cabecalho(y, p + 1, paginas.length);

    if (p === 0) {
      const de = d.destinatario;
      y = titulo(y + 2, 'DESTINATÁRIO / REMETENTE');
      y = linha(y, H, [[115, 'NOME / RAZÃO SOCIAL', de.nome], [45, 'CNPJ / CPF', de.doc], [40, 'DATA DA EMISSÃO', data(d.emissao), 'center']]);
      y = linha(y, H, [[95, 'ENDEREÇO', de.endereco], [45, 'BAIRRO / DISTRITO', de.bairro], [20, 'CEP', de.cep], [40, 'DATA DA SAÍDA/ENTRADA', data(d.saida), 'center']]);
      y = linha(y, H, [[75, 'MUNICÍPIO', de.municipio], [35, 'FONE / FAX', de.fone], [10, 'UF', de.uf, 'center'], [40, 'INSCRIÇÃO ESTADUAL', de.ie], [40, 'HORA DA SAÍDA/ENTRADA', hora(d.saida), 'center']]);
      if (d.duplicatas.length) {
        y = titulo(y + 2, 'FATURA / DUPLICATAS');
        const dups = d.duplicatas.slice(0, 8);
        const w = 200 / Math.max(dups.length, 4);
        let x = X0;
        for (const dup of dups) { campo(x, y, mm(w), H, `Nº ${dup.numero}  VENC. ${dup.vencimento}`, `R$ ${dup.valor}`); x += mm(w); }
        y += H;
      }
      const t = d.totais;
      y = titulo(y + 2, 'CÁLCULO DO IMPOSTO');
      const w7 = 200 / 7;
      y = linha(y, H, [[w7, 'BASE DE CÁLC. DO ICMS', t.vBC, 'right'], [w7, 'VALOR DO ICMS', t.vICMS, 'right'], [w7, 'BASE DE CÁLC. ICMS S.T.', t.vBCST, 'right'],
        [w7, 'VALOR DO ICMS SUBST.', t.vST, 'right'], [w7, 'V. IMP. IMPORTAÇÃO', t.vII, 'right'], [w7, 'VALOR DO PIS', t.vPIS, 'right'], [w7, 'V. TOTAL PRODUTOS', t.vProd, 'right']]);
      y = linha(y, H, [[w7, 'VALOR DO FRETE', t.vFrete, 'right'], [w7, 'VALOR DO SEGURO', t.vSeg, 'right'], [w7, 'DESCONTO', t.vDesc, 'right'],
        [w7, 'OUTRAS DESPESAS', t.vOutro, 'right'], [w7, 'VALOR TOTAL IPI', t.vIPI, 'right'], [w7, 'VALOR DA COFINS', t.vCOFINS, 'right'], [w7, 'V. TOTAL DA NOTA', t.vNF, 'right']]);
      const tr = d.transporte;
      y = titulo(y + 2, 'TRANSPORTADOR / VOLUMES TRANSPORTADOS');
      y = linha(y, H, [[68, 'NOME / RAZÃO SOCIAL', tr.nome], [30, 'FRETE POR CONTA', tr.modFrete], [22, 'CÓDIGO ANTT', tr.rntc], [22, 'PLACA DO VEÍCULO', tr.placa],
        [8, 'UF', tr.ufPlaca, 'center'], [50, 'CNPJ / CPF', tr.doc]]);
      y = linha(y, H, [[98, 'ENDEREÇO', tr.endereco], [44, 'MUNICÍPIO', tr.municipio], [8, 'UF', tr.uf, 'center'], [50, 'INSCRIÇÃO ESTADUAL', tr.ie]]);
      y = linha(y, H, [[25, 'QUANTIDADE', tr.qVol, 'right'], [35, 'ESPÉCIE', tr.esp], [35, 'MARCA', tr.marca], [35, 'NUMERAÇÃO', tr.nVol],
        [35, 'PESO BRUTO', tr.pesoB, 'right'], [35, 'PESO LÍQUIDO', tr.pesoL, 'right']]);
    }

    // Itens
    y = titulo(y + 2, 'DADOS DOS PRODUTOS / SERVIÇOS');
    const fim = p === 0 ? BASE_PAG : mm(292);
    let x = X0;
    for (const [, r, w] of COLS) {
      doc.lineWidth(0.5).rect(x, y, mm(w), mm(6)).stroke();
      doc.font('Helvetica').fontSize(5).text(r, x + 1, y + 1.5, { width: mm(w) - 2, align: 'center', height: mm(5.5) });
      x += mm(w);
    }
    y += mm(6);
    const topo = y;
    for (const i of idx) {
      const it = d.itens[i]!;
      x = X0;
      for (const [k, , w, a] of COLS) {
        doc.font('Helvetica').fontSize(6.5).text(it[k], x + 1.5, y + 1.5, { width: mm(w) - 3, align: a, ...(k === 'descricao' ? {} : { lineBreak: false, height: 8 }) });
        x += mm(w);
      }
      y += alturas[i]!;
      doc.lineWidth(0.2).moveTo(X0, y).lineTo(X0 + LARG, y).dash(1, { space: 1.5 }).stroke().undash();
    }
    // Moldura das colunas até o fim da área de itens
    x = X0;
    doc.lineWidth(0.5);
    for (const [, , w] of COLS) { doc.rect(x, topo, mm(w), fim - topo).stroke(); x += mm(w); }

    if (p === 0) {
      let yr = BASE_PAG + 2;
      yr = titulo(yr, 'DADOS ADICIONAIS');
      const avisos: string[] = [];
      if (d.tpAmb === '2') avisos.push('NF-E EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALOR FISCAL.');
      if (d.tpEmis === '6' || d.tpEmis === '7') avisos.push(`EMITIDA EM CONTINGÊNCIA (SVC-${d.tpEmis === '6' ? 'AN' : 'RS'}) em ${data(d.dhCont)} ${hora(d.dhCont)}: ${d.xJust ?? ''}`);
      if (d.totais.vTotTrib !== '0,00') avisos.push(`Valor aproximado dos tributos: R$ ${d.totais.vTotTrib} (Lei 12.741/2012).`);
      const texto = [d.infCpl, op.observacao, ...avisos].filter(Boolean).join('\n');
      const hA = mm(292) - yr;
      doc.lineWidth(0.5).rect(X0, yr, mm(130), hA).stroke().rect(X0 + mm(130), yr, mm(70), hA).stroke();
      doc.font('Helvetica').fontSize(5).text('INFORMAÇÕES COMPLEMENTARES', X0 + 1.5, yr + 1.2).text('RESERVADO AO FISCO', X0 + mm(130) + 1.5, yr + 1.2);
      doc.fontSize(6.5).text(texto, X0 + 2, yr + 8, { width: mm(130) - 4, height: hA - 10, ellipsis: true });
      doc.text(d.infAdFisco, X0 + mm(130) + 2, yr + 8, { width: mm(70) - 4, height: hA - 10, ellipsis: true });
    }
    if (d.tpAmb === '2') {
      doc.save().rotate(-35, { origin: [mm(105), mm(150)] }).font('Helvetica-Bold').fontSize(44).fillColor('#c8c8c8').fillOpacity(0.45)
        .text('SEM VALOR FISCAL', 0, mm(140), { width: mm(210), align: 'center', lineBreak: false }).restore();
      doc.fillColor('black').fillOpacity(1);
    }
  });
  doc.end();
  return done;
}
