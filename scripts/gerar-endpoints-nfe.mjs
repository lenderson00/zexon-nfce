// Gera src/nfe/endpoints-dados.ts (NF-e, modelo 55) a partir das tabelas do projeto nfephp-org/sped-nfe.
// Uso: node scripts/gerar-endpoints-nfe.mjs   (requer acesso a raw.githubusercontent.com)
// Confira as URLs no Portal Nacional da NF-e (nfe.fazenda.gov.br → Serviços → Relação de Serviços Web) antes de produção.
import { writeFileSync } from 'node:fs';

const BASE = 'https://raw.githubusercontent.com/nfephp-org/sped-nfe/master/storage';
const get = async (f) => {
  const r = await fetch(`${BASE}/${f}`);
  if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
  return r.text();
};

const autorizadores = JSON.parse(await get('autorizadores.json'))['55'];
const ws = await get('wsnfe_4.00_mod55.xml');

const SERVICOS = {
  autorizacao: 'NfeAutorizacao', retAutorizacao: 'NfeRetAutorizacao', consultaProtocolo: 'NfeConsultaProtocolo',
  statusServico: 'NfeStatusServico', inutilizacao: 'NfeInutilizacao', recepcaoEvento: 'RecepcaoEvento',
};
const blocoUF = (sigla) => new RegExp(`<UF>\\s*<sigla>${sigla}</sigla>([\\s\\S]*?)</UF>`).exec(ws)?.[1];
const blocoAmb = (b, amb) => new RegExp(`<${amb}>([\\s\\S]*?)</${amb}>`).exec(b ?? '')?.[1] ?? '';
const url = (b, tag) => new RegExp(`<${tag}\\b[^>]*>([^<]*)<`).exec(b)?.[1]?.trim() ?? '';

const servicos = {};
const ufs = {};
const autorizadoresUsados = new Set(['SVCAN', 'SVCRS']);
for (const [uf, aut] of Object.entries(autorizadores).sort()) {
  if (uf.length !== 2) continue;
  if (uf === 'AN') continue;
  ufs[uf] = aut;
  autorizadoresUsados.add(aut);
}
for (const aut of [...autorizadoresUsados].sort()) {
  servicos[aut] = {};
  for (const amb of ['producao', 'homologacao']) {
    const b = blocoAmb(blocoUF(aut), amb);
    servicos[aut][amb] = Object.fromEntries(Object.entries(SERVICOS).map(([n, t]) => [n, url(b, t)]));
  }
}

const hoje = new Date().toISOString().slice(0, 10);
const out = `// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Lenderson Macedo — licença comercial disponível (ver COPYRIGHT.md).
//
// ARQUIVO GERADO por scripts/gerar-endpoints-nfe.mjs em ${hoje}. Não edite à mão.
// Fonte: nfephp-org/sped-nfe (storage/autorizadores.json, wsnfe_4.00_mod55.xml).
// Confira no Portal Nacional da NF-e (nfe.fazenda.gov.br) antes de ir para produção;
// para corrigir uma UF sem esperar nova versão, use a opção \`endpoints\` do NfeClient.

export const GERADO_EM_NFE = '${hoje}';

/** Webservices da NF-e por autorizador (SVRS e SVAN atendem várias UFs; SVCAN/SVCRS = contingência). */
export const SERVICOS_AUTORIZADOR_NFE = ${JSON.stringify(servicos, null, 2)} as const;

/** Autorizador da NF-e de cada UF. */
export const AUTORIZADOR_NFE_UF = ${JSON.stringify(ufs, null, 2)} as const;
`;
writeFileSync(new URL('../src/nfe/endpoints-dados.ts', import.meta.url), out);
console.log(`UFs: ${Object.keys(ufs).length}; autorizadores: ${Object.keys(servicos).join(', ')}`);
