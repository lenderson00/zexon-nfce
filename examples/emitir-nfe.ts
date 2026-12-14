/**
 * Exemplo de NF-e (modelo 55) em homologação, com estado em arquivos locais.
 * Rode com variáveis de ambiente (nunca coloque segredos no código):
 *
 *   CERT_PFX=./cert.pfx CERT_SENHA=... EMIT_CNPJ=... EMIT_IE=... npx tsx examples/emitir-nfe.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { FileNumerador, FileRegistro, FileStorage, NfceError, NfeClient, type NotaNfe } from '../src/index.js';

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`Variável de ambiente ${k} não definida`);
  return v;
};

const nfe = new NfeClient({
  uf: 'SP',
  ambiente: 'homologacao',
  certificado: { pfx: readFileSync(env('CERT_PFX')), senha: env('CERT_SENHA') },
  storage: new FileStorage('./nfe-dados/xml'),
  registro: new FileRegistro('./nfe-dados'),
  numerador: new FileNumerador('./nfe-dados'),
  contingenciaAutomatica: true,
});

const nota: NotaNfe = {
  emitente: {
    cnpj: env('EMIT_CNPJ'), razaoSocial: 'MINHA EMPRESA LTDA', inscricaoEstadual: env('EMIT_IE'), regimeTributario: 1,
    endereco: { logradouro: 'RUA EXEMPLO', numero: '1', bairro: 'CENTRO', codigoMunicipio: 3550308, municipio: 'SAO PAULO', uf: 'SP', cep: '01001000' },
  },
  serie: 1,
  naturezaOperacao: 'VENDA DE MERCADORIA',
  destinatario: {
    cnpj: '11444777000161', nome: 'CLIENTE LTDA', inscricaoEstadual: '114814878119',
    endereco: { logradouro: 'AV CLIENTE', numero: '200', bairro: 'JARDIM', codigoMunicipio: 3509502, municipio: 'CAMPINAS', uf: 'SP', cep: '13010000' },
  },
  itens: [
    { codigo: '001', descricao: 'PRODUTO A', ncm: '21069090', cfop: '5102', unidade: 'UN', quantidade: 10, valorUnitario: 12.5, icms: { csosn: '102', origem: 0 } },
  ],
  transporte: { modalidadeFrete: 0, volumes: [{ quantidade: 1, especie: 'CAIXA', pesoBruto: 5 }] },
  pagamentos: [{ tipo: 'pix', valor: 125 }],
};

try {
  const r = await nfe.emitir(nota, { referencia: `PEDIDO-${Date.now()}` });
  console.log(r.status, r.chave, r.cStat, r.xMotivo);
  if (r.status === 'autorizada') writeFileSync(`./nfe-dados/${r.chave}.pdf`, await nfe.danfePdf(r.xmlAutorizado!));
} catch (e) {
  // Falha temporária: a nota está gravada como pendente; `processarPendentes` conclui depois.
  if (e instanceof NfceError && e.retentavel) console.error('Pendente:', e.chave, e.message);
  else throw e;
}
