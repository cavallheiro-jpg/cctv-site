# Página de vendas do CCTV

Página estática publicada no GitHub Pages. Todo dia às 6h (Brasília), o GitHub Actions
(`.github/workflows/publicar.yml`) roda `scripts/gerar.mjs`, que:

- lê o servidor IPTV com a conta dos segredos e monta `dados/canais.json` com todos os grupos
  (Canais ao vivo, Esportes e Kids, mesmas regras do app: sem SD, sem grupos ocultos e sem adultos),
  só os canais com logo; as logos são baixadas e otimizadas (webp pequeno);
- pega as capas atuais do TMDB (lançamentos e mais vistos da semana) que existem no servidor e monta
  `dados/vitrine.json` com as capas otimizadas, o destaque do topo e os ícones das plataformas.

Se o servidor falhar num dia, a página continua com a última lista boa.

## Segredos (Settings → Secrets and variables → Actions)

| Segredo | Obrigatório | O que é |
|---|---|---|
| `IPTV_USUARIO` | sim | usuário de uma conta ativa do servidor |
| `IPTV_SENHA` | sim | senha dessa conta |
| `IPTV_SERVIDOR` | não | endereço do servidor; sem ele, usa os DNS da configuração do app |
| `TMDB_KEY` | não | chave do TMDB; sem ela, usa a da configuração do app |

Nada disso vai para a página nem aparece no log.

## Atualizar na hora

Actions → "Publicar página" → Run workflow. Qualquer alteração na `main` também publica.

## Domínio próprio

1. No site onde comprou o domínio, crie um registro **CNAME** de `www` para `cavallheiro-jpg.github.io`
   (e, para o domínio sem www, registros **A** para 185.199.108.153, 185.199.109.153, 185.199.110.153 e 185.199.111.153).
2. Aqui no repositório: Settings → Pages → Custom domain → digite o domínio → Save → marque "Enforce HTTPS".

## Arquivos

- `site/index.html`: a página (Pix, WhatsApp, planos, tutorial de instalação).
- `site/pix/`: QR Codes do Pix de cada plano.
- `scripts/gerar.mjs`: gerador da vitrine.
