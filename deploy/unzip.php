<?php
// unzip.php — augšupielādē kopā ar ZIP, izpilda, tad tiek automātiski dzēsts
// Universāls — projekta specifiskās komandas iet post-deploy.php failā

// Drošība: atļauj tikai deploy.zip vai deploy_YYYY-MM-DD_HH-MM.zip failus
$file = $_GET['file'] ?? '';
if (!$file || !preg_match('/^(deploy\.zip|deploy_[\d\-_]+\.zip)$/', $file)) {
    http_response_code(400);
    echo "ERROR: Nederīgs faila nosaukums.";
    exit;
}

// Drošība: novērš path traversal uzbrukumus
$file = basename($file);

// Universāli: vispirms meklē šajā mapē (statiskā lapa), tad vecākmapē (Laravel /public)
$zipPath = realpath(__DIR__ . '/' . $file);
if (!$zipPath || !file_exists($zipPath)) {
    $zipPath = realpath(__DIR__ . '/../' . $file);
}
if (!$zipPath || !file_exists($zipPath)) {
    http_response_code(404);
    echo "ERROR: ZIP fails nav atrasts: $file";
    exit;
}

// Izpako tajā pašā mapē, kur atrodas deploy.zip (= FTP_REMOTE_DIR)
$base = dirname($zipPath) . '/';

// Izpako ZIP
$zip = new ZipArchive();
$result = $zip->open($zipPath);
if ($result !== true) {
    http_response_code(500);
    echo "ERROR: Nevar atvērt ZIP (kods: $result)";
    exit;
}
$zip->extractTo($base);
$zip->close();
echo "✓ Atarhivēti faili no $file\n";

// Izdzēš ZIP
unlink($zipPath);
echo "✓ ZIP izdzēsts\n";

// Attīra bojātos symlinks (faili kas vajadzētu būt symlinkam)
$symlinks = [
    __DIR__ . '/storage' => $base . 'storage/app/public',
    // Pievieno citus symlinkus šeit ja vajag
];
foreach ($symlinks as $link => $target) {
    if ((file_exists($link) || is_link($link)) && !is_link($link)) {
        unlink($link);
        echo "✓ Bojāts symlink noņemts: $link\n";
    }
    if (!is_link($link) && file_exists($target)) {
        symlink($target, $link);
        echo "✓ Symlink izveidots: $link\n";
    }
}

// Izpilda projekta specifisko post-deploy skriptu ja eksistē
$postDeploy = $base . 'deploy/post-deploy.php';
if (file_exists($postDeploy)) {
    echo "✓ Izpilda post-deploy.php\n";
    require $postDeploy;
    unlink($postDeploy);
    echo "✓ post-deploy.php izdzēsts\n";
}

// Izdzēš pašu sevi
unlink(__FILE__);
echo "✓ unzip.php izdzēsts\n";
