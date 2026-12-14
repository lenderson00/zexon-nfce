// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Lenderson Macedo — licença comercial disponível (ver COPYRIGHT.md).
/**
 * Cliente da NF-e (modelo 55): emissão resiliente (grava antes de enviar, retentativa, consulta em caso de dúvida,
 * `retomar`/`processarPendentes`), contingência SVC (SVC-AN/SVC-RS), consulta, cancelamento, carta de correção,
 * inutilização e DANFE A4.
 */
import type { Ambiente, Certificado, IbsCbsItem, ResponsavelTecnico } from '../types.js';
import type { NotaNfe } from './tipos.js';
import { carregarCertificado, certificadoVencido, type CertificadoCarregado } from '../certificate/index.js';
import { UF_CODIGO, parseChave, validarChave } from '../xml/chave.js';
import { fmt } from '../util/xml.js';
import { assinarXml } from '../xml/sign.js';
import { SoapClient, type TransportOptions } from '../sefaz/soap.js';
import * as S from '../sefaz/services.js';
import {
  CONDICAO_USO_CCE, TIPO_CANCELAMENTO, TIPO_CARTA_CORRECAO, detalheCancelamento, detalheCartaCorrecao, envEvento, montarEvento, montarInutilizacao,
} from '../events/index.js';
import { CSTAT_INDISPONIVEL, CertificateError, LoteEmProcessamentoError, NfceError, SefazError, ValidationError } from '../errors/index.js';
import type { Storage } from '../storage/index.js';
import { RegistroDuplicadoError, SITUACOES_A_RESOLVER, modeloDaNota, SITUACOES_SEM_NUMERO, type RegistroNota, type RegistroNotas } from '../registro/index.js';
import type { Numerador } from '../numerador/index.js';
import { fusoDaUF } from '../client/NfceClient.js';
import { montarNfe, type TotaisNfe, type TpEmisNfe } from './xml.js';
import { validarNotaNfe } from './validacao.js';
import { resolverEndpointsNfe, type EndpointsNfe, type EndpointsNfeOverride, type ServicoNfe } from './endpoints.js';
import { gerarDanfePdf, type DanfeOpcoes } from './danfe.js';

export { CONDICAO_USO_CCE };

export interface NfeClientConfig {
  uf: string;
  ambiente: Ambiente;
  certificado: Certificado;
  /** Onde guardar os XMLs (`FileStorage`, `S3Storage`, `MemoryStorage` ou sua implementação). */
  storage?: Storage;
  /** Registro do estado das notas (`PostgresRegistro`, `FileRegistro`...). Exige `storage`. */
  registro?: RegistroNotas;
  /** Fornece o número quando a nota não informar `numero` (sequência própria do modelo 55). */
  numerador?: Numerador;
  /** Corrige/complementa URLs dos webservices (normal e SVC) por UF. */
  endpoints?: EndpointsNfeOverride;
  transporte?: TransportOptions;
  responsavelTecnico?: ResponsavelTecnico;
  versaoSoftware?: string;
  fusoMinutos?: number;
  /** IBS/CBS aplicado aos itens sem `ibsCbs` (Regime Normal). */
  ibsCbsPadrao?: IbsCbsItem;
  /** Retentativa curta para falhas temporárias. Padrão: 3 tentativas, esperas de 0,5 s e 1,5 s. */
  retentativas?: { tentativas?: number; esperasMs?: number[] };
  /** Envio síncrono (indSinc=1, padrão). Com `false`, envia em lote assíncrono e consulta o recibo. */
  envioSincrono?: boolean;
  /** Consulta do recibo no envio assíncrono. Padrão: 5 tentativas a cada 2 s. */
  consultaRecibo?: { tentativas?: number; esperaMs?: number };
  /**
   * Se true, quando for **certo** que a SEFAZ autorizadora não recebeu a nota (conexão recusada, DNS, TLS, 108/109),
   * `emitir` reemite automaticamente na SVC (tpEmis 6/7) com o mesmo número; a chave original fica `descartada`.
   */
  contingenciaAutomatica?: boolean;
  relogio?: () => Date;
}

export interface OpcoesEmissaoNfe {
  /** Identificador do pedido no seu sistema (idempotência com `registro`). */
  referencia?: string;
  /** Emitir direto na SEFAZ Virtual de Contingência da UF (SVC-AN ou SVC-RS). */
  svc?: boolean;
  /** Justificativa da contingência (xJust, 15 a 256 caracteres). */
  motivoContingencia?: string;
}

/**
 * - pendente: gravada e sem resposta definitiva (falha temporária ou lote em processamento) — conclua com `retomar`
 * - descartada: nunca recebida pela SEFAZ e substituída por uma emissão em SVC com o mesmo número
 */
