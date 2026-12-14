// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Lenderson Macedo — licença comercial disponível (ver COPYRIGHT.md).
/** Montagem do XML da NF-e (modelo 55, leiaute 4.00), sem assinatura. */
import type { Ambiente, Totais } from '../types.js';
import type { Destinatario, FinalidadeNfe, IcmsItemNfe, IcmsSt, IpiItem, ItemNfe, NotaNfe } from './tipos.js';
import { UF_CODIGO, gerarCNF, montarChave } from '../xml/chave.js';
import { HOMOLOG_DEST, NFE_NS, emitXml, icmsXml, infRespTecXml, pagXml, pisCofinsXml, type Soma } from '../xml/nfce.js';
import { dhFormat, fmt, group, sanitizeText, tag } from '../util/xml.js';
import { ValidationError } from '../errors/index.js';
import { calcularIbsCbs, somaTributosNoItem, totalIbsCbsXml } from '../rtc/index.js';
import { aplicarAliquota, centavosParaReais, centavosParaXml, reaisParaCentavos, reduzirBase, valorDoItem } from '../util/dinheiro.js';

const C = reaisParaCentavos;
const X = centavosParaXml;

/** tpEmis aceitos na NF-e por esta biblioteca: 1 normal, 6 SVC-AN, 7 SVC-RS. */
export type TpEmisNfe = 1 | 6 | 7;

export interface BuildContextNfe {
  ambiente: Ambiente;
  tpEmis: TpEmisNfe;
  offsetMinutes: number;
  /** Contingência SVC: entrada em contingência e justificativa. */
  dhCont?: Date;
  xJust?: string;
  cNF?: string;
  verProc?: string;
}

export interface TotaisNfe extends Totais {
  vBCST: number;
  vST: number;
  vIPI: number;
}

export interface NfeMontada {
  chave: string;
  /** `<NFe>` sem Signature. */
  xml: string;
  totais: TotaisNfe;
  emissao: Date;
  dhEmi: string;
  cDV: number;
  /** idDest calculado: 1 interna, 2 interestadual, 3 exterior. */
  idDest: 1 | 2 | 3;
}

interface SomaNfe extends Soma { vBCST: number; vST: number; vIPI: number }

export const FINALIDADE: Record<FinalidadeNfe, 1 | 2 | 3 | 4> = { normal: 1, complementar: 2, ajuste: 3, devolucao: 4 };

/** indIEDest do destinatário (explícito ou deduzido da IE). */
export function indicadorIE(d: Destinatario): 1 | 2 | 9 {
  if (d.indicadorIE) return d.indicadorIE;
  if (d.idEstrangeiro) return 9;
  const ie = d.inscricaoEstadual?.trim();
  if (!ie) return 9;
  return /^ISENTO$/i.test(ie) ? 2 : 1;
}

/** idDest: exterior (UF EX), interestadual (UF diferente da do emitente) ou interna. */
export function destinoOperacao(ufEmitente: string, d: Destinatario): 1 | 2 | 3 {
  if (d.endereco.uf === 'EX' || d.idEstrangeiro) return 3;
  return d.endereco.uf === ufEmitente ? 1 : 2;
}

/** Base do ST (centavos): (base + IPI) × (1 + MVA) × (1 − redução), salvo valor informado. */
function baseSt(st: IcmsSt, baseItem: number, vIPI: number): number {
  if (st.baseCalculo !== undefined) return C(st.baseCalculo);
  let b = baseItem + vIPI;
  if (st.mva) b += aplicarAliquota(b, st.mva);
  if (st.reducaoBase) b = reduzirBase(b, st.reducaoBase);
  return b;
}

function stXml(st: IcmsSt, bc: number, v: number): string[] {
  return [
    tag('modBCST', st.modalidade ?? 4),
    st.mva !== undefined ? tag('pMVAST', fmt.dec(st.mva, 4)) : '',
    st.reducaoBase !== undefined ? tag('pRedBCST', fmt.dec(st.reducaoBase, 4)) : '',
    tag('vBCST', X(bc)), tag('pICMSST', fmt.dec(st.aliquota, 4)), tag('vICMSST', X(v)),
  ];
}

