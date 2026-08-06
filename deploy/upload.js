// ============================================================================
// FTP UPLOADER — ZIP MODE
// Versija: 2026.08.06
//
// Lietošana:
//   1. Izveido .env failu ar FTP datiem un APP_DOMAIN
//   2. Konfigurē UPLOAD_ITEMS sarakstu zemāk
//   3. Palaid: npm run deploy
//
// Nepieciešamās atkarības:
//   npm i basic-ftp dotenv archiver -D
// ============================================================================

import dotenv from 'dotenv';
dotenv.config({ path: '.env.ftp' });

import archiver from 'archiver';
import ftp from 'basic-ftp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = process.cwd();

// ============================================================================
// KONFIGURĀCIJA (rediģē šo sadaļu pēc vajadzības)
// ============================================================================

// --- Režīmi ---
const TEST_MODE = true; // true = tikai pārbauda FTP savienojumu, neko neaugšupielādē
const ZIP_MODE = true; // true = ZIP + unzip.php, false = pa vienam failam
const CLEAN_SERVER_BEFORE_UPLOAD = false; // true = vienmēr iztīra serveri pirms augšupielādes (izņemot aizsargātos)
const DELETE_LOCAL_ZIP_AFTER_UPLOAD = true; // true = automātiski dzēš lokālo ZIP pēc upload

// --- Augšupielādējamie faili ---
// Slīpsvītra "/" beigās = mapes SATURS tieši ZIP saknē (statiskā lapa: "out/", "dist/").
// Bez slīpsvītras = mape kā mapē, wrapper saglabājas (Laravel: "public" → FTP_REMOTE_DIR/public).
const UPLOAD_ITEMS = [
  // "deploy/post-deploy.php", // ja laravel vajadzīgs postdeplay tad to pievienojam
  // "app/",
  // "bootstrap/",
  // "config/",
  // "database/",
  // "lang/",
  // "public", // Laravel: BEZ slīpsvītras, lai saturs nonāk /public (nevis projekta saknē)
  // "resources/",
  // "routes/",
  // "storage/framework/", // šis tikai pirmajā ielādē kad update - aizkomentēt jeb atstāt, nav kristiski
  // "storage/logs/", // šis tikai pirmajā ielādē kad update - aizkomentēt jeb atstāt, nav kristiski
  // "vendor/",
  // "artisan",
  // "composer.json",
  // "composer.lock",
  // ".htaccess",
];

// --- Aizsargātie faili (nekad netiek dzēsti, augšupielādēti vai pārrakstīti) ---
const PROTECTED_FILES = [
  '.env',
  '.htaccess',
  // "storage/app/",
  // "storage/logs/"
];

// --- FTP savienojums (no .env) ---
const FTP_HOST = process.env.FTP_HOST;
const FTP_USER = process.env.FTP_USER;
const FTP_PASSWORD = process.env.FTP_PASSWORD;
const FTP_REMOTE_DIR = '/' + (process.env.FTP_REMOTE_DIR || '').replace(/^\/+|\/+$/g, '');
const FTP_SECURE = false; // uzstādi true, ja lieto FTPS

// --- DOCROOT_SUBDIR: web sakne relatīvi pret FTP_REMOTE_DIR (/public = Laravel, / vai tukšs = FTP_REMOTE_DIR) ---
const DOCROOT_SUBDIR = (process.env.DOCROOT_SUBDIR || '').trim().replace(/^\/+|\/+$/g, '');

// --- Mājas lapas URL (no .env) ---
const APP_DOMAIN = process.env.APP_DOMAIN || '';
const APP_PROTOCOL = process.env.APP_PROTOCOL || 'https'; // maini uz http, ja nav SSL
const APP_URL = `${APP_PROTOCOL}://${APP_DOMAIN}`;

// Papildu izņēmumi (ja nepieciešams specifiski)
const EXCLUDE_FROM_DELETION = []; // netiks dzēsti, tīrot serveri
const EXCLUDE_FROM_UPLOAD = []; // netiks iekļauti augšupielādē

// Apvienojam aizsargātos ar papildu izņēmumiem
EXCLUDE_FROM_DELETION.push(...PROTECTED_FILES);
EXCLUDE_FROM_UPLOAD.push(...PROTECTED_FILES);