export type StatusEmissaoNfe = 'autorizada' | 'rejeitada' | 'denegada' | 'pendente' | 'cancelada' | 'descartada';

export interface ResultadoEmissaoNfe {
  status: StatusEmissaoNfe;
  chave: string;
  numero: number;
  serie: number;
  cStat: string;
  xMotivo: string;
  protocolo?: string;
  dataAutorizacao?: string;
  /** NFe assinada. */
  xmlAssinado: string;
  /** nfeProc (NFe + protocolo): XML de distribuição, a enviar ao destinatário. */
  xmlAutorizado?: string;
  totais: { valorNota: number };
  /** Emitida em contingência SVC. */
  contingencia?: 'SVCAN' | 'SVCRS';
  tentativas?: number;
}

export interface ResultadoConsultaNfe {
  chave: string;
  cStat: string;
  xMotivo: string;
  situacao: 'autorizada' | 'cancelada' | 'denegada' | 'inexistente' | 'outra';
  protocolo?: string;
  xmlProtocolo?: string;
  eventos: S.RetornoConsulta['eventos'];
  xml: string;
}

export interface ResultadoEventoNfe {
  sucesso: boolean;
  cStat: string;
  xMotivo: string;
  protocolo?: string;
  xmlProcEvento?: string;
  /** CC-e: número de sequência usado. */
  sequencia?: number;
}

type Base = Pick<ResultadoEmissaoNfe, 'chave' | 'numero' | 'serie' | 'xmlAssinado' | 'totais' | 'contingencia'>;
type NotaNumerada = NotaNfe & { numero: number };

const CSTAT_AUTORIZADA = ['100', '150'];
const CSTAT_DENEGADA = ['110', '301', '302', '303'];
const CSTAT_EVENTO_OK = ['135', '136', '155'];
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const agoraIso = () => new Date().toISOString();
let seqLote = 0;
const idLote = () => String(Date.now() * 1000 + (seqLote++ % 1000)).slice(-15);
const svcDoTpEmis = (tpEmis: number) => (tpEmis === 6 ? 'SVCAN' : tpEmis === 7 ? 'SVCRS' : undefined);

function baseDeXml(chave: string, xml: string): Base {
  const p = parseChave(chave);
  return {
    chave, numero: p.nNF, serie: p.serie, xmlAssinado: xml, contingencia: svcDoTpEmis(p.tpEmis),
    totais: { valorNota: Number(/<ICMSTot>[\s\S]*?<vNF>([\d.]+)<\/vNF>/.exec(xml)?.[1] ?? 0) },
  };
}

export class NfeClient {
  readonly config: NfeClientConfig;
  readonly cert: CertificadoCarregado;
  readonly endpoints: EndpointsNfe;
  private soap: SoapClient;
  private cUF: number;

  constructor(config: NfeClientConfig) {
    const uf = config.uf.toUpperCase();
    this.config = { ...config, uf };
    const cUF = UF_CODIGO[uf];
    if (!cUF) throw new NfceError(`UF inválida: ${config.uf}`);
    this.cUF = cUF;
    this.cert = carregarCertificado(config.certificado);
    if (certificadoVencido(this.cert)) throw new CertificateError(`Certificado fora da validade (${this.cert.validoDe.toISOString()} – ${this.cert.validoAte.toISOString()})`);
    this.endpoints = resolverEndpointsNfe(uf, config.ambiente, config.endpoints);
    this.soap = new SoapClient(this.cert, config.transporte);
    if (config.registro && !config.storage) throw new NfceError('`registro` requer `storage` (onde o XML assinado é guardado).', 'CONFIG');
  }

  get ambiente(): Ambiente { return this.config.ambiente; }
  agora(): Date { return this.config.relogio?.() ?? new Date(); }
  get fuso(): number { return this.config.fusoMinutos ?? fusoDaUF(this.config.uf); }

  /** Serviços da SEFAZ que atende a chave: SVC para tpEmis 6/7, senão o autorizador normal. */
  private servicos(svc: boolean): Record<ServicoNfe, string> {
    return svc ? this.endpoints.svc.servicos : this.endpoints.servicos;
  }

  private chamar(s: ServicoNfe, xml: string, svc = false): Promise<string> {
    const url = this.servicos(svc)[s];
    if (!url) throw new NfceError(`URL do serviço ${s}${svc ? ' (SVC)' : ''} não configurada para ${this.config.uf}`, 'ENDPOINT_AUSENTE');
    return this.soap.chamar(url, s, xml, this.cUF);
  }

