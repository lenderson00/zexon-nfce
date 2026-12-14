// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Lenderson Macedo — licença comercial disponível (ver COPYRIGHT.md).
import { mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * - pendentes: assinadas e ainda sem resposta definitiva da SEFAZ
 * - substituidas: notas online que deram lugar a uma de contingência (guardadas para conferência)
 * - epec: evento prévio de emissão em contingência (procEventoNFe) registrado na SEFAZ-SP
 * - correcoes: cartas de correção da NF-e (procEventoNFe 110110), nome `<chave>-<sequência>`
 */
export type TipoDocumento = 'autorizadas' | 'cancelamentos' | 'inutilizacoes' | 'contingencia' | 'rejeitadas' | 'pendentes' | 'substituidas' | 'epec' | 'correcoes';

/** Interface de persistência de XMLs. Implemente para S3, banco, etc. */
export interface Storage {
  salvar(tipo: TipoDocumento, nome: string, conteudo: string): Promise<void>;
  ler(tipo: TipoDocumento, nome: string): Promise<string | undefined>;
  listar(tipo: TipoDocumento): Promise<string[]>;
  remover(tipo: TipoDocumento, nome: string): Promise<void>;
}

/**
 * Persistência em disco: `<raiz>/<tipo>/<nome>.xml`.
 * Gravação atômica e durável: escreve em arquivo temporário, `fsync`, `rename` e `fsync` do diretório,
 * para que uma nota gravada "antes do envio" sobreviva a uma queda de energia.
 * (S3 e Postgres seguem o contrato de durabilidade do provedor.)
 */
export class FileStorage implements Storage {
  constructor(private raiz: string) {}
  private dir(t: TipoDocumento) { return join(this.raiz, t); }
  async salvar(tipo: TipoDocumento, nome: string, conteudo: string) {
    await mkdir(this.dir(tipo), { recursive: true });
    const dir = this.dir(tipo);
    const tmp = join(dir, `.${nome}.${process.pid}.tmp`);
    const fh = await open(tmp, 'w');
    try {
      await fh.writeFile(conteudo, 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    await rename(tmp, join(dir, `${nome}.xml`));
    try {
      const d = await open(dir, 'r');
      try { await d.sync(); } finally { await d.close(); }
    } catch { /* fsync de diretório não suportado (ex.: Windows): o arquivo já está sincronizado */ }
  }
  async ler(tipo: TipoDocumento, nome: string) {
    try { return await readFile(join(this.dir(tipo), `${nome}.xml`), 'utf8'); } catch { return undefined; }
  }
  async listar(tipo: TipoDocumento) {
    try { return (await readdir(this.dir(tipo))).filter((f) => f.endsWith('.xml')).map((f) => f.slice(0, -4)); } catch { return []; }
  }
  async remover(tipo: TipoDocumento, nome: string) {
    try { await unlink(join(this.dir(tipo), `${nome}.xml`)); } catch { /* inexistente */ }
  }
}

/** Memória (testes). */
export class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  async salvar(t: TipoDocumento, n: string, c: string) { this.m.set(`${t}/${n}`, c); }
  async ler(t: TipoDocumento, n: string) { return this.m.get(`${t}/${n}`); }
  async listar(t: TipoDocumento) { return [...this.m.keys()].filter((k) => k.startsWith(`${t}/`)).map((k) => k.slice(t.length + 1)); }
  async remover(t: TipoDocumento, n: string) { this.m.delete(`${t}/${n}`); }
}