// ============================================================================
// LOGGER (krāsaina izvade)
// ============================================================================
const logger = {
  info: (msg) => console.log(`\x1b[36m${msg}\x1b[0m`),
  success: (msg) => console.log(`\x1b[32m${msg}\x1b[0m`),
  warn: (msg) => console.log(`\x1b[33m${msg}\x1b[0m`),
  error: (msg) => console.log(`\x1b[31m${msg}\x1b[0m`),
  divider: () => console.log('\x1b[36m' + '='.repeat(60) + '\x1b[0m'),
  status: (msg) => console.log(msg),
};

// ============================================================================
// PALĪGFUNKCIJAS
// ============================================================================

const getBaseName = (filePath) => filePath.split(/[\\/]/).pop();

/**
 * Pārbauda, vai fails/mapi ir izslēgta no augšupielādes
 */
const isExcludedFromUpload = (filename) => {
  return EXCLUDE_FROM_UPLOAD.some((pattern) => {
    const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
    return regex.test(filename);
  });
};

/**
 * Atgriež FTP paroli – no konfigurācijas vai pieprasa ievadīt
 */
async function getFtpPassword() {
  if (!FTP_PASSWORD || FTP_PASSWORD.trim() === '') {
    logger.error('FTP_PASSWORD nav norādīta .env.ftp failā!');
    process.exit(1);
  }
  return FTP_PASSWORD;
}

/**
 * Nodrošina, ka attālā direktorija eksistē (veido, ja nepieciešams)
 */
async function ensureRemoteDirExists(client, remotePath) {
  const parts = remotePath.split('/').filter((p) => p);
  let currentPath = '/';
  for (const part of parts) {
    currentPath += part + '/';
    try {
      await client.ensureDir(currentPath);
    } catch (err) {
      // iespējams, jau eksistē
    }
  }
}

/**
 * Ģenerē ZIP faila nosaukumu (fiksēts "deploy.zip", lai nerastos datumu problēmas)
 */
function getZipName() {
  return 'deploy.zip';
}

/**
 * Pievieno mapes saturu ZIP arhīvam, respektējot EXCLUDE_FROM_UPLOAD/PROTECTED_FILES.
 * zipPrefix "" = saturs ZIP saknē, citādi mape tiek saglabāta ar wrapperu.
 */
function addDirToArchive(archive, dirAbs, zipPrefix) {
  const entries = fs.readdirSync(dirAbs, { withFileTypes: true });

  if (entries.length === 0 && zipPrefix) {
    archive.append('', { name: zipPrefix.replace(/\/+$/, '') + '/' });
    return;
  }

  for (const entry of entries) {
    const entryAbs = path.join(dirAbs, entry.name);
    const relName = zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name;

    if (isExcludedFromUpload(entry.name) || isExcludedFromUpload(relName)) {
      logger.warn(`   → Izlaižam (aizsargāts/izslēgts): ${relName}`);
      continue;
    }

    if (entry.isDirectory()) {
      addDirToArchive(archive, entryAbs, relName);
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      archive.file(entryAbs, { name: relName });
    }
  }
}

// ============================================================================
// ZIP IZVEIDE
// ============================================================================

/**
 * Izveido ZIP arhīvu no norādītajiem failiem/mapēm
 */
async function createZip(zipName) {
  const zipPath = path.join(PROJECT_ROOT, zipName);

  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 9 } });

    output.on('close', () => {
      logger.success(`\n   → ZIP izveidots: ${zipName} (${(archive.pointer() / 1024 / 1024).toFixed(2)} MB)`);
      resolve(zipPath);
    });

    archive.on('error', (err) => {
      console.error('Archive error:', err);
      reject(err);
    });

    output.on('error', (err) => {
      console.error('Output error:', err);
      reject(err);
    });

    archive.pipe(output);

    // Pievieno failus/mapes no UPLOAD_ITEMS
    for (const item of UPLOAD_ITEMS) {
      const uploadContentsOnly = item.endsWith('/') || item.endsWith('/*');
      const baseItem = item.replace(/\/\*?$/, '');
      const localPath = path.join(PROJECT_ROOT, baseItem);

      if (!fs.existsSync(localPath)) {
        logger.warn(`   → Nav atrasts, izlaižam: ${item}`);
        continue;
      }

      const stats = fs.statSync(localPath);
      if (stats.isDirectory()) {
        addDirToArchive(archive, localPath, uploadContentsOnly ? '' : baseItem);
        logger.status(uploadContentsOnly ? `   + Mape (saturs): ${item}` : `   + Mape: ${baseItem}/`);
      } else {
        if (isExcludedFromUpload(baseItem)) {
          logger.warn(`   → Izlaižam (aizsargāts/izslēgts): ${baseItem}`);
          continue;
        }
        archive.file(localPath, { name: baseItem });
        logger.status(`   + Fails: ${path.basename(localPath)}`);
      }
    }

    archive.finalize();
  });
}