  private comPadroes(nota: NotaNfe): NotaNfe {
    const padrao = this.config.ibsCbsPadrao;
    return padrao ? { ...nota, itens: nota.itens.map((it) => (it.ibsCbs ? it : { ...it, ibsCbs: padrao })) } : nota;
  }

  /** Confere a raiz do CNPJ do certificado com a do emitente (rejeição 213). */
  conferirCertificado(cnpjEmitente: string): void {
    const doc = this.cert.documento;
    const cnpj = fmt.onlyDigits(cnpjEmitente);
    if (doc && doc.length === 14 && cnpj.length === 14 && doc.slice(0, 8) !== cnpj.slice(0, 8)) {
      throw new CertificateError(`O certificado digital é do CNPJ ${doc}, que não pertence à empresa emitente ${cnpj} (raiz do CNPJ diferente).`);
    }
  }

  // ───────────────────────── Emissão ─────────────────────────

  /** Monta e assina a NF-e **sem enviar**. */
  preparar(notaOriginal: NotaNfe, opcoes: { svc?: boolean; motivoContingencia?: string; cNF?: string } = {}) {
    const nota = this.comPadroes(notaOriginal);
    validarNotaNfe(nota);
    if (nota.emitente.endereco.uf.toUpperCase() !== this.config.uf) {
      throw new ValidationError(`UF do emitente (${nota.emitente.endereco.uf}) diferente da UF do cliente (${this.config.uf})`, ['emitente.endereco.uf']);
    }
    this.conferirCertificado(nota.emitente.cnpj);
    const agora = this.agora();
    const n: NotaNfe = {
      ...nota, emissao: nota.emissao ?? agora,
      responsavelTecnico: nota.responsavelTecnico ?? this.config.responsavelTecnico, versaoSoftware: nota.versaoSoftware ?? this.config.versaoSoftware,
    };
    const tpEmis: TpEmisNfe = opcoes.svc ? this.endpoints.svc.tpEmis : 1;
    const m = montarNfe(n, { ambiente: this.ambiente, tpEmis, offsetMinutes: this.fuso, cNF: opcoes.cNF, dhCont: agora, xJust: opcoes.motivoContingencia });
    const xmlAssinado = assinarXml(m.xml, 'infNFe', 'NFe', this.cert);
    return { chave: m.chave, xmlAssinado, totais: m.totais as TotaisNfe, dhEmi: m.dhEmi, tpEmis, nota: n };
  }

  /** Aplica padrões, valida e obtém o número (do `numerador`, sequência do modelo 55). */
  async numerar(nota: NotaNfe): Promise<NotaNumerada> {
    const n = this.comPadroes(nota);
    validarNotaNfe(n);
    if (n.numero !== undefined) return n as NotaNumerada;
    if (!this.config.numerador) throw new ValidationError('Informe `numero` na nota ou configure um `numerador` no cliente.', ['numero']);
    const numero = await this.config.numerador.proximo({ cnpj: fmt.onlyDigits(n.emitente.cnpj), ambiente: this.ambiente, modelo: 55, serie: n.serie });
    return { ...n, numero };
  }

  /**
   * Emite a NF-e. A nota é assinada e **gravada antes do envio** (`storage` + `registro`); falhas temporárias são
   * repetidas; em caso de dúvida a chave é consultada antes de qualquer decisão. Sem resposta definitiva, lança um
   * erro `retentavel` com `chave` e a nota fica `pendente` (conclua com `retomar`/`processarPendentes`).
   * Rejeições voltam em `status: 'rejeitada'`.
   */
  async emitir(notaOriginal: NotaNfe, opcoes: OpcoesEmissaoNfe = {}): Promise<ResultadoEmissaoNfe> {
    const reg = this.config.registro;
    const cnpj = fmt.onlyDigits(notaOriginal.emitente.cnpj);
    if (opcoes.referencia && reg) {
      const existente = await reg.buscarPorReferencia(cnpj, this.ambiente, opcoes.referencia);
      if (existente && modeloDaNota(existente) !== 55) {
        throw new ValidationError(`A referência ${opcoes.referencia} já pertence à NFC-e ${existente.chave}.`, ['referencia']);
      }
      if (existente) return this.resultadoDoRegistro(existente);
    }
    const nota = await this.numerar(notaOriginal);
    return this.emitirNumerada(nota, opcoes);
  }