/** ICMS do item da NF-e: grupos com ST aqui, os demais iguais aos da NFC-e. */
function icmsNfeXml(i: IcmsItemNfe, baseItem: number, vIPI: number, t: SomaNfe): string {
  const o = tag('orig', i.origem);
  if ('cst' in i && i.cst === '10') {
    const bc = i.baseCalculo !== undefined ? C(i.baseCalculo) : baseItem;
    const vICMS = i.valor !== undefined ? C(i.valor) : aplicarAliquota(bc, i.aliquota);
    const bcSt = baseSt(i.st, baseItem, vIPI);
    const vSt = i.st.valor !== undefined ? C(i.st.valor) : Math.max(0, aplicarAliquota(bcSt, i.st.aliquota) - vICMS);
    t.vBC += bc; t.vICMS += vICMS; t.vBCST += bcSt; t.vST += vSt;
    return group('ICMS10', [o, tag('CST', '10'), tag('modBC', 3), tag('vBC', X(bc)), tag('pICMS', fmt.dec(i.aliquota, 4)), tag('vICMS', X(vICMS)), ...stXml(i.st, bcSt, vSt)]);
  }
  if ('csosn' in i && (i.csosn === '201' || i.csosn === '202' || i.csosn === '203')) {
    const proprio = i.st.aliquotaIcmsProprio ? aplicarAliquota(baseItem, i.st.aliquotaIcmsProprio) : 0;
    const bcSt = baseSt(i.st, baseItem, vIPI);
    const vSt = i.st.valor !== undefined ? C(i.st.valor) : Math.max(0, aplicarAliquota(bcSt, i.st.aliquota) - proprio);
    t.vBCST += bcSt; t.vST += vSt;
    if (i.csosn === '201') {
      const cred = i.valorCreditoSN !== undefined ? C(i.valorCreditoSN) : aplicarAliquota(baseItem, i.aliquotaCreditoSN);
      return group('ICMSSN201', [o, tag('CSOSN', '201'), ...stXml(i.st, bcSt, vSt), tag('pCredSN', fmt.dec(i.aliquotaCreditoSN, 4)), tag('vCredICMSSN', X(cred))]);
    }
    return group('ICMSSN202', [o, tag('CSOSN', i.csosn), ...stXml(i.st, bcSt, vSt)]);
  }
  return icmsXml(i as Parameters<typeof icmsXml>[0], baseItem, t);
}

/** IPI do item; acumula vIPI. Devolve [xml, vIPI em centavos]. */
function ipiXml(ipi: IpiItem | undefined, baseItem: number, t: SomaNfe): [string, number] {
  if (!ipi) return ['', 0];
  const cEnq = tag('cEnq', ipi.enquadramento ?? '999');
  if ('aliquota' in ipi) {
    const bc = ipi.baseCalculo !== undefined ? C(ipi.baseCalculo) : baseItem;
    const v = ipi.valor !== undefined ? C(ipi.valor) : aplicarAliquota(bc, ipi.aliquota);
    t.vIPI += v;
    return [group('IPI', [cEnq, group('IPITrib', [tag('CST', ipi.cst), tag('vBC', X(bc)), tag('pIPI', fmt.dec(ipi.aliquota, 4)), tag('vIPI', X(v))])]), v];
  }
  return [group('IPI', [cEnq, group('IPINT', tag('CST', ipi.cst))]), 0];
}

