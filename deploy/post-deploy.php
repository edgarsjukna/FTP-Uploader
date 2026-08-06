<?php
// post-deploy.php — izpilda pēc ZIP atarhivēšanas, tad tiek automātiski dzēsts
// Novieto projekta saknē pirms deploy, tiks izpildīts un dzēsts automātiski

// Izpilda pēc ZIP atarhivēšanas, tiek automātiski dzēsts
$artisan = dirname(__DIR__) . '/artisan';

function run(string $cmd): void {
    echo "» {$cmd}\n";
    passthru($cmd, $code);
    if ($code !== 0) {
        echo "✗ Kļūda: {$cmd}\n";
        // artisan up lai neliek serveri stuck maintenance mode
        passthru("php {$GLOBALS['artisan']} up");
        exit(1);
    }
}

// Maintenance mode
run("php {$artisan} down --refresh=15 --retry=10");

// Notīra veco keš
run("php {$artisan} optimize:clear");

// Migrācijas
run("php {$artisan} migrate --force");

// Atjauno keš uz servera
run("php {$artisan} config:cache");
run("php {$artisan} route:cache");
run("php {$artisan} view:cache");
run("php {$artisan} event:cache");
run("php {$artisan} optimize");

// Atpakaļ online
run("php {$artisan} up");

echo "✓ post-deploy izpildīts\n";
