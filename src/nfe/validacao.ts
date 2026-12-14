// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Lenderson Macedo — licença comercial disponível (ver COPYRIGHT.md).
import type { NotaNfe } from './tipos.js';
import { TPAG } from '../types.js';
import { ValidationError } from '../errors/index.js';
import { fmt } from '../util/xml.js';
import { centavosParaXml, reaisParaCentavos, valorDoItem } from '../util/dinheiro.js';
import { cnpjValido, cpfValido, gtinValido } from '../validation/index.js';
import { validarChave } from '../xml/chave.js';
import { destinoOperacao, indicadorIE, montarNfe } from './xml.js';

export const NFE_LIMITE_ITENS = 990;

const tPag = (tipo: string) => TPAG[tipo as keyof typeof TPAG] ?? tipo;

/** Validações de negócio da NF-e antes do envio. Lança `ValidationError` com todos os problemas. */
export function validarNotaNfe(n: NotaNfe, opcoes: { exigirIbsCbs?: boolean } = {}): void {
  const exigirIbsCbs = opcoes.exigirIbsCbs ?? true;
  const erros: Array<[string, string]> = [];
  const add = (campo: string, msg: string) => erros.push([campo, msg]);
  const e = n.emitente;
  if (!cnpjValido(e.cnpj)) add('emitente.cnpj', 'CNPJ do emitente inválido');
  if (!e.razaoSocial) add('emitente.razaoSocial', 'obrigatório');
  if (!e.inscricaoEstadual) add('emitente.inscricaoEstadual', 'obrigatório');
  if (!/^\d{7}$/.test(String(e.endereco.codigoMunicipio))) add('emitente.endereco.codigoMunicipio', 'código IBGE deve ter 7 dígitos');
  if (!/^\d{8}$/.test(fmt.onlyDigits(e.endereco.cep))) add('emitente.endereco.cep', 'CEP deve ter 8 dígitos');
  if (!Number.isInteger(n.serie) || n.serie < 0 || n.serie > 889) add('serie', 'série deve estar entre 0 e 889');
  if (n.numero !== undefined && (!Number.isInteger(n.numero) || n.numero < 1 || n.numero > 999999999)) add('numero', 'número inválido');
  if (!n.naturezaOperacao?.trim()) add('naturezaOperacao', 'obrigatório (ex.: VENDA DE MERCADORIA)');
  else if (n.naturezaOperacao.length > 60) add('naturezaOperacao', 'máximo de 60 caracteres');
  if (!n.itens?.length) add('itens', 'informe ao menos 1 item');
  else if (n.itens.length > NFE_LIMITE_ITENS) add('itens', `máximo de ${NFE_LIMITE_ITENS} itens`);

  // Destinatário
  const d = n.destinatario;
  if (!d) add('destinatario', 'obrigatório na NF-e');
  const ind = d ? indicadorIE(d) : 9;
  const idDest = d ? destinoOperacao(e.endereco.uf, d) : 1;
  if (d) {
    const docs = [d.cnpj, d.cpf, d.idEstrangeiro].filter((x) => x !== undefined).length;
    if (docs !== 1) add('destinatario', 'informe exatamente um entre cnpj, cpf e idEstrangeiro');
    if (d.cnpj && !cnpjValido(d.cnpj)) add('destinatario.cnpj', 'CNPJ inválido');
    if (d.cpf && !cpfValido(d.cpf)) add('destinatario.cpf', 'CPF inválido');
    if (!d.nome?.trim()) add('destinatario.nome', 'obrigatório');
    const en = d.endereco;
    if (!en) add('destinatario.endereco', 'obrigatório na NF-e');
    else {
      if (!en.logradouro) add('destinatario.endereco.logradouro', 'obrigatório');
      if (!en.numero) add('destinatario.endereco.numero', 'obrigatório (use "SN" se não houver)');
      if (!en.bairro) add('destinatario.endereco.bairro', 'obrigatório');
      if (en.uf === 'EX') {
        if (!en.codigoPais || en.codigoPais === 1058) add('destinatario.endereco.codigoPais', 'informe o país (tabela BACEN) para destinatário no exterior');
      } else {
        if (!/^\d{7}$/.test(String(en.codigoMunicipio))) add('destinatario.endereco.codigoMunicipio', 'código IBGE deve ter 7 dígitos');
        if (!en.municipio) add('destinatario.endereco.municipio', 'obrigatório');
        if (!/^\d{8}$/.test(fmt.onlyDigits(en.cep ?? ''))) add('destinatario.endereco.cep', 'CEP deve ter 8 dígitos');
      }
    }
    if (ind === 1 && !/^\d{2,14}$/.test(fmt.onlyDigits(d.inscricaoEstadual ?? ''))) add('destinatario.inscricaoEstadual', 'obrigatória para contribuinte (indicadorIE 1)');
    if (d.idEstrangeiro !== undefined && ind !== 9) add('destinatario.indicadorIE', 'estrangeiro deve ser não contribuinte (9)');
    if (d.idEstrangeiro !== undefined && en?.uf !== 'EX') add('destinatario.endereco.uf', 'destinatário estrangeiro: use uf "EX"');
    if (ind === 9 && n.consumidorFinal === false) add('consumidorFinal', 'operação com não contribuinte deve ser com consumidor final (rejeição 696)');
    const consumidorFinal = n.consumidorFinal ?? ind === 9;
    if (idDest === 2 && consumidorFinal && ind === 9 && e.regimeTributario === 3) {
      add('destinatario', 'venda interestadual a consumidor final não contribuinte exige o DIFAL (grupo ICMSUFDest), ainda não suportado por esta biblioteca');
    }
  }

  // Finalidade, referências e presença
  const fin = n.finalidade ?? 'normal';
  if ((fin === 'devolucao' || fin === 'complementar') && !n.referenciadas?.length) add('referenciadas', `obrigatório informar a NF-e referenciada (finalidade ${fin})`);
  (n.referenciadas ?? []).forEach((ch, i) => { if (!validarChave(fmt.onlyDigits(ch))) add(`referenciadas[${i}]`, 'chave de acesso inválida'); });
  if ((n.indicadorPresenca ?? 9) === 0 && fin === 'normal') add('indicadorPresenca', '0 (não se aplica) só vale para NF-e complementar ou de ajuste');
  if (n.intermediador && !cnpjValido(n.intermediador.cnpj)) add('intermediador.cnpj', 'CNPJ inválido');

  // Itens
  const entrada = n.tipo === 'entrada';
  const cfopEsperado = entrada ? ({ 1: '1', 2: '2', 3: '3' } as const)[idDest] : ({ 1: '5', 2: '6', 3: '7' } as const)[idDest];
  const anoEmissao = (n.emissao ?? new Date()).getUTCFullYear();
  (n.itens ?? []).forEach((it, i) => {
    const p = `itens[${i}]`;
    if (!it.codigo) add(`${p}.codigo`, 'obrigatório');
    if (!it.descricao) add(`${p}.descricao`, 'obrigatório');
    if (!/^\d{8}$/.test(fmt.onlyDigits(it.ncm))) add(`${p}.ncm`, 'NCM deve ter 8 dígitos');
    if (!/^\d{4}$/.test(it.cfop)) add(`${p}.cfop`, 'CFOP deve ter 4 dígitos');
    else if (it.cfop[0] !== cfopEsperado) {
      add(`${p}.cfop`, `CFOP ${it.cfop} incompatível com operação ${entrada ? 'de entrada' : 'de saída'} ${['', 'interna', 'interestadual', 'com o exterior'][idDest]} (esperado ${cfopEsperado}xxx)`);
    }
    if (!(it.quantidade > 0)) add(`${p}.quantidade`, 'deve ser > 0');
    if (!(it.valorUnitario >= 0)) add(`${p}.valorUnitario`, 'inválido');
    if (it.gtin && !gtinValido(fmt.onlyDigits(it.gtin))) add(`${p}.gtin`, 'GTIN inválido (dígito verificador)');
    if (it.cest && !/^\d{7}$/.test(it.cest)) add(`${p}.cest`, 'CEST deve ter 7 dígitos');
    if (it.quantidade > 0 && it.valorUnitario >= 0 && valorDoItem(it.quantidade, it.valorUnitario) - reaisParaCentavos(it.desconto ?? 0) < 0) add(`${p}.desconto`, 'desconto maior que o valor do item');
    if (exigirIbsCbs && e.regimeTributario === 3 && anoEmissao >= 2026 && !it.ibsCbs) {
      add(`${p}.ibsCbs`, 'obrigatório para Regime Normal (CRT 3) desde 2026 — LC 214/2025, NT 2025.002. Informe cClassTrib ou configure ibsCbsPadrao no cliente');
    }
    if (it.ibsCbs && !/^\d{6}$/.test(it.ibsCbs.cClassTrib)) add(`${p}.ibsCbs.cClassTrib`, 'deve ter 6 dígitos');
    if (e.regimeTributario === 1 || e.regimeTributario === 4) {
      if (!('csosn' in it.icms)) add(`${p}.icms`, 'emitente do Simples Nacional deve usar CSOSN');
    } else if (!('cst' in it.icms)) add(`${p}.icms`, 'regime normal deve usar CST');
    if ('st' in it.icms && !(it.icms.st.aliquota >= 0)) add(`${p}.icms.st.aliquota`, 'obrigatória');
    if (it.pedido && !it.pedido.numero) add(`${p}.pedido.numero`, 'obrigatório');
  });

  // Transporte e cobrança
  const tr = n.transporte?.transportadora;
  if (tr?.cnpj && !cnpjValido(tr.cnpj)) add('transporte.transportadora.cnpj', 'CNPJ inválido');
  if (tr?.cpf && !cpfValido(tr.cpf)) add('transporte.transportadora.cpf', 'CPF inválido');
  (n.cobranca?.duplicatas ?? []).forEach((dup, i) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dup.vencimento)) add(`cobranca.duplicatas[${i}].vencimento`, 'use AAAA-MM-DD');
    if (!(dup.valor > 0)) add(`cobranca.duplicatas[${i}].valor`, 'deve ser > 0');
  });

  // Pagamentos
  const pags = n.pagamentos ?? [];
  pags.forEach((p, i) => {
    if (!(p.valor >= 0)) add(`pagamentos[${i}].valor`, 'inválido');
    if (!(p.tipo in TPAG) && !/^\d{2}$/.test(p.tipo)) add(`pagamentos[${i}].tipo`, `meio de pagamento desconhecido: ${p.tipo}`);
    if (tPag(p.tipo) === '90' && p.valor !== 0) add(`pagamentos[${i}].valor`, 'sem pagamento (90) deve ter valor 0');
  });
  const semPagamento = pags.length === 0 || pags.every((p) => tPag(p.tipo) === '90');
  if ((fin === 'devolucao' || fin === 'ajuste') && !semPagamento) add('pagamentos', `NF-e de ${fin} deve usar "sem_pagamento" (tPag 90)`);

  // Total x pagamentos: usa o mesmo cálculo da montagem (inclui IPI e ICMS-ST).
  if (!erros.length && !semPagamento) {
    try {
      const m = montarNfe({ ...n, numero: n.numero ?? 1 }, { ambiente: 'homologacao', tpEmis: 1, offsetMinutes: -180, cNF: '10000001' });
      const vNF = m.totais.centavos!.vNF;
      const pago = pags.reduce((s, p) => s + reaisParaCentavos(p.valor), 0);
      if (pago < vNF) add('pagamentos', `soma dos pagamentos (${centavosParaXml(pago)}) menor que o total da nota (${centavosParaXml(vNF)})`);
      if (pago > vNF && !pags.some((p) => tPag(p.tipo) === '01')) add('pagamentos', 'troco só é permitido quando há pagamento em dinheiro');
    } catch (err) {
      if (err instanceof ValidationError) add(err.campos[0] ?? 'nota', err.message);
      else throw err;
    }
  }

  if (erros.length) throw new ValidationError(`NF-e inválida:\n${erros.map(([c, m]) => `  - ${c}: ${m}`).join('\n')}`, erros.map(([c]) => c), erros.map(([campo, mensagem]) => ({ campo, mensagem })));
}
