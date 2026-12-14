# Política de segurança

A biblioteca lida com certificados digitais ICP-Brasil, CSC e documentos fiscais. Falhas de segurança podem causar emissão indevida de notas ou vazamento de dados de clientes; trate-as com cuidado.

## Versões com correções

| Versão | Recebe correções de segurança |
|---|---|
| 0.7.x (atual) | ✅ |
| < 0.7 | ❌ — atualize |

## Como relatar

**Não abra issue pública.** Use o relato privado do GitHub: aba **Security** do repositório → **Report a vulnerability** (Private vulnerability reporting).

Inclua: versão, como reproduzir, impacto esperado e, se tiver, uma sugestão de correção. **Nunca envie** certificado, senha, CSC ou XML com dados reais; use dados fictícios.

Você receberá uma resposta inicial em até 7 dias. Corrigido o problema, publicamos uma versão nova e um aviso (GitHub Security Advisory), com crédito a quem relatou, se desejar.

## Boas práticas para quem usa

- Guarde o `.pfx` e a senha fora do código (variáveis de ambiente, cofre de segredos); nunca os coloque no repositório.
- Não desative a verificação TLS (`rejectUnauthorized: false`) em produção: use `carregarCadeiaIcpBrasil` + `transporte.casAdicionais`.
- Restrinja o acesso ao `storage` (XMLs com dados de clientes) e ao banco do registro.
- Mantenha a biblioteca atualizada: notas técnicas e URLs da SEFAZ mudam.
