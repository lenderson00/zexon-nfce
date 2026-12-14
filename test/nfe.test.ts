import { describe, expect, it, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { NfeClient } from '../src/nfe/NfeClient.js';
import { NfceClient } from '../src/client/NfceClient.js';
import { montarNfe } from '../src/nfe/xml.js';
import { validarNotaNfe } from '../src/nfe/validacao.js';
import { extrairDadosDanfe } from '../src/nfe/danfe.js';
import { resolverEndpointsNfe } from '../src/nfe/endpoints.js';
import { modulosCode128C, PADROES_CODE128 } from '../src/util/code128.js';
import { assinarXml } from '../src/xml/sign.js';
import { carregarCertificado } from '../src/certificate/index.js';
import { parseChave, validarChave } from '../src/xml/chave.js';
import { MemoryStorage } from '../src/storage/index.js';
import { MemoryRegistro } from '../src/registro/index.js';
import { MemoryNumerador } from '../src/numerador/index.js';
import { PostgresRegistro, criarTabelas } from '../src/postgres/index.js';
import { LoteEmProcessamentoError, TransportError, ValidationError } from '../src/errors/index.js';
import { gerarPfxTeste, notaExemplo } from './helpers.js';
import { notaNfeExemplo } from './nfe-helpers.js';
import type { NotaNfe } from '../src/nfe/tipos.js';

const SCHEMAS = resolve(__dirname, '../schemas');
function xsd(xml: string, arquivo: string): string {
  const f = join(mkdtempSync(join(tmpdir(), 'nfe-')), 'doc.xml');
  writeFileSync(f, xml);
  try {
    execFileSync('xmllint', ['--noout', '--schema', join(SCHEMAS, arquivo), f], { stdio: 'pipe' });
    return 'ok';
  } catch (e) {
    return String((e as { stderr?: Buffer }).stderr ?? e);
  }
}

let pfx: { pfx: Buffer; senha: string };
beforeAll(() => { pfx = gerarPfxTeste(); });

const ctx = { ambiente: 'homologacao' as const, tpEmis: 1 as const, offsetMinutes: -180 };
const regimeNormal = (over: Partial<NotaNfe> = {}): NotaNfe => {
  const n = notaNfeExemplo();
  return {
    ...n,
    emitente: { ...n.emitente, regimeTributario: 3 },
    itens: [{
      codigo: 'X1', descricao: 'MAQUINA INDUSTRIAL', ncm: '84212300', cfop: '5401', unidade: 'UN', quantidade: 1, valorUnitario: 1000,
      icms: { cst: '10', origem: 0, aliquota: 18, st: { mva: 50, aliquota: 18 } },
      ipi: { cst: '50', aliquota: 10 },
      pis: { cst: '01', aliquota: 1.65 }, cofins: { cst: '01', aliquota: 7.6 },
      ibsCbs: { cClassTrib: '000001' },
    }],
    cobranca: undefined,
    pagamentos: [{ tipo: 'boleto', valor: 1170, aPrazo: true }],
    ...over,
  };
};

describe('NF-e: XML', () => {
  it('gera NF-e modelo 55 válida no XSD (Simples, ST, transporte, cobrança)', () => {
    const m = montarNfe(notaNfeExemplo(), ctx);
    const p = parseChave(m.chave);
    expect(p.mod).toBe(55);
    expect(validarChave(m.chave)).toBe(true);
    expect(m.xml).toContain('<mod>55</mod>');
    expect(m.xml).toContain('<tpImp>1</tpImp>');
    expect(m.xml).toContain('<idDest>1</idDest>');
    expect(m.xml).toContain('<indIntermed>0</indIntermed>');
    expect(m.xml).toContain('<xNome>NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL</xNome>');
    expect(m.xml).toContain('<xPed>PC-123</xPed><nItemPed>1</nItemPed>');
    expect(m.xml).not.toContain('infNFeSupl');
    // ST: base 100 × 1,40 = 140; 18% = 25,20 − ICMS próprio 18,00 = 7,20
    expect(m.totais).toMatchObject({ vProd: 225, vBCST: 140, vST: 7.2, vNF: 232.2 });
    const assinado = assinarXml(m.xml, 'infNFe', 'NFe', carregarCertificado(pfx));
    expect(xsd(assinado, 'NFe/nfe_v4.00.xsd')).toBe('ok');
  });

  it('regime normal: ICMS 10 + IPI + PIS/COFINS + IBS/CBS', () => {
    const m = montarNfe(regimeNormal(), ctx);
    // IPI 100; ICMS 180; ST: (1000 + 100) × 1,5 = 1650 × 18% = 297 − 180 = 117; vNF = 1000 + 100 + 117
    expect(m.totais).toMatchObject({ vIPI: 100, vICMS: 180, vBCST: 1650, vST: 117, vNF: 1217 });
    expect(m.xml).toContain('<IPITrib><CST>50</CST><vBC>1000.00</vBC><pIPI>10.0000</pIPI><vIPI>100.00</vIPI></IPITrib>');
    expect(m.xml).toContain('<vItem>1217.00</vItem>');
    const assinado = assinarXml(m.xml, 'infNFe', 'NFe', carregarCertificado(pfx));
    expect(xsd(assinado, 'NFe/nfe_v4.00.xsd')).toBe('ok');
  });

  it('devolução de entrada interestadual com nota referenciada e sem pagamento', () => {
    const ref = montarNfe(notaNfeExemplo(), ctx).chave;
    const base = notaNfeExemplo();
    const n: NotaNfe = {
      ...base, naturezaOperacao: 'DEVOLUCAO DE VENDA', tipo: 'entrada', finalidade: 'devolucao', referenciadas: [ref],
      destinatario: { ...base.destinatario, inscricaoEstadual: '0623079040081', endereco: { ...base.destinatario.endereco, uf: 'MG', codigoMunicipio: 3106200, municipio: 'BELO HORIZONTE', cep: '30110000' } },
      itens: [{ ...base.itens[0]!, cfop: '2202' }], pagamentos: undefined, cobranca: undefined,
    };
    validarNotaNfe(n);
    const m = montarNfe(n, ctx);
    expect(m.idDest).toBe(2);
    expect(m.xml).toContain('<tpNF>0</tpNF>');
    expect(m.xml).toContain('<finNFe>4</finNFe>');
    expect(m.xml).toContain(`<NFref><refNFe>${ref}</refNFe></NFref>`);
    expect(m.xml).toContain('<detPag><tPag>90</tPag><vPag>0.00</vPag></detPag>');
    expect(xsd(assinarXml(m.xml, 'infNFe', 'NFe', carregarCertificado(pfx)), 'NFe/nfe_v4.00.xsd')).toBe('ok');
  });

  it('exportação: destinatário estrangeiro (idDest 3)', () => {
    const base = notaNfeExemplo();
    const n: NotaNfe = {
      ...base, naturezaOperacao: 'VENDA PARA O EXTERIOR', consumidorFinal: true,
      destinatario: { idEstrangeiro: 'AR123456', nome: 'IMPORTADOR SA', endereco: { logradouro: 'CALLE 1', numero: '10', bairro: 'CENTRO', codigoMunicipio: 9999999, municipio: 'EXTERIOR', uf: 'EX', codigoPais: 639, pais: 'ARGENTINA' } },
      itens: [{ ...base.itens[0]!, cfop: '7101' }], cobranca: undefined, pagamentos: [{ tipo: 'transferencia', valor: 125 }],
    };
    validarNotaNfe(n);
    const m = montarNfe(n, ctx);
    expect(m.idDest).toBe(3);
    expect(m.xml).toContain('<UF>EX</UF><cPais>639</cPais><xPais>ARGENTINA</xPais>');
    expect(xsd(assinarXml(m.xml, 'infNFe', 'NFe', carregarCertificado(pfx)), 'NFe/nfe_v4.00.xsd')).toBe('ok');
  });

  it('validação aponta todos os problemas', () => {
    const base = notaNfeExemplo();
    const n: NotaNfe = {
      ...base, finalidade: 'devolucao', pagamentos: [{ tipo: 'dinheiro', valor: 1 }],
      destinatario: { ...base.destinatario, inscricaoEstadual: undefined, indicadorIE: 1, endereco: { ...base.destinatario.endereco, uf: 'RJ' } },
    };
    try {
      validarNotaNfe(n);
      expect.unreachable();
    } catch (e) {
      const campos = (e as ValidationError).campos;
      expect(campos).toEqual(expect.arrayContaining(['destinatario.inscricaoEstadual', 'referenciadas', 'itens[0].cfop', 'pagamentos']));
    }
    expect(() => validarNotaNfe({ ...notaNfeExemplo(), pagamentos: [{ tipo: 'boleto', valor: 100 }] })).toThrow(/menor que o total/);
    expect(() => validarNotaNfe(regimeNormal({ itens: regimeNormal().itens.map((i) => ({ ...i, ibsCbs: undefined })) }))).toThrow(/ibsCbs/);
  });

  it('Code 128-C: padrões com 11 módulos e chave com 44 dígitos', () => {
    expect(PADROES_CODE128.slice(0, 106).every((p) => p.split('').reduce((a, b) => a + Number(b), 0) === 11)).toBe(true);
    expect(new Set(PADROES_CODE128).size).toBe(107);
    // start + 22 pares + checksum + stop: 25 símbolos de 11 módulos + stop de 13
    expect(modulosCode128C('3'.repeat(44)).reduce((a, b) => a + b, 0)).toBe(24 * 11 + 13);
  });

  it('endpoints: autorizador próprio, SVRS e SVC', () => {
    expect(resolverEndpointsNfe('SP', 'producao').servicos.autorizacao).toBe('https://nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx');
    expect(resolverEndpointsNfe('SP', 'homologacao').svc).toMatchObject({ tipo: 'SVCAN', tpEmis: 6 });
    expect(resolverEndpointsNfe('PR', 'homologacao').svc).toMatchObject({ tipo: 'SVCRS', tpEmis: 7 });
    expect(resolverEndpointsNfe('PA', 'producao').autorizador).toBe('SVRS');
    for (const uf of ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO']) {
      for (const a of ['producao', 'homologacao'] as const) {
        const e = resolverEndpointsNfe(uf, a);
        expect(Object.values(e.servicos).every((u) => u.startsWith('https://')), `${uf} ${a}`).toBe(true);
        expect(Object.values(e.svc.servicos).every((u) => u.startsWith('https://')), `${uf} ${a} svc`).toBe(true);
      }
    }
  });
});

// ───────────────────── SEFAZ simulada ─────────────────────

const NS = 'xmlns="http://www.portalfiscal.inf.br/nfe"';
const soap = (inner: string) => `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg xmlns="x">${inner}</nfeResultMsg></soap:Body></soap:Envelope>`;
const pick = (s: string, t: string) => new RegExp(`<${t}>([^<]*)</${t}>`).exec(s)?.[1] ?? '';
const prot = (chave: string, cStat = '100') =>
  `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>SP_NFE</verAplic><chNFe>${chave}</chNFe><dhRecbto>2026-11-20T10:00:05-03:00</dhRecbto>${cStat === '100' ? '<nProt>135260000000001</nProt>' : ''}<digVal>abc=</digVal><cStat>${cStat}</cStat><xMotivo>${cStat === '100' ? 'Autorizado o uso da NF-e' : 'Rejeicao: teste'}</xMotivo></infProt></protNFe>`;

function sefazNfe(o: { recusada?: (url: string) => boolean; assincrono?: number; cStatProt?: string } = {}) {
  const calls: Array<{ url: string; body: string }> = [];
  const autorizadas = new Set<string>();
  const lotes = new Map<string, { chave: string; consultas: number }>();
  let rec = 0;
  const fetchImpl = async (url: string, envelope: string) => {
    calls.push({ url, body: envelope });
    const u = url.toLowerCase();
    if (o.recusada?.(url)) throw new TransportError('connect ECONNREFUSED', undefined, { naoRecebido: true });
    if (u.includes('retautorizacao')) {
      const l = lotes.get(pick(envelope, 'nRec'))!;
      if (l.consultas++ < (o.assincrono ?? 0)) return soap(`<retConsReciNFe versao="4.00" ${NS}><tpAmb>2</tpAmb><verAplic>X</verAplic><nRec>1</nRec><cStat>105</cStat><xMotivo>Lote em processamento</xMotivo><cUF>35</cUF></retConsReciNFe>`);
      autorizadas.add(l.chave);
      return soap(`<retConsReciNFe versao="4.00" ${NS}><tpAmb>2</tpAmb><verAplic>X</verAplic><nRec>1</nRec><cStat>104</cStat><xMotivo>Lote processado</xMotivo><cUF>35</cUF>${prot(l.chave)}</retConsReciNFe>`);
    }
    if (u.includes('autorizacao4')) {
      const chave = /Id="NFe(\d{44})"/.exec(envelope)![1]!;
      if (o.assincrono !== undefined) {
        const nRec = String(++rec).padStart(15, '0');
        lotes.set(nRec, { chave, consultas: 0 });
        return soap(`<retEnviNFe versao="4.00" ${NS}><tpAmb>2</tpAmb><verAplic>X</verAplic><cStat>103</cStat><xMotivo>Lote recebido com sucesso</xMotivo><cUF>35</cUF><dhRecbto>2026-11-20T10:00:05-03:00</dhRecbto><infRec><nRec>${nRec}</nRec><tMed>1</tMed></infRec></retEnviNFe>`);
      }
      const cs = o.cStatProt ?? '100';
      if (cs === '100') autorizadas.add(chave);
      return soap(`<retEnviNFe versao="4.00" ${NS}><tpAmb>2</tpAmb><verAplic>X</verAplic><cStat>104</cStat><xMotivo>Lote processado</xMotivo><cUF>35</cUF><dhRecbto>2026-11-20T10:00:05-03:00</dhRecbto>${prot(chave, cs)}</retEnviNFe>`);
    }
    if (u.includes('statusservico')) return soap(`<retConsStatServ versao="4.00" ${NS}><tpAmb>2</tpAmb><verAplic>X</verAplic><cStat>107</cStat><xMotivo>Servico em Operacao</xMotivo><cUF>35</cUF><dhRecbto>2026-11-20T10:00:05-03:00</dhRecbto><tMed>1</tMed></retConsStatServ>`);
    if (u.includes('consultaprotocolo')) {
      const chave = pick(envelope, 'chNFe');
      if (!autorizadas.has(chave)) return soap(`<retConsSitNFe versao="4.00" ${NS}><tpAmb>2</tpAmb><verAplic>X</verAplic><cStat>217</cStat><xMotivo>Rejeicao: NF-e nao consta na base</xMotivo><cUF>35</cUF><dhRecbto>2026-11-20T10:00:05-03:00</dhRecbto><chNFe>${chave}</chNFe></retConsSitNFe>`);
      return soap(`<retConsSitNFe versao="4.00" ${NS}><tpAmb>2</tpAmb><verAplic>X</verAplic><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo><cUF>35</cUF><dhRecbto>2026-11-20T10:00:05-03:00</dhRecbto><chNFe>${chave}</chNFe>${prot(chave)}</retConsSitNFe>`);
    }
    if (u.includes('recepcaoevento')) {
      const chave = pick(envelope, 'chNFe');
      return soap(`<retEnvEvento versao="1.00" ${NS}><idLote>1</idLote><tpAmb>2</tpAmb><verAplic>X</verAplic><cOrgao>35</cOrgao><cStat>128</cStat><xMotivo>Lote de Evento Processado</xMotivo><retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><verAplic>X</verAplic><cOrgao>35</cOrgao><cStat>135</cStat><xMotivo>Evento registrado e vinculado a NF-e</xMotivo><chNFe>${chave}</chNFe><tpEvento>${pick(envelope, 'tpEvento')}</tpEvento><nSeqEvento>${pick(envelope, 'nSeqEvento')}</nSeqEvento><dhRegEvento>2026-11-20T10:00:00-03:00</dhRegEvento><nProt>135260000000099</nProt></infEvento></retEvento></retEnvEvento>`);
    }
    if (u.includes('inutilizacao')) {
      return soap(`<retInutNFe versao="4.00" ${NS}><infInut><tpAmb>2</tpAmb><verAplic>X</verAplic><cStat>102</cStat><xMotivo>Inutilizacao de numero homologado</xMotivo><cUF>35</cUF><dhRecbto>2026-11-20T10:00:00-03:00</dhRecbto><nProt>135260000000777</nProt></infInut></retInutNFe>`);
    }
    throw new Error('serviço inesperado ' + url);
  };
  return { fetchImpl, calls, autorizadas };
}

const cliente = (fake: ReturnType<typeof sefazNfe>, extra: Record<string, unknown> = {}) =>
  new NfeClient({
    uf: 'SP', ambiente: 'homologacao', certificado: pfx, storage: new MemoryStorage(), transporte: { fetchImpl: fake.fetchImpl },
    retentativas: { esperasMs: [0] }, consultaRecibo: { esperaMs: 0 }, ...extra,
  });

describe('NfeClient', () => {
  it('emite, consulta, gera procNFe válido e DANFE', async () => {
    const fake = sefazNfe();
    const c = cliente(fake);
    expect((await c.status()).online).toBe(true);
    const r = await c.emitir(notaNfeExemplo());
    expect(r.status).toBe('autorizada');
    expect(r.protocolo).toBe('135260000000001');
    expect(r.totais.valorNota).toBe(232.2);
    expect(fake.calls[1]!.url).toBe('https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx');
    expect(fake.calls[1]!.body).toContain('<indSinc>1</indSinc>');
    expect(xsd(r.xmlAutorizado!, 'NFe/procNFe_v4.00.xsd')).toBe('ok');
    expect((await c.consultar(r.chave)).situacao).toBe('autorizada');
    const pdf = await c.danfePdf(r.xmlAutorizado!);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const d = extrairDadosDanfe(r.xmlAutorizado!);
    expect(d).toMatchObject({ numero: '1', serie: '1', protocolo: '135260000000001', tpNF: '1' });
    expect(d.duplicatas).toHaveLength(2);
    expect(d.totais.vNF).toBe('232,20');
    await expect(c.danfePdf(r.xmlAssinado.replace('<mod>55</mod>', '<mod>65</mod>'))).rejects.toThrow(/modelo 55/);
  });

  it('rejeição volta como status, sem lançar', async () => {
    const r = await cliente(sefazNfe({ cStatProt: '539' })).emitir(notaNfeExemplo());
    expect(r.status).toBe('rejeitada');
    expect(r.cStat).toBe('539');
  });

  it('envio assíncrono: consulta o recibo até processar', async () => {
    const fake = sefazNfe({ assincrono: 2 });
    const r = await cliente(fake, { envioSincrono: false }).emitir(notaNfeExemplo());
    expect(r.status).toBe('autorizada');
    expect(fake.calls[0]!.body).toContain('<indSinc>0</indSinc>');
    expect(fake.calls.filter((x) => x.url.includes('retautorizacao'))).toHaveLength(3);
  });

  it('lote ainda em processamento: fica pendente e retomar conclui', async () => {
    const fake = sefazNfe({ assincrono: 99 });
    const registro = new MemoryRegistro();
    const c = cliente(fake, { envioSincrono: false, consultaRecibo: { tentativas: 2, esperaMs: 0 }, registro });
    const e = await c.emitir(notaNfeExemplo()).catch((x) => x);
    expect(e).toBeInstanceOf(LoteEmProcessamentoError);
    expect(e.chave).toHaveLength(44);
    expect((await registro.buscar(e.chave))!.situacao).toBe('pendente');
    // reenvio não é feito: só uma autorização
    expect(fake.calls.filter((x) => x.url.endsWith('nfeautorizacao4.asmx'))).toHaveLength(1);
    fake.autorizadas.add(e.chave); // a SEFAZ terminou de processar
    const out = await c.processarPendentes();
    expect(out.map((x) => x.status)).toEqual(['autorizada']);
    expect((await registro.buscar(e.chave))!.situacao).toBe('autorizada');
  });

  it('contingência automática na SVC quando a autorizadora certamente não recebeu', async () => {
    const fake = sefazNfe({ recusada: (u) => u.includes('nfe.fazenda.sp.gov.br') });
    const registro = new MemoryRegistro();
    const c = cliente(fake, { contingenciaAutomatica: true, registro });
    const r = await c.emitir(notaNfeExemplo(), { referencia: 'PED-1', motivoContingencia: 'teste' });
    expect(r.status).toBe('autorizada');
    expect(r.contingencia).toBe('SVCAN');
    expect(parseChave(r.chave).tpEmis).toBe(6);
    expect(r.numero).toBe(1);
    expect(r.xmlAssinado).toContain('<tpEmis>6</tpEmis>');
    expect(r.xmlAssinado).toMatch(/<dhCont>[^<]+<\/dhCont><xJust>SEFAZ autorizadora indisponivel/);
    expect(fake.calls.some((x) => x.url.startsWith('https://hom.sefazvirtual.fazenda.gov.br/NFeAutorizacao4'))).toBe(true);
    const notas = registro.todas();
    expect(notas.map((n) => n.situacao).sort()).toEqual(['autorizada', 'descartada']);
    expect((await registro.buscarPorReferencia('11222333000181', 'homologacao', 'PED-1'))!.chave).toBe(r.chave);
    // idempotência: mesma referência devolve a mesma nota
    expect((await c.emitir(notaNfeExemplo(), { referencia: 'PED-1' })).chave).toBe(r.chave);
    const danfe = extrairDadosDanfe(r.xmlAutorizado!);
    expect(danfe.tpEmis).toBe('6');
  });

  it('cancelamento, carta de correção (XSD) e inutilização modelo 55', async () => {
    const fake = sefazNfe();
    const registro = new MemoryRegistro();
    const c = cliente(fake, { registro });
    const r = await c.emitir(notaNfeExemplo());
    const cce1 = await c.cartaCorrecao({ chave: r.chave, correcao: 'Corrigir o endereco de entrega para Rua das Flores, 10' });
    expect(cce1).toMatchObject({ sucesso: true, sequencia: 1 });
    const enviado = fake.calls[fake.calls.length - 1]!.body;
    const envEvento = /<envEvento[\s\S]*<\/envEvento>/.exec(enviado)![0];
    expect(xsd(envEvento, 'CCe/envCCe_v1.00.xsd')).toBe('ok');
    const cce2 = await c.cartaCorrecao({ chave: r.chave, correcao: 'Corrigir o endereco de entrega para Rua das Flores, 12' });
    expect(cce2.sequencia).toBe(2);
    expect(await c.config.storage!.listar('correcoes')).toEqual([`${r.chave}-01`, `${r.chave}-02`]);
    await expect(c.cartaCorrecao({ chave: r.chave, correcao: 'curta' })).rejects.toThrow(/15 e 1000/);

    const canc = await c.cancelar({ chave: r.chave, protocolo: r.protocolo!, justificativa: 'Cancelamento por erro na emissao' });
    expect(canc.sucesso).toBe(true);
    expect((await registro.buscar(r.chave))!.situacao).toBe('cancelada');

    const inut = await c.inutilizar({ serie: 1, numeroInicial: 5, numeroFinal: 7, justificativa: 'Numeracao pulada por falha do sistema' });
    expect(inut.sucesso).toBe(true);
    const corpo = fake.calls[fake.calls.length - 1]!.body;
    expect(corpo).toContain('<mod>55</mod>');
    expect(corpo).toMatch(/Id="ID35\d{2}1122233300018155001000000005000000007"/);
    expect(await registro.buracos({ cnpj: '11222333000181', ambiente: 'homologacao', serie: 1, ate: 7, modelo: 55 })).toEqual([2, 3, 4]);
    // a NFC-e (modelo 65) tem a sua própria numeração
    expect(await registro.buracos({ cnpj: '11222333000181', ambiente: 'homologacao', serie: 1, ate: 2 })).toEqual([1, 2]);
    await expect(c.cancelar({ chave: '3526111122233300018165001000000001112345678' + '0', protocolo: '1', justificativa: 'Cancelamento por erro na emissao' }))
      .rejects.toThrow();
  });

  it('numeração por modelo: NF-e e NFC-e com a mesma série e número convivem', async () => {
    const registro = new MemoryRegistro();
    const numerador = new MemoryNumerador();
    const storage = new MemoryStorage();
    const fake = sefazNfe();
    const nfe = cliente(fake, { registro, numerador, storage });
    const r55 = await nfe.emitir({ ...notaNfeExemplo(), numero: undefined });
    expect(r55.numero).toBe(1);
    const nfce = new NfceClient({
      uf: 'SP', ambiente: 'homologacao', certificado: pfx, csc: { id: 1, codigo: 'CSC-DE-TESTE-0123456789' }, storage, registro, numerador,
      transporte: { fetchImpl: fake.fetchImpl }, retentativas: { esperasMs: [0] },
    });
    const r65 = await nfce.emitir({ ...notaExemplo(), numero: undefined });
    expect(r65.numero).toBe(1);
    expect(r65.status).toBe('autorizada');
    await nfce.emitir({ ...notaExemplo(), numero: undefined }, { referencia: 'VENDA-9' });
    await expect(nfe.emitir(notaNfeExemplo(), { referencia: 'VENDA-9' })).rejects.toThrow(/já pertence à NFC-e/);
    expect(registro.todas().map((n) => n.modelo).sort()).toEqual([55, 65, 65]);
  });

  it('pendências: cada cliente só processa o seu modelo', async () => {
    const storage = new MemoryStorage();
    const down = sefazNfe({ recusada: () => true });
    const nfe = cliente(down, { storage });
    await expect(nfe.emitir(notaNfeExemplo())).rejects.toBeInstanceOf(TransportError);
    expect(await storage.listar('pendentes')).toHaveLength(1);
    const nfce = new NfceClient({
      uf: 'SP', ambiente: 'homologacao', certificado: pfx, csc: { id: 1, codigo: 'CSC-DE-TESTE-0123456789' }, storage,
      transporte: { fetchImpl: sefazNfe().fetchImpl }, retentativas: { esperasMs: [0] },
    });
    expect(await nfce.processarPendentes()).toEqual([]);
    const up = cliente(sefazNfe(), { storage });
    expect((await up.processarPendentes()).map((x) => x.status)).toEqual(['autorizada']);
    expect(await storage.listar('pendentes')).toEqual([]);
  });

  it('UF e certificado conferidos', async () => {
    const c = cliente(sefazNfe());
    const n = notaNfeExemplo();
    const rj = { ...n.emitente.endereco, uf: 'RJ' as const, codigoMunicipio: 3304557, municipio: 'RIO DE JANEIRO' };
    expect(() => c.preparar({ ...n, emitente: { ...n.emitente, endereco: rj }, destinatario: { ...n.destinatario, endereco: { ...n.destinatario.endereco, ...rj } } }))
      .toThrow(/UF do emitente/);
    expect(() => c.preparar({ ...n, emitente: { ...n.emitente, cnpj: '11444777000161' } })).toThrow(/certificado digital/);
  });
});

describe('PostgresRegistro com NF-e', () => {
  it('migração idempotente e unicidade por modelo', async () => {
    const db = new PGlite();
    await criarTabelas(db);
    await criarTabelas(db);
    const reg = new PostgresRegistro(db);
    const agora = new Date().toISOString();
    const base = { cnpj: '11222333000181', uf: 'SP', ambiente: 'homologacao' as const, serie: 1, numero: 1, tpEmis: 1 as const, situacao: 'autorizada' as const, valor: 10, emitidaEm: agora, tentativas: 0, criadaEm: agora, atualizadaEm: agora };
    const k55 = montarNfe(notaNfeExemplo(), ctx).chave;
    const k65 = '35261111222333000181650010000000011123456780';
    await reg.registrar({ ...base, chave: k55 });
    await reg.registrar({ ...base, chave: k65 });
    expect((await reg.buscar(k55))!.modelo).toBe(55);
    expect((await reg.buscarPorNumero('11222333000181', 'homologacao', 1, 1, 55)).map((n) => n.chave)).toEqual([k55]);
    expect((await reg.buscarPorNumero('11222333000181', 'homologacao', 1, 1)).map((n) => n.chave)).toEqual([k65]);
    const k55b = k55.slice(0, 35) + '99999999';
    await expect(reg.registrar({ ...base, chave: k55b + '0' })).rejects.toThrow(/já registrada/);
    await reg.registrarInutilizacao({ cnpj: base.cnpj, ambiente: 'homologacao', serie: 1, inicio: 2, fim: 2, modelo: 55 });
    await reg.registrarInutilizacao({ cnpj: base.cnpj, ambiente: 'homologacao', serie: 1, inicio: 2, fim: 3 });
    expect(await reg.buracos({ cnpj: base.cnpj, ambiente: 'homologacao', serie: 1, ate: 4, modelo: 55 })).toEqual([3, 4]);
    expect(await reg.buracos({ cnpj: base.cnpj, ambiente: 'homologacao', serie: 1, ate: 4 })).toEqual([4]);
    expect((await reg.pendentes({ modelo: 55 }))).toEqual([]);
  });
});
