# Roadmap

Ideias e lacunas conhecidas, em ordem aproximada de prioridade. Quer pegar alguma? Abra uma issue antes, para combinarmos o desenho.

## Validação em campo

- [ ] Homologação real da **NF-e** por UF (começando por SP, PA, MG, PR, RS e as atendidas pela SVRS)
- [ ] Homologação real da **NFC-e** nas UFs ainda não confirmadas
- [ ] Tabela de situação por UF no README, alimentada pelos relatos da comunidade

## NF-e (modelo 55)

- [ ] DIFAL — grupo `ICMSUFDest` (venda interestadual a consumidor final não contribuinte)
- [ ] ICMS CST 20 com ST, 30, 51 (diferimento), 70; ICMS desonerado; FCP e FCP-ST
- [ ] Importação (grupo DI/adições, II) e exportação (`exporta`, `detExport`)
- [ ] `impostoDevol` (IPI devolvido) em notas de devolução
- [ ] Contingência EPEC (Ambiente Nacional) e FS-DA
- [ ] Manifestação do destinatário (210200/210210/210220/210240) e Distribuição DF-e
- [ ] Consulta cadastro (CadConsultaCadastro4)
- [ ] Comandos de NF-e na CLI `nfce` e na Skill
- [ ] DANFE paisagem e DANFE simplificado
- [ ] `NfeBuilder` (API fluente, como o `NfceBuilder`)

## NFS-e

- [ ] NFS-e padrão nacional (DPS, API da Sefin Nacional/ADN, eventos, DANFSe)

## Geral

- [ ] Imagem de exemplo do DANFE no README
- [ ] Documentação em site (TypeDoc ou similar)
- [ ] Testes de carga do numerador e do registro em Postgres