  private async emitirNumerada(nota: NotaNumerada, opcoes: OpcoesEmissaoNfe & { chaveDescartada?: string }): Promise<ResultadoEmissaoNfe> {
    const reg = this.config.registro;
    const p = this.preparar(nota, { svc: opcoes.svc, motivoContingencia: opcoes.motivoContingencia });
    const base: Base = {
      chave: p.chave, numero: nota.numero, serie: nota.serie, xmlAssinado: p.xmlAssinado, totais: { valorNota: p.totais.vNF },
      contingencia: svcDoTpEmis(p.tpEmis),
    };
    try {
      await this.config.storage?.salvar('pendentes', p.chave, p.xmlAssinado);
      const agora = agoraIso();
      await reg?.registrar({
        chave: p.chave, modelo: 55, cnpj: fmt.onlyDigits(nota.emitente.cnpj), uf: this.config.uf, ambiente: this.ambiente, serie: nota.serie,
        numero: nota.numero, tpEmis: p.tpEmis, situacao: 'pendente', valor: p.totais.vNF, emitidaEm: p.dhEmi,
        referencia: opcoes.referencia ?? null, chaveOriginal: opcoes.chaveDescartada ?? null, tentativas: 0, criadaEm: agora, atualizadaEm: agora,
      });
    } catch (e) {
      if (e instanceof RegistroDuplicadoError && opcoes.referencia && reg) {
        const existente = await reg.buscarPorReferencia(fmt.onlyDigits(nota.emitente.cnpj), this.ambiente, opcoes.referencia);
        if (existente) return this.resultadoDoRegistro(existente);
      }
      throw e;
    }
    return this.transmitir(base, { nota, referencia: opcoes.referencia });
  }

  private async transmitir(base: Base, ctx: { nota?: NotaNumerada; referencia?: string; tentativasAnteriores?: number } = {}): Promise<ResultadoEmissaoNfe> {
    const reg = this.config.registro;
    let tentativas = 0;
    let incerto = false;
    try {
      const r = await this.enviarComRetentativa(base, () => { tentativas++; }, (e) => { if (!e.naoRecebido) incerto = true; });
      return await this.finalizar(r, (ctx.tentativasAnteriores ?? 0) + tentativas);
    } catch (e) {
      if (!(e instanceof NfceError && e.retentavel)) {
        if (e instanceof NfceError) e.chave = base.chave;
        throw e;
      }
      if (incerto) {
        try {
          const c = await this.consultar(base.chave);
          if (c.situacao === 'autorizada' && c.xmlProtocolo) {
            return await this.finalizar(await this.resultadoAutorizado(base, c.cStat, c.xMotivo, c.xmlProtocolo), (ctx.tentativasAnteriores ?? 0) + tentativas);
          }
        } catch { /* sem conectividade */ }
      }
      await reg?.atualizar(base.chave, { tentativas: (ctx.tentativasAnteriores ?? 0) + tentativas, ultimoErro: (e as Error).message.slice(0, 500) }).catch(() => {});
      // Certo que a autorizadora não recebeu: reemite na SVC com o mesmo número.
      if (!incerto && ctx.nota && this.config.contingenciaAutomatica && !base.contingencia) {
        await this.descartar(base.chave, 'Nao recebida pela SEFAZ autorizadora (falha antes da conexao); reemitida na SVC com o mesmo numero.');
        return this.emitirNumerada(ctx.nota, {
          referencia: ctx.referencia, svc: true, chaveDescartada: base.chave,
          motivoContingencia: `SEFAZ autorizadora indisponivel: ${(e as Error).message}`.slice(0, 250),
        });
      }
      e.chave = base.chave;
      throw e;
    }
  }

  /** Tira a nota de `pendentes` (guarda em `substituidas`) e a marca `descartada`, liberando número e referência. */
  private async descartar(chave: string, motivo: string): Promise<void> {
    const st = this.config.storage;
    const xml = await st?.ler('pendentes', chave);
    if (xml) await st!.salvar('substituidas', chave, xml);
    await st?.remover('pendentes', chave);
    await this.config.registro?.atualizar(chave, { situacao: 'descartada', referencia: null, xMotivo: motivo });
  }

  private async enviarComRetentativa(base: Base, aoTentar: () => void, aoFalhar: (e: NfceError) => void): Promise<ResultadoEmissaoNfe> {
    const max = Math.max(1, this.config.retentativas?.tentativas ?? 3);
    const esperas = this.config.retentativas?.esperasMs ?? [500, 1500, 4000];
    for (let i = 1; ; i++) {
      aoTentar();
      try {
        return { ...(await this.enviarAssinada(base.xmlAssinado, base)), tentativas: i };
      } catch (e) {
        if (e instanceof NfceError) aoFalhar(e);
        // Lote em processamento não se reenvia: a consulta por chave resolve.
        if (!(e instanceof NfceError && e.retentavel) || e instanceof LoteEmProcessamentoError || i >= max) throw e;
        await espera(esperas[Math.min(i - 1, esperas.length - 1)] ?? 0);
      }
    }
  }

