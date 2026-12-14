// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Lenderson Macedo — licença comercial disponível (ver COPYRIGHT.md).
/**
 * Tipos da NF-e — Nota Fiscal Eletrônica, modelo 55, leiaute 4.00.
 * Reaproveitam os da NFC-e (emitente, PIS/COFINS, IBS/CBS, pagamento) e acrescentam o que a NF-e exige:
 * destinatário completo, transporte, cobrança, notas referenciadas, ICMS-ST e IPI.
 */
import type { Emitente, Endereco, IcmsItem, IbsCbsItem, Item, Origem, Pagamento, PisCofins, ResponsavelTecnico } from '../types.js';
import type { UF } from '../xml/chave.js';

/** Endereço do destinatário. Exterior: `uf: 'EX'`, `codigoMunicipio: 9999999`, `municipio: 'EXTERIOR'`, país (BACEN). */
export interface EnderecoDestinatario extends Omit<Endereco, 'uf' | 'cep'> {
  uf: UF | 'EX';
  /** Obrigatório no Brasil. */
  cep?: string;
  /** Código do país (tabela do BACEN). Padrão 1058 (Brasil). */
  codigoPais?: number;
  /** Nome do país. Padrão BRASIL. */
  pais?: string;
}

export interface Destinatario {
  cnpj?: string;
  cpf?: string;
  /** Estrangeiro (operação com o exterior). */
  idEstrangeiro?: string;
  nome: string;
  endereco: EnderecoDestinatario;
  /**
   * indIEDest: 1 = contribuinte do ICMS (informar a IE), 2 = contribuinte isento de inscrição, 9 = não contribuinte.
   * Padrão: 1 se houver `inscricaoEstadual`, senão 9.
   */
  indicadorIE?: 1 | 2 | 9;
  inscricaoEstadual?: string;
  inscricaoSuframa?: string;
  inscricaoMunicipal?: string;
  email?: string;
}

/** Parâmetros do ICMS-ST do item (valores em reais e percentuais). */
export interface IcmsSt {
  /** modBCST: 0 tabelado, 1 lista negativa, 2 lista positiva, 3 lista neutra, 4 MVA (padrão), 5 pauta, 6 valor da operação. */
  modalidade?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  /** Margem de valor agregado (%), pMVAST. */
  mva?: number;
  /** Redução da base do ST (%), pRedBCST. */
  reducaoBase?: number;
  /** Alíquota interna do ICMS-ST (%), pICMSST. */
  aliquota: number;
  /** Informe para não calcular: base do ST (vBCST). */
  baseCalculo?: number;
  /** Informe para não calcular: valor do ICMS-ST (vICMSST). */
  valor?: number;
}

/**
 * ICMS do item na NF-e: tudo o que a NFC-e aceita e mais a substituição tributária com retenção pelo emitente
 * (CST 10; CSOSN 201, 202 e 203). O ST é calculado como `base × (1 + MVA) × (1 − redução)`, somando o IPI do item,
 * menos o ICMS próprio (CST 10: o do item; CSOSN 201/202: `aliquotaIcmsProprio`).
 */
export type IcmsItemNfe =
  | IcmsItem
  | { cst: '10'; origem: Origem; baseCalculo?: number; aliquota: number; valor?: number; st: IcmsSt }
  | { csosn: '201'; origem: Origem; aliquotaCreditoSN: number; valorCreditoSN?: number; st: IcmsSt & { aliquotaIcmsProprio?: number } }
  | { csosn: '202' | '203'; origem: Origem; st: IcmsSt & { aliquotaIcmsProprio?: number } };

/** IPI do item. `enquadramento` = cEnq (padrão 999). */
export type IpiItem =
  | { cst: '00' | '49' | '50' | '99'; aliquota: number; baseCalculo?: number; valor?: number; enquadramento?: string }
  | { cst: '01' | '02' | '03' | '04' | '05' | '51' | '52' | '53' | '54' | '55'; enquadramento?: string };

