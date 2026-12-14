# Contribuindo com o Zexon.nf

Obrigado por querer melhorar o Zexon.nf! O projeto é uma biblioteca TypeScript para NFC-e (modelo 65) e NF-e (modelo 55), e cada correção conta: uma URL de SEFAZ desatualizada, uma rejeição mal explicada ou um cenário de contingência que não estava coberto afetam o caixa de alguém.

## Formas de ajudar

- **Relatar uma rejeição da SEFAZ** que a biblioteca deveria ter evitado (use o modelo "Rejeição da SEFAZ").
- **Confirmar a homologação na sua UF**: abra uma issue contando a UF, o modelo e o que funcionou. Isso alimenta a tabela de situação do README.
- **Corrigir endpoints** que mudaram (`scripts/gerar-endpoints*.mjs` ou a opção `endpoints`).
- **Implementar itens do [ROADMAP](ROADMAP.md)**: antes de algo grande, abra uma issue para combinarmos o desenho.
- **Melhorar a documentação**: exemplos, explicações de regras fiscais, erros de português.

## Antes de começar

1. **Nunca publique dados reais**: certificado (`.pfx`), senha, CSC, XML com CNPJ/CPF/nome de clientes. Anonimize o XML (troque documentos, nomes e endereços) antes de colar em issues.
2. Problemas de segurança vão pelo canal privado descrito em [SECURITY.md](SECURITY.md), não por issue.
3. Contribuições de código exigem concordância com o [CLA](CLA.md) (ver abaixo).

## Ambiente

Requisitos: Node.js 20 ou superior e o `xmllint` (pacote `libxml2-utils` no Debian/Ubuntu; já vem no macOS), usado para validar o XML gerado contra os XSDs oficiais.

```bash
git clone https://github.com/lenderson00/Zexon.nf.git
cd Zexon.nf
npm ci
npm run typecheck
npm test
npm run build
```

Os testes não acessam a SEFAZ: usam uma SEFAZ simulada (`fetchImpl`), um certificado autoassinado gerado na hora, os XSDs de `schemas/` e Postgres em memória (PGlite). Não é preciso certificado nem banco.

## Convenções do código

- **Português** em nomes de API, mensagens de erro e documentação, seguindo os termos do Manual de Orientação do Contribuinte (MOC). Nomes das tags do XML ficam como no leiaute (`vNF`, `cStat`).
- **Dinheiro em centavos inteiros** (`src/util/dinheiro.ts`): nada de somar `number` em reais. Valores entram em reais na API e são convertidos na borda.
- **Todo XML novo precisa de teste com o XSD oficial** (`xmllint`). Se o XSD não estiver em `schemas/`, adicione-o com a origem em `schemas/README.md`.
- **Regra fiscal cita a fonte**: comente o código da regra ou a NT (ex.: `// B09-40`, `NT 2025.002`).
- **Nunca gerar uma segunda nota sem certeza**: a emissão resiliente só reemite (contingência, SVC) quando é certo que a SEFAZ não recebeu a primeira. Mudanças nesse fluxo precisam de teste de falha em `test/resiliencia.test.ts` ou `test/nfe.test.ts`.
- **Erros**: use `ValidationError` (com `campos`/`detalhes`), `SefazError`, `TransportError`. Informe `retentavel`/`naoRecebido` corretamente.
- Cada arquivo de `src/` começa com o cabeçalho SPDX e de copyright usado nos demais.
- Mudança de comportamento ou de interface pública vai para a seção "Mudanças na vX" do README.

## Commits e pull requests

- Mensagens no estilo [Conventional Commits](https://www.conventionalcommits.org/pt-br/), em português: `feat(nfe): ...`, `fix(sefaz): ...`, `docs: ...`, `test: ...`, `chore: ...`.
- Um assunto por PR. Descreva o problema, a regra fiscal envolvida e como testou.
- O CI roda `typecheck`, testes e build; o PR precisa estar verde.
- Não altere a versão do `package.json`: a publicação no npm acontece quando o mantenedor muda a versão na `main`.

## CLA (licenciamento duplo)

O Zexon.nf é distribuído sob AGPL-3.0 **ou** licença comercial (ver [COPYRIGHT.md](COPYRIGHT.md)). Para continuar oferecendo as duas opções, o titular precisa poder licenciar também as contribuições. Por isso, ao abrir um PR com código ou documentação, marque a caixa do modelo de PR declarando que leu e concorda com o [CLA](CLA.md). Você mantém os direitos sobre a sua contribuição e pode usá-la como quiser.

Correções triviais (erro de digitação, link quebrado) também passam pelo CLA, para manter o histórico simples.

## Atualizando tabelas e esquemas

| O que | Como |
|---|---|
| URLs da NFC-e | `node scripts/gerar-endpoints.mjs` → `src/sefaz/endpoints-dados.ts` |
| URLs da NF-e (e SVC) | `node scripts/gerar-endpoints-nfe.mjs` → `src/nfe/endpoints-dados.ts` |
| JSON Schemas da CLI | `node scripts/gerar-schemas-cli.mjs` |
| XSDs | baixe o pacote no Portal Nacional, substitua em `schemas/`, atualize `schemas/README.md` e rode `npm test` |

Revise o diff das tabelas geradas: confira URLs novas no portal da SEFAZ antes de enviar.