  private async finalizar(r: ResultadoEmissaoNfe, tentativas: number): Promise<ResultadoEmissaoNfe> {
    const st = this.config.storage;
    if (st && r.status !== 'autorizada') await st.salvar('rejeitadas', r.chave, r.xmlAssinado);
    await st?.remover('pendentes', r.chave);
    await this.config.registro?.atualizar(r.chave, {
      situacao: r.status === 'autorizada' ? 'autorizada' : r.status === 'denegada' ? 'denegada' : 'rejeitada',
      cStat: r.cStat, xMotivo: r.xMotivo, protocolo: r.protocolo ?? null, autorizadaEm: r.dataAutorizacao ?? null, tentativas, ultimoErro: null,
    });
    return r;
  }

  /** Resultado de uma nota já registrada; pendentes são concluídas com `retomar`. */
  async resultadoDoRegistro(n: RegistroNota): Promise<ResultadoEmissaoNfe> {
    if (SITUACOES_A_RESOLVER.includes(n.situacao)) return this.retomar(n.chave);
    const st = this.config.storage;
    const tipo = ['autorizada', 'cancelada', 'conflito'].includes(n.situacao) ? 'autorizadas' : n.situacao === 'descartada' ? 'substituidas' : 'rejeitadas';
    const xml = (await st?.ler(tipo, n.chave)) ?? '';
    const assinado = /<NFe[\s\S]*<\/NFe>/.exec(xml)?.[0] ?? xml;
    return {
      ...baseDeXml(n.chave, assinado), status: n.situacao as StatusEmissaoNfe, cStat: n.cStat ?? '', xMotivo: n.xMotivo ?? '',
      protocolo: n.protocolo ?? undefined, dataAutorizacao: n.autorizadaEm ?? undefined, xmlAutorizado: tipo === 'autorizadas' && xml ? xml : undefined,
    };
  }

  /** Conclui uma nota gravada e sem resposta definitiva. Idempotente: consulta antes e só reenvia se a SEFAZ não a conhecer. */
  async retomar(chave: string): Promise<ResultadoEmissaoNfe> {
    const st = this.config.storage;
    if (!st) throw new NfceError('`retomar` requer `storage` configurado.', 'STORAGE_AUSENTE');
    const r0 = await this.config.registro?.buscar(chave);
    if (r0 && !SITUACOES_A_RESOLVER.includes(r0.situacao)) return this.resultadoDoRegistro(r0);
    const xml = await st.ler('pendentes', chave);
    if (!xml) {
      const aut = await st.ler('autorizadas', chave);
      if (aut) return { ...baseDeXml(chave, aut), status: 'autorizada', cStat: '100', xMotivo: 'Autorizado o uso da NF-e', xmlAutorizado: aut };
      throw new NfceError(`XML da nota ${chave} não encontrado no storage.`, 'XML_AUSENTE');
    }
    const base = baseDeXml(chave, xml);
    const anteriores = r0?.tentativas ?? 0;
    try {
      const c = await this.consultar(chave);
      if (c.situacao === 'autorizada' && c.xmlProtocolo) return await this.finalizar(await this.resultadoAutorizado(base, c.cStat, c.xMotivo, c.xmlProtocolo), anteriores);
      if (c.situacao === 'denegada') return await this.finalizar({ ...base, status: 'denegada', cStat: c.cStat, xMotivo: c.xMotivo, protocolo: c.protocolo }, anteriores);
    } catch (e) {
      if (e instanceof NfceError) e.chave = chave;
      throw e;
    }
    return this.transmitir(base, { tentativasAnteriores: anteriores });
  }

