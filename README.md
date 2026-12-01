# Forza Calcetti

Stima la forza dei giocatori con Bradley-Terry a squadre (pareggi alla Davidson), partendo da voti
di base dati a mano. Le partite si leggono in sola lettura dal database dell'app del gruppo.

- `index.html`, `style.css`, `app.js` — l'interfaccia
- `bradley_terry.js` — il modello (stima, probabilità, spiegazione per partita, squadre)

Voti iniziali, fiducia e correzioni alle partite stanno nel **registro condiviso**: un file
`registro.json` in un Vercel Blob privato (store `calcetti-registro`), letto e scritto da
`api/registro.js`. Tutti leggono lo stesso registro; scrive solo chi ha il codice del gestore
(controllato DAL SERVER con l'hash `CODICE_SHA` in `api/registro.js`; per cambiarlo:
`node -e "console.log(require('crypto').createHash('sha256').update('codicenuovo').digest('hex'))"`).
«Sblocca modifica» (schede Voti iniziali e Partite) verifica il codice e lo tiene sul telefono del
gestore; «Salva» vale subito per tutti. Nel browser non si salvano più voti né correzioni.
`voti.json` e `correzioni.json` servono solo al primo avvio, finché il registro non esiste.

Le partite arrivano dall'app del gruppo. Una partita segnata male si corregge nella scheda
«Partite» (rose e risultato; «—» = nondecisa, che non entra nel modello).

Pubblicazione: basta `git push` su GitHub — il repo è collegato a Vercel e il push deploya in
produzione da solo (`npx vercel` serve solo se l'integrazione fosse giù).
