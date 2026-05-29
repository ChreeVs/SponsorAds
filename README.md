# Meta Bulk Sponsor Tool

Webtool interno per creare inserzioni Meta in bulk partendo da post gia pubblicati su Facebook e Instagram.

## Cosa fa

- Legge gli account pubblicitari disponibili.
- Mostra campagne, gruppi inserzioni e regole automatiche.
- Recupera le fonti post dal Business Manager o dal login Facebook dell'utente.
- Usa un menu compatto per Facebook e Instagram.
- Crea inserzioni in pausa o attive.
- Prova ad applicare una regola esistente aggiungendo i nuovi Ad ID alle regole basate su `ad.id`.

## Requisiti

- Node.js 20 o superiore.
- Una Meta App con accesso alla Marketing API.
- Una configurazione Login Facebook, oppure un access token manuale di fallback.

Permessi usati normalmente:

- `ads_read`
- `ads_management`
- `business_management`
- `pages_show_list`
- `pages_read_engagement`
- `instagram_basic`

## Preparazione della copia

Questa parte va fatta da chi prepara il pacchetto, non dall'utente finale.

1. Copia `.env.example` in `.env`.
2. Inserisci nel file `.env` `META_APP_ID`, `META_APP_SECRET` e, se lo usi, `META_LOGIN_CONFIG_ID`.
   Per il flusso locale affidabile serve il login server con App Secret.
3. In Meta Developers aggiungi questo Redirect URI OAuth valido:

```text
http://localhost:4173/auth/callback
```

4. Avvia il server:

```bash
npm start
```

5. Apri:

```text
http://localhost:4173/index.html
```

6. Premi `Accedi con Facebook` e autorizza le risorse richieste.

Quando la copia e configurata, l'utente finale deve solo avviare il file `.bat` e premere `Accedi con Facebook`.

Il login usa una sessione per utente via cookie HttpOnly. Su deploy online ogni utente usa il proprio token Facebook.

Se non vuoi usare il login, puoi ancora inserire `META_ACCESS_TOKEN` nel file `.env`.

Per cambiare porta:

```bash
PORT=4185 npm start
```

Su PowerShell:

```powershell
$env:PORT=4185; npm start
```

## Deploy Render

1. Pubblica il repository su GitHub.
2. Su Render crea un nuovo Web Service dal repository.
3. Usa:

```text
Build command: npm install
Start command: npm start
```

4. Imposta le variabili ambiente Render:

```text
META_APP_ID=...
META_APP_SECRET=...
META_API_VERSION=v25.0
META_LOGIN_SCOPES=ads_management,ads_read,business_management,pages_show_list,pages_read_engagement,instagram_basic
META_LOGIN_REDIRECT_URI=https://NOME-SERVIZIO.onrender.com/auth/callback
```

5. In Meta Developers configura:

```text
Domini app:
NOME-SERVIZIO.onrender.com

URL sito web:
https://NOME-SERVIZIO.onrender.com/

URI OAuth valido:
https://NOME-SERVIZIO.onrender.com/auth/callback
```

6. Per creare inserzioni Instagram reali, la app Meta deve essere Live/pubblica e avere i permessi necessari.

## Uso interno

Questo progetto e pensato per uso interno. Tieni il repository privato se contiene log, configurazioni o dettagli operativi sensibili.

Non committare mai:

- `.env`
- `.meta-auth.json`
- access token
- app secret
- page token
- screenshot che mostrano token o configurazioni private

## Note sui token

I token generati dal Graph API Explorer scadono rapidamente. Per un uso piu comodo, usa un long-lived user token e recupera da quello i page token aggiornati.

Se un token o un app secret viene condiviso per errore, rigeneralo dal pannello Meta.