  /** Processa as NF-e pendentes (mais antigas primeiro). Nunca lança: cada nota volta com seu status. */
  async processarPendentes(opcoes: { limite?: number; cnpj?: string } = {}): Promise<ResultadoEmissaoNfe[]> {
    const st = this.config.storage;
    if (!st) throw new NfceError('`processarPendentes` requer `storage` configurado.', 'STORAGE_AUSENTE');
    const limite = opcoes.limite ?? 100;
    const daUF = (c: string) => c.startsWith(String(this.cUF)) && c.slice(20, 22) === '55' && (!opcoes.cnpj || c.slice(6, 20) === opcoes.cnpj);
    let chaves: string[];
    if (this.config.registro) {
      chaves = (await this.config.registro.pendentes({ uf: this.config.uf, ambiente: this.ambiente, cnpj: opcoes.cnpj, modelo: 55, limite })).map((n) => n.chave).filter(daUF);
    } else {
      chaves = [];
      for (const c of (await st.listar('pendentes')).filter(daUF)) {
        if (chaves.length >= limite) break;
        const xml = await st.ler('pendentes', c);
        if (xml && /<tpAmb>(\d)<\/tpAmb>/.exec(xml)?.[1] === (this.ambiente === 'producao' ? '1' : '2')) chaves.push(c);
      }
    }
    const out: ResultadoEmissaoNfe[] = [];
    for (const chave of chaves) {
      try {
        out.push(await this.retomar(chave));
      } catch (e) {
        const xml = (await st.ler('pendentes', chave)) ?? '';
        out.push({ ...baseDeXml(chave, xml), status: 'pendente', cStat: (e as SefazError).cStat ?? '', xMotivo: (e as Error).message });
      }
    }
    return out;
  }

  /** Reemite uma NF-e **rejeitada** com a mesma série e número (nova chave). */
  async reemitir(chave: string, notaCorrigida: NotaNfe, opcoes: OpcoesEmissaoNfe = {}): Promise<ResultadoEmissaoNfe> {
    const reg = this.config.registro;
    const r0 = await reg?.buscar(chave);
    if (r0 && !SITUACOES_SEM_NUMERO.includes(r0.situacao)) {
      throw new ValidationError(`Só notas rejeitadas (ou descartadas) podem ser reemitidas com o mesmo número (situação atual: ${r0.situacao}).`, ['chave']);
    }
    const pc = this.dadosChave(chave);
    if (reg) {
      const vivas = (await reg.buscarPorNumero(pc.cnpj, this.ambiente, pc.serie, pc.nNF, 55)).filter((n) => n.chave !== chave && !SITUACOES_SEM_NUMERO.includes(n.situacao));
      if (vivas.length) throw new ValidationError(`O número ${pc.nNF} (série ${pc.serie}) já está ocupado pela nota ${vivas[0]!.chave} (${vivas[0]!.situacao}).`, ['chave']);
    }
    if (!r0) {
      const c = await this.consultar(chave);
      if (c.situacao !== 'inexistente') throw new ValidationError(`A nota ${chave} existe na SEFAZ (${c.situacao}); não pode ser reemitida.`, ['chave']);
    }
    if (fmt.onlyDigits(notaCorrigida.emitente.cnpj) !== pc.cnpj) throw new ValidationError('O CNPJ do emitente difere do da nota original.', ['emitente.cnpj']);
    const referencia = opcoes.referencia ?? r0?.referencia ?? undefined;
    if (r0?.referencia) await reg!.atualizar(chave, { referencia: null });
    return this.emitir({ ...notaCorrigida, serie: pc.serie, numero: pc.nNF }, { ...opcoes, referencia });
  }

  /** Envia uma NF-e já assinada (uma tentativa). Prefira `emitir`/`retomar`, que gravam o estado. */
  async enviarAssinada(xmlAssinado: string, base: Base): Promise<ResultadoEmissaoNfe> {
    const svc = !!base.contingencia;
    const sincrono = this.config.envioSincrono ?? true;
    const ret = S.parseRetEnviNFe(await this.chamar('autorizacao', S.xmlLote(idLote(), [xmlAssinado], sincrono), svc));
    if (CSTAT_INDISPONIVEL.includes(ret.cStat)) throw new SefazError(`SEFAZ indisponível: ${ret.cStat} ${ret.xMotivo}`, ret.cStat, ret.xMotivo, ret);
    let prot = ret.protocolo;
    if (!prot && ret.nRec) {
      const max = this.config.consultaRecibo?.tentativas ?? 5;
      const esperaMs = this.config.consultaRecibo?.esperaMs ?? 2000;
      let ultimo = ret.cStat;
      for (let i = 0; i < max && !prot; i++) {
        if (i > 0 || !sincrono) await espera(esperaMs);
        const r = S.parseRetConsReciNFe(await this.chamar('retAutorizacao', S.xmlConsultaRecibo(this.ambiente, ret.nRec), svc));
        ultimo = r.cStat;
        if (r.protocolo) prot = r.protocolo;
        else if (r.cStat !== '105') return { ...base, status: 'rejeitada', cStat: r.cStat, xMotivo: r.xMotivo };
      }
      if (!prot) throw new LoteEmProcessamentoError(`Lote ${ret.nRec} ainda em processamento na SEFAZ (${ultimo}); conclua com retomar(chave).`, ret.nRec);
    }
    if (!prot) return { ...base, status: 'rejeitada', cStat: ret.cStat, xMotivo: ret.xMotivo };
    if (prot.cStat === '204' || prot.cStat === '539') {
      const c = await this.consultar(base.chave);
      if (c.situacao === 'autorizada' && c.xmlProtocolo) return this.resultadoAutorizado(base, c.cStat, c.xMotivo, c.xmlProtocolo);
    }
    if (CSTAT_AUTORIZADA.includes(prot.cStat)) return this.resultadoAutorizado(base, prot.cStat, prot.xMotivo, prot.xml);
    if (CSTAT_DENEGADA.includes(prot.cStat)) return { ...base, status: 'denegada', cStat: prot.cStat, xMotivo: prot.xMotivo, protocolo: prot.nProt };
    return { ...base, status: 'rejeitada', cStat: prot.cStat, xMotivo: prot.xMotivo };
  }