function destXml(d: Destinatario, ambiente: Ambiente): string {
  const ind = indicadorIE(d);
  const en = d.endereco;
  const exterior = en.uf === 'EX';
  return group('dest', [
    d.cnpj ? tag('CNPJ', fmt.onlyDigits(d.cnpj)) : d.cpf ? tag('CPF', fmt.onlyDigits(d.cpf)) : `<idEstrangeiro>${d.idEstrangeiro ?? ''}</idEstrangeiro>`,
    tag('xNome', ambiente === 'homologacao' ? HOMOLOG_DEST : sanitizeText(d.nome)),
    group('enderDest', [
      tag('xLgr', sanitizeText(en.logradouro)), tag('nro', en.numero), tag('xCpl', en.complemento), tag('xBairro', sanitizeText(en.bairro)),
      tag('cMun', exterior ? 9999999 : en.codigoMunicipio), tag('xMun', exterior ? 'EXTERIOR' : sanitizeText(en.municipio)), tag('UF', en.uf),
      tag('CEP', en.cep && fmt.onlyDigits(en.cep)), tag('cPais', en.codigoPais ?? 1058), tag('xPais', sanitizeText(en.pais ?? 'BRASIL')),
      tag('fone', en.fone && fmt.onlyDigits(en.fone)),
    ]),
    tag('indIEDest', ind),
    ind === 1 ? tag('IE', fmt.onlyDigits(d.inscricaoEstadual ?? '')) : '',
    tag('ISUF', d.inscricaoSuframa), tag('IM', d.inscricaoMunicipal), tag('email', d.email),
  ]);
}

function transpXml(n: NotaNfe): string {
  const t = n.transporte;
  if (!t) return group('transp', tag('modFrete', 9));
  const tr = t.transportadora;
  return group('transp', [
    tag('modFrete', t.modalidadeFrete),
    tr ? group('transporta', [
      tr.cnpj ? tag('CNPJ', fmt.onlyDigits(tr.cnpj)) : tag('CPF', tr.cpf && fmt.onlyDigits(tr.cpf)),
      tag('xNome', tr.nome && sanitizeText(tr.nome)), tag('IE', tr.inscricaoEstadual && fmt.onlyDigits(tr.inscricaoEstadual)),
      tag('xEnder', tr.endereco && sanitizeText(tr.endereco)), tag('xMun', tr.municipio && sanitizeText(tr.municipio)), tag('UF', tr.uf),
    ]) : '',
    t.veiculo ? group('veicTransp', [tag('placa', t.veiculo.placa.toUpperCase().replace(/[^A-Z0-9]/g, '')), tag('UF', t.veiculo.uf), tag('RNTC', t.veiculo.rntc)]) : '',
    ...(t.volumes ?? []).map((v) => `<vol>${[
      tag('qVol', v.quantidade), tag('esp', v.especie && sanitizeText(v.especie)), tag('marca', v.marca && sanitizeText(v.marca)),
      tag('nVol', v.numeracao), v.pesoLiquido !== undefined ? tag('pesoL', fmt.dec(v.pesoLiquido, 3)) : '',
      v.pesoBruto !== undefined ? tag('pesoB', fmt.dec(v.pesoBruto, 3)) : '',
    ].join('')}</vol>`),
  ]);
}

function cobrXml(n: NotaNfe): string {
  const c = n.cobranca;
  if (!c) return '';
  const f = c.fatura;
  const fat = f
    ? group('fat', [
        tag('nFat', f.numero ?? String(n.numero ?? '')), tag('vOrig', X(C(f.valorOriginal))), tag('vDesc', X(C(f.desconto ?? 0))),
        tag('vLiq', X(f.valorLiquido !== undefined ? C(f.valorLiquido) : C(f.valorOriginal) - C(f.desconto ?? 0))),
      ])
    : '';
  const dups = (c.duplicatas ?? []).map((d, i) => group('dup', [tag('nDup', d.numero ?? fmt.pad(i + 1, 3)), tag('dVenc', d.vencimento), tag('vDup', X(C(d.valor)))]));
  return group('cobr', [fat, ...dups]);
}

