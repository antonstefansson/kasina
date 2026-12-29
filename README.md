# Kasína

Kasína fyrir tvo, hvor í sínum síma. Enginn þarf aðgang, bara hlekk á borðið.

## Uppsetning á Cloudflare

1. Opnaðu [dash.cloudflare.com](https://dash.cloudflare.com) og farðu í **Workers & Pages**.
2. Búðu til nýja Worker með því að flytja inn (import) þetta repo.
3. Hafðu nafnið `kasina` og deploy-skipunina `npx wrangler deploy`. Build-skipun má vera tóm.
4. Ýttu á **Deploy**. Eftir það fer hver breyting á `main` sjálfkrafa í loftið.

## Keyra á eigin tölvu

    npm install
    npm run dev

## Skrárnar

- `public/engine.js`: reglurnar og stigin, bæði fyrir vafra og þjón
- `public/app.js` og `public/index.html`: útlitið
- `src/index.js`: þjónninn. Hvert borð er eitt Durable Object sem geymir leikinn og stigatöfluna.

Þjónninn gefur spilin og athugar hvern leik. Hvor spilari fær bara sína hönd senda.
Hver sem er með hlekkinn á borð getur sest þar, losað það og eytt leikjum af stigatöflunni.