  private async resultadoAutorizado(base: Base, cStat: string, xMotivo: string, protXml: string): Promise<ResultadoEmissaoNfe> {
    const xmlAutorizado = S.montarNfeProc(base.xmlAssinado, protXml);
    const infProt = S.parseProtocolo(protXml);
    await this.config.storage?.salvar('autorizadas', base.chave, xmlAutorizado);
    return { ...base, status: 'autorizada', cStat, xMotivo, protocolo: infProt?.nProt, dataAutorizacao: infProt?.dhRecbto, xmlAutorizado };
  }

  // ───────────────────────── Consultas ─────────────────────────

  /** Situação do serviço (cStat 107 = em operação). `svc: true` consulta a SVC da UF. */
  async status(opcoes: { svc?: boolean } = {}): Promise<{ online: boolean; cStat: string; xMotivo: string; tempoMedioSegundos?: number; xml: string }> {
    const r = S.parseRetornoSimples(await this.chamar('statusServico', S.xmlStatus(this.ambiente, this.cUF), !!opcoes.svc), 'retConsStatServ');
    return { online: r.cStat === '107', cStat: r.cStat, xMotivo: r.xMotivo, tempoMedioSegundos: r.tMed ? Number(r.tMed) : undefined, xml: r.xml };
  }

  /** Consulta a NF-e pela chave. Notas de SVC (tpEmis 6/7) são consultadas na SVC e, se lá não constarem, na autorizadora. */
  async consultar(chave: string): Promise<ResultadoConsultaNfe> {
    const p = this.dadosChave(chave);
    const svc = p.tpEmis === 6 || p.tpEmis === 7;
    let r = S.parseRetConsSitNFe(await this.chamar('consultaProtocolo', S.xmlConsultaChave(this.ambiente, chave), svc));
    if (svc && r.cStat === '217') r = S.parseRetConsSitNFe(await this.chamar('consultaProtocolo', S.xmlConsultaChave(this.ambiente, chave)));
    const cancelada = r.eventos.some((e) => e.tpEvento === TIPO_CANCELAMENTO && CSTAT_EVENTO_OK.includes(e.cStat)) || ['101', '151', '155'].includes(r.cStat);
    const situacao: ResultadoConsultaNfe['situacao'] = cancelada ? 'cancelada'
      : CSTAT_AUTORIZADA.includes(r.cStat) ? 'autorizada'
      : CSTAT_DENEGADA.includes(r.cStat) ? 'denegada'
      : r.cStat === '217' ? 'inexistente' : 'outra';
    return { chave, cStat: r.cStat, xMotivo: r.xMotivo, situacao, protocolo: r.protocolo?.nProt, xmlProtocolo: r.protocolo?.xml, eventos: r.eventos, xml: r.xml };
  }

  // ───────────────────────── Eventos ─────────────────────────

  private dadosChave(chave: string) {
    if (!validarChave(chave)) throw new ValidationError('Chave de acesso inválida (44 dígitos, DV módulo 11).', ['chave']);
    const p = parseChave(chave);
    if (p.mod !== 55) throw new ValidationError('A chave não é de uma NF-e (modelo 55).', ['chave']);
    return p;
  }

  private async enviarEvento(chave: string, tipo: string, detalhe: string, sequencia = 1): Promise<ResultadoEventoNfe> {
    const { cnpj } = this.dadosChave(chave);
    const ev = montarEvento({ chave, cnpj, ambiente: this.ambiente, tipo, detalhe, sequencia, offsetMinutes: this.fuso, cOrgao: this.cUF, agora: this.agora() });
    const assinado = assinarXml(ev.xml, 'infEvento', 'evento', this.cert);
    const r = S.parseRetEnvEvento(await this.chamar('recepcaoEvento', envEvento(idLote(), [assinado])));
    const sucesso = CSTAT_EVENTO_OK.includes(r.cStat);
    return { sucesso, cStat: r.cStat, xMotivo: r.xMotivo, protocolo: r.nProt, xmlProcEvento: sucesso && r.xmlRetEvento ? S.montarProcEvento(assinado, r.xmlRetEvento) : undefined };
  }

