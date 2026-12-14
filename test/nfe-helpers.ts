import type { NotaNfe } from '../src/nfe/tipos.js';

export const notaNfeExemplo = (over: Partial<NotaNfe> = {}): NotaNfe => ({
  emitente: {
    cnpj: '11222333000181', razaoSocial: 'EMPRESA TESTE LTDA', nomeFantasia: 'LOJA TESTE', inscricaoEstadual: '110042490114', regimeTributario: 1,
    endereco: { logradouro: 'RUA TESTE', numero: '100', bairro: 'CENTRO', codigoMunicipio: 3550308, municipio: 'SAO PAULO', uf: 'SP', cep: '01001000', fone: '1133334444' },
  },
  serie: 1,
  numero: 1,
  naturezaOperacao: 'VENDA DE MERCADORIA',
  emissao: new Date('2026-11-20T13:00:00Z'),
  destinatario: {
    cnpj: '11444777000161', nome: 'CLIENTE COMPRADOR LTDA', inscricaoEstadual: '114814878119',
    endereco: { logradouro: 'AV CLIENTE', numero: '200', bairro: 'JARDIM', codigoMunicipio: 3509502, municipio: 'CAMPINAS', uf: 'SP', cep: '13010000' },
    email: 'compras@cliente.com.br',
  },
  itens: [
    { codigo: '001', descricao: 'PRODUTO TESTE A', ncm: '21069090', cfop: '5102', unidade: 'UN', quantidade: 10, valorUnitario: 12.5, icms: { csosn: '102', origem: 0 }, pedido: { numero: 'PC-123', item: 1 } },
    {
      codigo: '002', gtin: '7891000100103', descricao: 'PRODUTO TESTE B', ncm: '22021000', cfop: '5405', unidade: 'CX', quantidade: 2, valorUnitario: 50,
      icms: { csosn: '202', origem: 0, st: { mva: 40, aliquota: 18, aliquotaIcmsProprio: 18 } },
    },
  ],
  transporte: {
    modalidadeFrete: 0,
    transportadora: { cnpj: '11222333000181', nome: 'TRANSPORTES TESTE', inscricaoEstadual: '110042490114', endereco: 'RUA X 1', municipio: 'SAO PAULO', uf: 'SP' },
    volumes: [{ quantidade: 3, especie: 'CAIXA', pesoLiquido: 12.5, pesoBruto: 13.2 }],
  },
  cobranca: { fatura: { numero: '1', valorOriginal: 232.2 }, duplicatas: [{ vencimento: '2026-12-20', valor: 116.1 }, { vencimento: '2027-01-20', valor: 116.1 }] },
  pagamentos: [{ tipo: 'boleto', valor: 232.2, aPrazo: true }],
  informacoesComplementares: 'Pedido PC-123',
  ...over,
});