export interface ItemNfe extends Omit<Item, 'icms'> {
  icms: IcmsItemNfe;
  ipi?: IpiItem;
  /** Pedido de compra do destinatário (xPed / nItemPed). */
  pedido?: { numero: string; item?: number };
  pis?: PisCofins;
  cofins?: PisCofins;
  ibsCbs?: IbsCbsItem;
}

export interface PagamentoNfe extends Pagamento {
  /** indPag: false = à vista, true = a prazo. Omitido: não informado. */
  aPrazo?: boolean;
}

export interface Transportadora {
  cnpj?: string;
  cpf?: string;
  nome?: string;
  inscricaoEstadual?: string;
  endereco?: string;
  municipio?: string;
  uf?: UF;
}

export interface Volume {
  quantidade?: number;
  especie?: string;
  marca?: string;
  numeracao?: string;
  pesoLiquido?: number;
  pesoBruto?: number;
}

export interface Transporte {
  /**
   * modFrete: 0 = por conta do remetente (CIF), 1 = do destinatário (FOB), 2 = de terceiros,
   * 3 = próprio do remetente, 4 = próprio do destinatário, 9 = sem frete (padrão).
   */
  modalidadeFrete: 0 | 1 | 2 | 3 | 4 | 9;
  transportadora?: Transportadora;
  veiculo?: { placa: string; uf?: UF; rntc?: string };
  volumes?: Volume[];
}

export interface Duplicata {
  /** nDup, ex.: "001". Padrão: sequência 001, 002... */
  numero?: string;
  /** Vencimento (AAAA-MM-DD). */
  vencimento: string;
  valor: number;
}

export interface Cobranca {
  fatura?: { numero?: string; valorOriginal: number; desconto?: number; valorLiquido?: number };
  duplicatas?: Duplicata[];
}

export type FinalidadeNfe = 'normal' | 'complementar' | 'ajuste' | 'devolucao';

export interface NotaNfe {
  emitente: Emitente;
  serie: number;
  /** Número da nota. Se omitido, o cliente usa o `numerador` configurado. */
  numero?: number;
  /** natOp, ex.: "VENDA DE MERCADORIA". */
  naturezaOperacao: string;
  /** tpNF: saída (padrão) ou entrada. */
  tipo?: 'saida' | 'entrada';
  /** finNFe. Padrão normal. Devolução e complementar exigem `referenciadas`. */
  finalidade?: FinalidadeNfe;
  destinatario: Destinatario;
  itens: ItemNfe[];
  /** Padrão: "sem pagamento" (tPag 90), comum em devolução, remessa e venda faturada por duplicata. */
  pagamentos?: PagamentoNfe[];
  /** indFinal. Padrão: true quando o destinatário não é contribuinte (indIEDest 9). */
  consumidorFinal?: boolean;
  /**
   * indPres: 0 não se aplica, 1 presencial, 2 internet, 3 teleatendimento, 4 entrega em domicílio,
   * 5 presencial fora do estabelecimento, 9 não presencial (outros, padrão).
   */
  indicadorPresenca?: 0 | 1 | 2 | 3 | 4 | 5 | 9;
  /** Venda por intermediador/marketplace (indIntermed=1 + infIntermed). */
  intermediador?: { cnpj: string; identificador: string };
  /** Município (IBGE) do fato gerador do IBS/CBS (cMunFGIBS), só com indicadorPresenca=5. */
  municipioFatoGerador?: number | string;
  /** Chaves de NF-e/NFC-e referenciadas (NFref/refNFe). */
  referenciadas?: string[];
  transporte?: Transporte;
  cobranca?: Cobranca;
  /** Data de emissão (padrão: agora). */
  emissao?: Date;
  /** dhSaiEnt. */
  dataSaidaEntrada?: Date;
  informacoesComplementares?: string;
  /** infAdFisco. */
  informacoesFisco?: string;
  responsavelTecnico?: ResponsavelTecnico;
  versaoSoftware?: string;
}