  /** Cancela uma NF-e autorizada (evento 110111; prazo usual de 24 h). */
  async cancelar(p: { chave: string; protocolo: string; justificativa: string }): Promise<ResultadoEventoNfe> {
    const r = await this.enviarEvento(p.chave, TIPO_CANCELAMENTO, detalheCancelamento(p.protocolo, p.justificativa));
    if (r.sucesso) {
      if (r.xmlProcEvento) await this.config.storage?.salvar('cancelamentos', p.chave, r.xmlProcEvento);
      await this.config.registro?.atualizar(p.chave, {
        situacao: 'cancelada', protocoloCancelamento: r.protocolo ?? null, canceladaEm: this.agora().toISOString(), cStat: r.cStat, xMotivo: r.xMotivo,
      }).catch((e) => { if ((e as NfceError).code !== 'REGISTRO_AUSENTE') throw e; });
    }
    return r;
  }

  /**
   * Carta de Correção (evento 110110). Cada CC-e substitui as anteriores: envie o texto completo de todas as correções.
   * Sem `sequencia`, usa a próxima após as CC-e guardadas no `storage` (até 20 por nota).
   */
  async cartaCorrecao(p: { chave: string; correcao: string; sequencia?: number }): Promise<ResultadoEventoNfe> {
    this.dadosChave(p.chave);
    const st = this.config.storage;
    let seq = p.sequencia;
    if (seq === undefined) {
      const ja = st ? (await st.listar('correcoes')).filter((n) => n.startsWith(`${p.chave}-`)).map((n) => Number(n.slice(45))) : [];
      seq = (ja.length ? Math.max(...ja) : 0) + 1;
    }
    if (!Number.isInteger(seq) || seq < 1 || seq > 20) throw new ValidationError('Sequência da carta de correção deve estar entre 1 e 20.', ['sequencia']);
    const r = await this.enviarEvento(p.chave, TIPO_CARTA_CORRECAO, detalheCartaCorrecao(p.correcao), seq);
    if (r.sucesso && r.xmlProcEvento) await st?.salvar('correcoes', `${p.chave}-${fmt.pad(seq, 2)}`, r.xmlProcEvento);
    return { ...r, sequencia: seq };
  }

  /** Inutiliza uma faixa de numeração da NF-e (modelo 55). */
  async inutilizar(p: { serie: number; numeroInicial: number; numeroFinal?: number; justificativa: string; cnpj?: string; ano?: number }): Promise<{ sucesso: boolean; cStat: string; xMotivo: string; protocolo?: string; xml: string }> {
    const cnpj = p.cnpj ?? this.cert.documento;
    if (!cnpj || cnpj.length !== 14) throw new ValidationError('Informe `cnpj` do emitente (não foi possível obter do certificado).', ['cnpj']);
    this.conferirCertificado(cnpj);
    const ano = p.ano ?? new Date(this.agora().getTime() + this.fuso * 60000).getUTCFullYear();
    const fim = p.numeroFinal ?? p.numeroInicial;
    const inut = montarInutilizacao({ ambiente: this.ambiente, cUF: this.cUF, cnpj, ano, serie: p.serie, numeroInicial: p.numeroInicial, numeroFinal: fim, justificativa: p.justificativa, modelo: 55 });
    const assinado = assinarXml(inut.xml, 'infInut', 'inutNFe', this.cert);
    const r = S.parseRetInutNFe(await this.chamar('inutilizacao', assinado));
    const sucesso = r.cStat === '102';
    if (sucesso) {
      await this.config.storage?.salvar('inutilizacoes', inut.id, S.montarProcInut(assinado, r.xml));
      await this.config.registro?.registrarInutilizacao({ cnpj: fmt.onlyDigits(cnpj), modelo: 55, ambiente: this.ambiente, serie: p.serie, inicio: p.numeroInicial, fim, protocolo: r.nProt ?? null });
    }
    return { sucesso, cStat: r.cStat, xMotivo: r.xMotivo, protocolo: r.nProt, xml: r.xml };
  }

  // ───────────────────────── DANFE ─────────────────────────

  /** DANFE A4 retrato em PDF, a partir do nfeProc (autorizada) ou da NFe assinada. */
  async danfePdf(xml: string, opcoes?: DanfeOpcoes): Promise<Buffer> { return gerarDanfePdf(xml, opcoes); }
}
