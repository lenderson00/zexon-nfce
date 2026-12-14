// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Lenderson Macedo — licença comercial disponível (ver COPYRIGHT.md).
import type { Ambiente } from '../types.js';
import { NfceError } from '../errors/index.js';
import type { Servico } from '../sefaz/endpoints.js';
import { AUTORIZADOR_NFE_UF, GERADO_EM_NFE, SERVICOS_AUTORIZADOR_NFE } from './endpoints-dados.js';

/** Serviços SOAP usados pela NF-e (os mesmos da NFC-e, sem o EPEC de SP). */
export type ServicoNfe = Exclude<Servico, 'epecRecepcao'>;

/** SEFAZ Virtual de Contingência: SVC-AN (tpEmis 6) ou SVC-RS (tpEmis 7). */
export type Svc = 'SVCAN' | 'SVCRS';

/** SVC de cada UF (Ajuste SINIEF / NT 2013.007; mesma tabela do sped-nfe). */
export const SVC_UF: Record<string, Svc> = {
  AC: 'SVCAN', AL: 'SVCAN', AM: 'SVCRS', AP: 'SVCAN', BA: 'SVCRS', CE: 'SVCAN', DF: 'SVCAN', ES: 'SVCAN', GO: 'SVCRS',
  MA: 'SVCRS', MG: 'SVCAN', MS: 'SVCRS', MT: 'SVCRS', PA: 'SVCAN', PB: 'SVCAN', PE: 'SVCRS', PI: 'SVCAN', PR: 'SVCRS',
  RJ: 'SVCAN', RN: 'SVCAN', RO: 'SVCAN', RR: 'SVCAN', RS: 'SVCAN', SC: 'SVCAN', SE: 'SVCAN', SP: 'SVCAN', TO: 'SVCAN',
};

export const TPEMIS_SVC: Record<Svc, 6 | 7> = { SVCAN: 6, SVCRS: 7 };

export interface EndpointsNfe {
  servicos: Record<ServicoNfe, string>;
  /** Autorizador normal da UF (a própria UF, SVRS ou SVAN). */
  autorizador: string;
  /** Contingência SVC da UF. */
  svc: { tipo: Svc; tpEmis: 6 | 7; servicos: Record<ServicoNfe, string> };
}

export type EndpointsNfeOverride = {
  [uf: string]: { [A in Ambiente]?: { servicos?: Partial<Record<ServicoNfe, string>>; svc?: Partial<Record<ServicoNfe, string>> } };
};

export { GERADO_EM_NFE as ENDPOINTS_NFE_GERADOS_EM };

const servicosDe = (aut: string, ambiente: Ambiente) =>
  (SERVICOS_AUTORIZADOR_NFE as unknown as Record<string, Record<Ambiente, Record<ServicoNfe, string>>>)[aut]?.[ambiente];

/** Resolve os webservices da NF-e da UF/ambiente (normal e SVC), aplicando sobreposições. */
export function resolverEndpointsNfe(uf: string, ambiente: Ambiente, override?: EndpointsNfeOverride): EndpointsNfe {
  const U = uf.toUpperCase();
  const autorizador = (AUTORIZADOR_NFE_UF as Record<string, string>)[U];
  const ov = override?.[U]?.[ambiente];
  const base = autorizador ? servicosDe(autorizador, ambiente) : undefined;
  if (!base && !ov?.servicos) {
    throw new NfceError(`Endpoints da NF-e da UF ${uf} (${ambiente}) não cadastrados. Informe-os em \`endpoints\`.`, 'ENDPOINT_AUSENTE');
  }
  const tipo = SVC_UF[U] ?? 'SVCAN';
  return {
    servicos: { ...(base ?? ({} as Record<ServicoNfe, string>)), ...(ov?.servicos ?? {}) } as Record<ServicoNfe, string>,
    autorizador: autorizador ?? U,
    svc: { tipo, tpEmis: TPEMIS_SVC[tipo], servicos: { ...servicosDe(tipo, ambiente)!, ...(ov?.svc ?? {}) } as Record<ServicoNfe, string> },
  };
}
