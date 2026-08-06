# FTP Uplādētājs

Projekta augšupielāde uz FTP serveri caur ZIP. Strādā gan statiskām lapām, gan Laravel.

## Uzstādīšana

```sh
npm install
```

Izveido `.env.ftp` (pievieno `.gitignore`!):

```env
FTP_HOST=ftp.piemers.lv
FTP_USER=lietotajvards
FTP_PASSWORD=tavasparole
FTP_REMOTE_DIR=public_html
DOCROOT_SUBDIR=/          # Laravel: /public | Statiskā lapa: / vai tukšs
APP_DOMAIN=piemers.lv
# APP_PROTOCOL=http       # ja nav SSL (noklusējums: https)
```

## Režīmi (`DOCROOT_SUBDIR`)

| Režīms | DOCROOT_SUBDIR | Web sakne |
|---|---|---|
| Statiskā lapa (Next.js u.c.) | `/` vai tukšs | `FTP_REMOTE_DIR` |
| Laravel | `/public` | `FTP_REMOTE_DIR/public` |

## `UPLOAD_ITEMS` slīpsvītras noteikums (deploy/upload.js)

- `"out/"` — ar slīpsvītru → **mapes saturs** tieši web saknē (statiskā lapa)
- `"public"` — bez slīpsvītras → **mape kā mape** (Laravel public saturs)
- `"fails.txt"` — konkrēts fails

Piemēri:
```js
// Statiskā lapa
const UPLOAD_ITEMS = ["out/"];

// Laravel
const UPLOAD_ITEMS = ["app/", "config/", "routes/", "public", "composer.json"];
```

`PROTECTED_FILES` (`.env`, `.htaccess`) nekad netiek dzēsti, augšupielādēti vai pārrakstīti.

## Palaišana

```sh
npm run deploy        # build + upload
# vai tikai: node deploy/upload.js
```

`unzip.php` tiek augšupielādēts web saknē un pēc izpildes automātiski dzēsts.
