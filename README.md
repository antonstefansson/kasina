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
- `public/app.js`: leikurinn og forsíðan
- `public/bot.js`: tölvuspilarinn, keyrir í símanum
- `public/people.js`: aðgangar, hverjir eru á síðunni, boð, spjall og tilkynningar
- `public/sw.js`: tekur við tilkynningum
- `public/e2e.js`: dulkóðun spjallsins
- `src/index.js`: tekur við beiðnum og athugar innskráningu
- `src/table.js`: eitt borð með tveimur sætum og leiknum sem er í gangi
- `src/hub.js`: notendur, hverjir eru tengdir, boð, leikir í gangi og úrslit milli spilara
- `src/push.js`: dulkóðun og sending tilkynninga

## Öryggi

Þjónninn gefur spilin og athugar hvern leik. Hvor spilari fær bara sína hönd senda.
Lykilorð eru teygð í vafranum og söltuð á þjóninum, og fara aldrei þangað ódulin.
Lyklar fyrir tilkynningar verða til á þjóninum við fyrstu notkun og eru ekki í þessu repo.
Hver sem er með hlekkinn á borð getur sest þar og losað það. Kláruðum leikjum er ekki hægt að eyða.
Spjallið er dulkóðað enda á milli (`public/e2e.js`): ECDH P-256, HKDF og AES-256-GCM. Einkalykillinn er læstur með lykilorðinu
og endurheimtarkóðanum í vafranum, svo þjónninn sér aldrei annað en læstan texta. Hann sér hins vegar hverjir tala saman og hvenær.
Eins og í öllum vefforritum þarf að treysta þeim sem setur kóðann í loftið, því hann gæti breytt honum.
Allir sem finna síðuna geta búið til aðgang og séð nöfn þeirra sem eru innskráðir.