// ============================================================================
// AUGŠUPIELĀDE IZMANTOJOT ZIP METODI
// ============================================================================

/**
 * Veic pilnu ZIP ciklu: notīra serveri, augšupielādē ZIP un unzip.php,
 * izsauc unzip.php, pēc tam notīra pagaidu failus
 */
async function uploadZipMode(client, zipName, zipPath, shouldDelete) {
  await ensureRemoteDirExists(client, FTP_REMOTE_DIR);

  // 1. Notīra serveri, ja pieprasīts
  if (shouldDelete) {
    logger.info('\nCleaning remote directory...\n');
    const list = await client.list(FTP_REMOTE_DIR);
    const normalizedExcludes = EXCLUDE_FROM_DELETION.map((n) => n.trim().toLowerCase());

    for (const item of list) {
      const filename = item.name.trim();
      const remotePath = `${FTP_REMOTE_DIR}/${filename}`;
      const isExcluded =
        normalizedExcludes.includes(filename.toLowerCase()) || normalizedExcludes.includes(remotePath.toLowerCase());

      logger.status(`Found remote: "${filename}" → ${remotePath}`);

      if (isExcluded) {
        logger.warn(`   → Skipping excluded: "${filename}"`);
        continue;
      }

      try {
        if (item.type === 2) {
          await client.removeDir(remotePath);
          logger.status(`   → Removed dir: ${remotePath}`);
        } else {
          await client.remove(remotePath);
          logger.status(`   → Removed file: ${remotePath}`);
        }
      } catch (err) {
        logger.warn(`   → Could not remove ${remotePath}: ${err.message}`);
      }
    }
    logger.success('\nRemote directory cleaned');
  }

  // 2. Augšupielādē ZIP
  logger.info(`\nUploading ${zipName}...`);
  const remoteZipPath = `${FTP_REMOTE_DIR}/${zipName}`;
  await client.uploadFrom(zipPath, remoteZipPath);
  logger.success(`   → ZIP augšupielādēts: ${remoteZipPath}`);

  // 3. Augšupielādē unzip.php (web saknē, kur tas pieejams pa URL)
  const unzipPhpDir = DOCROOT_SUBDIR ? `${FTP_REMOTE_DIR}/${DOCROOT_SUBDIR}` : FTP_REMOTE_DIR;
  await ensureRemoteDirExists(client, unzipPhpDir);

  const unzipPhpLocal = path.join(__dirname, 'unzip.php');
  const remoteUnzipPath = `${unzipPhpDir}/unzip.php`;
  await client.uploadFrom(unzipPhpLocal, remoteUnzipPath);
  logger.success(`   → unzip.php augšupielādēts: ${remoteUnzipPath}`);

  // 4. Izsauc unzip.php caur HTTP
  logger.info(`\nIzsauc unzip.php uz servera...`);
  const unzipUrl = `${APP_URL}/unzip.php?file=${encodeURIComponent(zipName)}`;
  logger.status(`   → GET ${unzipUrl}`);

  let text;
  try {
    const res = await fetch(unzipUrl);
    text = await res.text();

    if (!res.ok || text.includes('ERROR')) {
      logger.error(`   → Atarhivēšana neizdevās: ${text}`);
      throw new Error(`unzip.php failed: ${text}`);
    }
  } catch (fetchError) {
    logger.error(`Kļūda izsaucot ${unzipUrl}`);
    logger.error(`Iemesls: ${fetchError.message}`);
    if (fetchError.cause) {
      logger.error(`Detalizēti: ${JSON.stringify(fetchError.cause)}`);
    }
    throw fetchError;
  }

  logger.success(`   → Atarhivēšana veiksmīga: ${text.trim()}`);

  // 5. Dzēš lokālo ZIP
  if (DELETE_LOCAL_ZIP_AFTER_UPLOAD && fs.existsSync(zipPath)) {
    fs.unlinkSync(zipPath);
    logger.success(`   → Lokālais ZIP izdzēsts`);
  }
}

