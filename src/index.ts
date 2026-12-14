// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Lenderson Macedo — licença comercial disponível (ver COPYRIGHT.md).
export { NfceClient, Contingencia, fusoDaUF, lerQrCode } from './client/NfceClient.js';
export { TIPO_EPEC } from './events/index.js';
export type { NfceClientConfig, OpcoesEmissao, PrazoContingencia, ResultadoEmissao, ResultadoConsulta, ResultadoEvento, ResultadoInutilizacao, StatusEmissao } from './client/NfceClient.js';
export { NfceBuilder } from './builder/NfceBuilder.js';
export * from './types.js';
export { validarNota, cpfValido, cnpjValido, gtinValido } from './validation/index.js';
export { montarChave, validarChave, parseChave, dvModulo11, UF_CODIGO } from './xml/chave.js';
export type { UF } from './xml/chave.js';
export { montarNfce } from './xml/nfce.js';
export { assinarXml, verificarAssinatura } from './xml/sign.js';
export { carregarCertificado } from './certificate/index.js';
export { carregarCadeiaIcpBrasil } from './certificate/cadeia.js';
export { montarQrCodeOnline, montarQrCodeOffline, qrCodePng, qrCodeSvg, qrCodeDataUrl } from './qrcode/index.js';
export { resolverEndpoints, ENDPOINTS, UFS_SVRS, ENDPOINTS_GERADOS_EM } from './sefaz/endpoints.js';
export type { EndpointsOverride, Servico } from './sefaz/endpoints.js';
export { gerarDanfceHtml, gerarDanfcePdf, extrairDadosDanfce } from './danfce/index.js';
export type { DanfceOpcoes } from './danfce/index.js';
export { FileStorage, MemoryStorage } from './storage/index.js';
export { S3Storage } from './storage/s3.js';
export type { S3StorageOptions } from './storage/s3.js';
export type { Storage, TipoDocumento } from './storage/index.js';
export * from './errors/index.js';
export { calcularIbsCbs, aliquotasPadrao, baseIbsCbs, classTrib, CCLASSTRIB_NFCE, CST_IBSCBS } from './rtc/index.js';
export type { ClassTrib, IndicadoresCst } from './rtc/index.js';
export { MemoryRegistro, RegistroDuplicadoError, SITUACOES_SEM_NUMERO, SITUACOES_A_RESOLVER } from './registro/index.js';
export type { RegistroNotas, RegistroNota, SituacaoNota, AtualizacaoRegistro, FiltroPendentes, Inutilizacao } from './registro/index.js';
export { MemoryNumerador } from './numerador/index.js';
export { FileRegistro, FileNumerador } from './registro/file.js';
export type { Numerador, ChaveSequencia } from './numerador/index.js';
export { PostgresRegistro, PostgresNumerador, criarTabelas, sqlMigracao } from './postgres/index.js';
export type { ExecutorSql, OpcoesPostgres } from './postgres/index.js';
export { paraUnidades, reaisParaCentavos, centavosParaReais, centavosParaXml, valorDoItem, aplicarAliquota } from './util/dinheiro.js';

// ───────── NF-e (modelo 55) ─────────
export { NfeClient, CONDICAO_USO_CCE } from './nfe/NfeClient.js';
export type { NfeClientConfig, OpcoesEmissaoNfe, ResultadoEmissaoNfe, ResultadoConsultaNfe, ResultadoEventoNfe, StatusEmissaoNfe } from './nfe/NfeClient.js';
export type * from './nfe/tipos.js';
export { montarNfe, indicadorIE, destinoOperacao, FINALIDADE } from './nfe/xml.js';
export type { NfeMontada, TotaisNfe, TpEmisNfe, BuildContextNfe } from './nfe/xml.js';
export { validarNotaNfe, NFE_LIMITE_ITENS } from './nfe/validacao.js';
export { resolverEndpointsNfe, SVC_UF, TPEMIS_SVC, ENDPOINTS_NFE_GERADOS_EM } from './nfe/endpoints.js';
export type { EndpointsNfe, EndpointsNfeOverride, ServicoNfe, Svc } from './nfe/endpoints.js';
export { gerarDanfePdf, extrairDadosDanfe } from './nfe/danfe.js';
export type { DanfeOpcoes, DadosDanfe } from './nfe/danfe.js';
export { TIPO_CANCELAMENTO, TIPO_CARTA_CORRECAO } from './events/index.js';
export { modeloDaNota } from './registro/index.js';
export type { ModeloDocumento } from './registro/index.js';