/** Monta o XML (sem assinatura) de uma NF-e. A validação de negócio fica em `validarNotaNfe`. */
export function montarNfe(nota: NotaNfe, ctx: BuildContextNfe): NfeMontada {
  const { emitente: e } = nota;
  const uf = e.endereco.uf;
  const cUF = UF_CODIGO[uf];
  if (!cUF) throw new ValidationError(`UF inválida: ${uf}`, ['emitente.endereco.uf']);
  if (nota.numero === undefined) throw new ValidationError('Número da nota não informado.', ['numero']);
  const numero = nota.numero;
  const emissao = nota.emissao ?? new Date();
  const dhEmi = dhFormat(emissao, ctx.offsetMinutes);
  const tpAmb = ctx.ambiente === 'producao' ? 1 : 2;
  const cNF = ctx.cNF ?? gerarCNF(numero);
  const { chave, cDV } = montarChave({
    cUF, emissao, offsetMinutes: ctx.offsetMinutes, cnpj: e.cnpj, mod: 55, serie: nota.serie, nNF: numero, tpEmis: ctx.tpEmis, cNF,
  });

  const t: SomaNfe = { vProd: 0, vDesc: 0, vFrete: 0, vSeg: 0, vOutro: 0, vBC: 0, vICMS: 0, vPIS: 0, vCOFINS: 0, vTotTrib: 0, vBCST: 0, vST: 0, vIPI: 0 };
  const local = new Date(emissao.getTime() + ctx.offsetMinutes * 60000);
  const anoEmissao = local.getUTCFullYear();
  const dataEmissao = dhEmi.slice(0, 10);
  const rtc = { vBC: 0, vIBSUF: 0, vIBSMun: 0, vIBS: 0, vCBS: 0, vNFTot: 0 };
  let temIbsCbs = false;

  const dets = nota.itens.map((it: ItemNfe, idx) => {
    const vProd = valorDoItem(it.quantidade, it.valorUnitario);
    const vDesc = C(it.desconto ?? 0);
    const vFrete = C(it.frete ?? 0), vSeg = C(it.seguro ?? 0), vOutro = C(it.outrasDespesas ?? 0);
    t.vProd += vProd; t.vDesc += vDesc; t.vFrete += vFrete; t.vSeg += vSeg; t.vOutro += vOutro;
    const base = vProd - vDesc + vFrete + vSeg + vOutro;
    const gtin = it.gtin ? fmt.onlyDigits(it.gtin) : 'SEM GTIN';
    const prod = group('prod', [
      tag('cProd', it.codigo), tag('cEAN', gtin), tag('xProd', sanitizeText(it.descricao)), tag('NCM', fmt.onlyDigits(it.ncm)), tag('CEST', it.cest),
      tag('CFOP', it.cfop), tag('uCom', it.unidade), tag('qCom', fmt.dec(it.quantidade, 4)), tag('vUnCom', fmt.dec(it.valorUnitario, 4)),
      tag('vProd', X(vProd)), tag('cEANTrib', gtin), tag('uTrib', it.unidade), tag('qTrib', fmt.dec(it.quantidade, 4)),
      tag('vUnTrib', fmt.dec(it.valorUnitario, 4)),
      vFrete ? tag('vFrete', X(vFrete)) : '', vSeg ? tag('vSeg', X(vSeg)) : '',
      vDesc ? tag('vDesc', X(vDesc)) : '', vOutro ? tag('vOutro', X(vOutro)) : '', tag('indTot', 1),
      tag('xPed', it.pedido?.numero), tag('nItemPed', it.pedido?.item),
    ]);
    const vTotTribItem = it.valorTributosAprox !== undefined ? C(it.valorTributosAprox) : undefined;
    if (vTotTribItem) t.vTotTrib += vTotTribItem;
    const antes = { vICMS: t.vICMS, vPIS: t.vPIS, vCOFINS: t.vCOFINS, vST: t.vST };
    const [ipi, vIPI] = ipiXml(it.ipi, base, t);
    const icms = group('ICMS', icmsNfeXml(it.icms, base, vIPI, t));
    const pis = pisCofinsXml('PIS', it.pis, base, t);
    const cofins = pisCofinsXml('COFINS', it.cofins, base, t);
    let ibsCbsXml = '';
    let vItem = '';
    if (it.ibsCbs) {
      temIbsCbs = true;
      const c = calcularIbsCbs(it.ibsCbs, {
        vProd, vDesc, vFrete, vSeg, vOutro, vFCP: 0,
        vICMS: t.vICMS - antes.vICMS, vPIS: t.vPIS - antes.vPIS, vCOFINS: t.vCOFINS - antes.vCOFINS,
      }, { ano: anoEmissao, data: dataEmissao }, `itens[${idx}].ibsCbs`);
      ibsCbsXml = c.xml;
      rtc.vBC += c.vBC; rtc.vIBSUF += c.vIBSUF; rtc.vIBSMun += c.vIBSMun; rtc.vIBS += c.vIBS; rtc.vCBS += c.vCBS;
      // VB01-10: vItem = vProd − vDesc + vICMSST + vFrete + vSeg + vOutro + vIPI (+ vIBS + vCBS a partir de 2027).
      const vi = base + (t.vST - antes.vST) + vIPI + (somaTributosNoItem(anoEmissao) ? c.vIBS + c.vCBS : 0);
      rtc.vNFTot += vi;
      vItem = tag('vItem', X(vi));
    }
    const imposto = group('imposto', [vTotTribItem !== undefined ? tag('vTotTrib', X(vTotTribItem)) : '', icms, ipi, pis, cofins, ibsCbsXml]);
    return group('det', [prod, imposto, tag('infAdProd', it.informacoesAdicionais && sanitizeText(it.informacoesAdicionais)), vItem], { nItem: String(idx + 1) });
  });

  if (temIbsCbs && nota.itens.some((it) => !it.ibsCbs)) {
    throw new ValidationError('Informe ibsCbs em todos os itens (ou em nenhum): o total IBSCBSTot exige consistência entre os itens.', ['itens']);
  }
  // W16: vNF = vProd − vDesc − vICMSDeson + vST + vFCPST + vFrete + vSeg + vOutro + vII + vIPI + vIPIDevol + vServ.
  const vNF = t.vProd - t.vDesc + t.vST + t.vFrete + t.vSeg + t.vOutro + t.vIPI;
  const pagamentos = nota.pagamentos?.length ? nota.pagamentos : [{ tipo: 'sem_pagamento', valor: 0 }];
  const pago = pagamentos.reduce((s, p) => s + C(p.valor), 0);
  const troco = pago > vNF ? pago - vNF : 0;
  const R = centavosParaReais;
  const tot: TotaisNfe = {
    vProd: R(t.vProd), vDesc: R(t.vDesc), vFrete: R(t.vFrete), vSeg: R(t.vSeg), vOutro: R(t.vOutro), vBC: R(t.vBC), vICMS: R(t.vICMS),
    vICMSDeson: 0, vPIS: R(t.vPIS), vCOFINS: R(t.vCOFINS), vTotTrib: R(t.vTotTrib), vNF: R(vNF),
    vBCST: R(t.vBCST), vST: R(t.vST), vIPI: R(t.vIPI),
    centavos: { vProd: t.vProd, vDesc: t.vDesc, vNF, troco },
  };
  if (temIbsCbs) tot.ibsCbs = { vBC: R(rtc.vBC), vIBSUF: R(rtc.vIBSUF), vIBSMun: R(rtc.vIBSMun), vIBS: R(rtc.vIBS), vCBS: R(rtc.vCBS), vNFTot: R(rtc.vNFTot) };

  const d = nota.destinatario;
  const idDest = destinoOperacao(uf, d);
  const ind = nota.indicadorPresenca ?? 9;
  const consumidorFinal = nota.consumidorFinal ?? indicadorIE(d) === 9;
  const contingencia = ctx.tpEmis !== 1;
  const ide = group('ide', [
    tag('cUF', cUF), tag('cNF', cNF), tag('natOp', sanitizeText(nota.naturezaOperacao)), tag('mod', 55),
    tag('serie', nota.serie), tag('nNF', numero), tag('dhEmi', dhEmi),
    nota.dataSaidaEntrada ? tag('dhSaiEnt', dhFormat(nota.dataSaidaEntrada, ctx.offsetMinutes)) : '',
    tag('tpNF', nota.tipo === 'entrada' ? 0 : 1), tag('idDest', idDest), tag('cMunFG', e.endereco.codigoMunicipio),
    ind === 5 ? tag('cMunFGIBS', nota.municipioFatoGerador ?? e.endereco.codigoMunicipio) : '',
    tag('tpImp', 1), tag('tpEmis', ctx.tpEmis), tag('cDV', cDV), tag('tpAmb', tpAmb),
    tag('finNFe', FINALIDADE[nota.finalidade ?? 'normal']), tag('indFinal', consumidorFinal ? 1 : 0), tag('indPres', ind),
    nota.intermediador ? tag('indIntermed', 1) : [2, 3, 4, 9].includes(ind) ? tag('indIntermed', 0) : '',
    tag('procEmi', 0), tag('verProc', ctx.verProc ?? nota.versaoSoftware ?? 'zexon-nfe 0.7'),
    contingencia ? tag('dhCont', dhFormat(ctx.dhCont ?? emissao, ctx.offsetMinutes)) : '',
    contingencia ? tag('xJust', sanitizeText(ctx.xJust ?? 'SEFAZ autorizadora indisponivel: emissao em contingencia SVC')) : '',
    ...(nota.referenciadas ?? []).map((ch) => group('NFref', tag('refNFe', fmt.onlyDigits(ch)))),
  ]);

  const z = X(0);
  const total = group('total', group('ICMSTot', [
    tag('vBC', X(t.vBC)), tag('vICMS', X(t.vICMS)), tag('vICMSDeson', z), tag('vFCP', z),
    tag('vBCST', X(t.vBCST)), tag('vST', X(t.vST)), tag('vFCPST', z), tag('vFCPSTRet', z),
    tag('vProd', X(t.vProd)), tag('vFrete', X(t.vFrete)), tag('vSeg', X(t.vSeg)), tag('vDesc', X(t.vDesc)),
    tag('vII', z), tag('vIPI', X(t.vIPI)), tag('vIPIDevol', z), tag('vPIS', X(t.vPIS)),
    tag('vCOFINS', X(t.vCOFINS)), tag('vOutro', X(t.vOutro)), tag('vNF', X(vNF)),
    t.vTotTrib ? tag('vTotTrib', X(t.vTotTrib)) : '',
  ]) + (temIbsCbs ? totalIbsCbsXml(rtc) + tag('vNFTot', X(rtc.vNFTot)) : ''));

  const im = nota.intermediador;
  const infNFe = group(
    'infNFe',
    [
      ide, emitXml(e), destXml(d, ctx.ambiente), ...dets, total, transpXml(nota), cobrXml(nota),
      pagXml(pagamentos, troco),
      im ? group('infIntermed', [tag('CNPJ', fmt.onlyDigits(im.cnpj)), tag('idCadIntTran', sanitizeText(im.identificador))]) : '',
      group('infAdic', [
        tag('infAdFisco', nota.informacoesFisco && sanitizeText(nota.informacoesFisco)),
        tag('infCpl', nota.informacoesComplementares && sanitizeText(nota.informacoesComplementares)),
      ]),
      infRespTecXml(nota.responsavelTecnico, chave),
    ],
    { Id: `NFe${chave}`, versao: '4.00' },
  );
  return { chave, xml: `<NFe xmlns="${NFE_NS}">${infNFe}</NFe>`, totais: tot, emissao, dhEmi, cDV, idDest };
}