// ============================================================================
// TESTA REŽĪMS (pārbauda FTP savienojumu)
// ============================================================================
async function testConnection() {
  const client = new ftp.Client();
  client.ftp.verbose = false;

  logger.divider();
  logger.info('  TEST MODE — pārbauda FTP savienojumu...');
  logger.divider();

  try {
    const password = await getFtpPassword();

    await client.access({
      host: FTP_HOST,
      user: FTP_USER,
      password: password,
      secure: FTP_SECURE,
    });

    const list = await client.list(FTP_REMOTE_DIR);

    logger.divider();
    logger.success('  ✓ Savienojums veiksmīgs!');
    logger.success(`  ✓ Host: ${FTP_HOST}`);
    logger.success(`  ✓ User: ${FTP_USER}`);
    logger.success(`  ✓ Remote dir: ${FTP_REMOTE_DIR} (${list.length} faili/mapes)`);
    logger.divider();
  } catch (err) {
    logger.divider();
    logger.error('  ✗ Savienojums neizdevās!');
    logger.error(`  ✗ ${err.message}`);
    logger.divider();
    process.exit(1);
  } finally {
    client.close();
  }
}

// ============================================================================
// GALVENĀ FUNKCIJA (ZIP vai parastais režīms)
// ============================================================================
async function uploadFolder() {
  if (!FTP_USER) {
    logger.error('Missing FTP_USER configuration. Please check your .env file.');
    process.exit(1);
  }

  const client = new ftp.Client();
  client.ftp.verbose = false;

  try {
    const password = await getFtpPassword();
    const shouldDelete = CLEAN_SERVER_BEFORE_UPLOAD;

    await client.access({
      host: FTP_HOST,
      user: FTP_USER,
      password: password,
      secure: FTP_SECURE,
    });

    logger.success('\nConnected to FTP server');

    if (ZIP_MODE) {
      // --- ZIP REŽĪMS ---
      logger.divider();
      logger.info('  ZIP MODE — arhivē failus...');
      logger.divider();

      if (UPLOAD_ITEMS.length === 0) {
        logger.warn('\nNo items specified for upload. Pievieno UPLOAD_ITEMS sarakstam.');
        return;
      }

      const zipName = getZipName();
      logger.info(`\nVeidojam arhīvu: ${zipName}\n`);
      const zipPath = await createZip(zipName);

      await uploadZipMode(client, zipName, zipPath, shouldDelete);
    } else {
      // --- PARASTAIS REŽĪMS (pa vienam failam) ---
      await ensureRemoteDirExists(client, FTP_REMOTE_DIR);

      if (shouldDelete) {
        // tīrīšana identiska kā ZIP režīmā
        logger.info('\nCleaning remote directory...\n');
        const list = await client.list(FTP_REMOTE_DIR);
        const normalizedExcludes = EXCLUDE_FROM_DELETION.map((n) => n.trim().toLowerCase());

        for (const item of list) {
          const filename = item.name.trim();
          const remotePath = `${FTP_REMOTE_DIR}/${filename}`;
          const isExcluded =
            normalizedExcludes.includes(filename.toLowerCase()) ||
            normalizedExcludes.includes(remotePath.toLowerCase());

          logger.status(`Found remote: "${filename}" → ${remotePath}`);
          if (isExcluded) {
            logger.warn(`   → Skipping excluded: "${filename}"`);
            continue;
          }

          try {
            if (item.type === 2) {
              await client.removeDir(remotePath);
            } else {
              await client.remove(remotePath);
            }
          } catch (err) {
            logger.warn(`   → Could not remove ${remotePath}: ${err.message}`);
          }
        }
        logger.success('\nRemote directory cleaned');
      }

      if (UPLOAD_ITEMS.length === 0) {
        logger.warn('\nNo items specified for upload.');
        return;
      }

      logger.info('\nStarting upload process...\n');

      for (const item of UPLOAD_ITEMS) {
        const uploadContentsOnly = item.endsWith('/') || item.endsWith('/*');
        const baseItem = item.replace(/\/\*?$/, '');
        const localPath = path.join(PROJECT_ROOT, baseItem);

        if (fs.existsSync(localPath)) {
          const stats = fs.statSync(localPath);
          if (stats.isDirectory()) {
            if (uploadContentsOnly) {
              logger.status(`Uploading contents of directory: ${item}`);
              const files = fs.readdirSync(localPath);
              for (const file of files) {
                if (isExcludedFromUpload(file)) {
                  logger.warn(`   → Skipping excluded file: ${file}`);
                  continue;
                }
                const fullLocalPath = path.join(localPath, file);
                const remoteTarget = `${FTP_REMOTE_DIR}/${file}`;
                const fileStats = fs.statSync(fullLocalPath);
                if (fileStats.isDirectory()) {
                  await ensureRemoteDirExists(client, remoteTarget);
                  await client.uploadFromDir(fullLocalPath, remoteTarget);
                  logger.status(`   → Uploaded directory: ${file}`);
                } else {
                  await ensureRemoteDirExists(client, path.dirname(remoteTarget));
                  await client.uploadFrom(fullLocalPath, remoteTarget);
                  logger.status(`   → Uploaded file: ${file}`);
                }
              }
            } else {
              logger.status(`Uploading directory: ${item}`);
              const remoteTarget = `${FTP_REMOTE_DIR}/${baseItem}`;
              await ensureRemoteDirExists(client, remoteTarget);
              const uploadOptions = {
                overwrite: true,
                filter: (filePath) => !isExcludedFromUpload(getBaseName(filePath)),
              };
              await client.uploadFromDir(localPath, remoteTarget, uploadOptions);
              logger.success('   → Directory uploaded successfully');
            }
          } else if (stats.isFile()) {
            if (!EXCLUDE_FROM_UPLOAD.includes(path.basename(item))) {
              logger.status(`Uploading file: ${item}`);
              const remoteTarget = `${FTP_REMOTE_DIR}/${path.basename(item)}`;
              await ensureRemoteDirExists(client, path.dirname(remoteTarget));
              await client.uploadFrom(localPath, remoteTarget);
              logger.success('   → File uploaded successfully');
            } else {
              logger.warn(`Skipping excluded file: ${item}`);
            }
          }
        } else {
          // Mēģina wildcard
          const baseDir = path.dirname(localPath);
          if (fs.existsSync(baseDir)) {
            const files = fs.readdirSync(baseDir);
            const regex = new RegExp(`^${path.basename(item).replace(/\./g, '\\.').replace(/\*/g, '.*')}`);
            const matchingFiles = files.filter((file) => regex.test(file) && !EXCLUDE_FROM_UPLOAD.includes(file));
            for (const file of matchingFiles) {
              const filePath = path.join(baseDir, file);
              logger.status(`Uploading wildcard file: ${file}`);
              const remoteTarget = `${FTP_REMOTE_DIR}/${file}`;
              await ensureRemoteDirExists(client, path.dirname(remoteTarget));
              await client.uploadFrom(filePath, remoteTarget);
              logger.success('   → File uploaded successfully');
            }
          } else {
            logger.error(`Skipping (not found): ${item}`);
          }
        }
      }
    }

    // Noslēguma paziņojums
    console.log('\n');
    logger.divider();
    logger.success('               UPLOAD COMPLETED SUCCESSFULLY!');
    logger.info('      All selected files and folders have been uploaded');
    logger.divider();
    console.log('');
  } catch (err) {
    logger.error('\nFTP upload failed:');
    logger.error(err.message);
    process.exit(1);
  } finally {
    client.close();
  }
}

// ============================================================================
// START
// ============================================================================
if (TEST_MODE) {
  testConnection();
} else {
  uploadFolder();
}
