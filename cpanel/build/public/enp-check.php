<?php

declare(strict_types=1);

/*
 * Mixel — хостингийн нийцэл шалгагч (суулгах үед нэг удаа нээгээд УСТГАНА).
 * https://enp.mn/enp-check.php
 *
 * Зөвхөн PHP хувилбар болон өргөтгөл байгаа эсэхийг (тийм/үгүй) харуулна.
 * .env-ийн агуулгыг уншихгүй (зөвхөн байгаа эсэх), өгөгдлийн санд холбогдохгүй, phpinfo(), орчны хувьсагч,
 * нууц үг, түлхүүр, серверийн зам хэзээ ч харуулахгүй.
 * Бүрэн шалгалт (DB, migration, тохиргоо): cron-оор `php .../cron/jobs.php --check`.
 */

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex');

$required = ['ctype', 'curl', 'dom', 'fileinfo', 'gd', 'iconv', 'json', 'libxml', 'mbstring', 'openssl', 'pdo', 'pdo_mysql', 'simplexml', 'xml', 'xmlreader', 'xmlwriter', 'zip', 'zlib'];
$optional = ['gmp', 'bcmath', 'intl', 'sodium'];

$rows = [['PHP 8.3 буюу шинэ (одоо ' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION . ')', version_compare(PHP_VERSION, '8.3.0', '>='), true]];
foreach ($required as $e) {
    $rows[] = ["ext-$e", extension_loaded($e), true];
}
foreach ($optional as $e) {
    $rows[] = ["ext-$e (заавал биш)", extension_loaded($e), false];
}
$private = getenv('MIXEL_PRIVATE_DIR') ?: dirname(__DIR__) . '/enp-private/backend';
$rows[] = ['Хувийн хавтас (enp-private/backend) олдсон', is_file($private . '/bootstrap.php'), true];
$rows[] = ['vendor/ (Composer сангууд) олдсон', is_file($private . '/vendor/autoload.php'), true];
// Same places as App\Support\Env::candidates(); only "found / not found" is shown.
$home = dirname($private, 2);
$pointer = is_file(dirname($private) . '/env-path') ? trim((string) file(dirname($private) . '/env-path')[0]) : '';
$env = '';
foreach (array_filter([getenv('MIXEL_ENV_FILE') ?: '', $pointer, $home . '/repositories/enp/.env', dirname($private) . '/.env']) as $e) {
    if (is_file($e)) {
        $env = $e;
        break;
    }
}
$rows[] = ['.env файл олдсон (repositories/enp/.env эсвэл enp-private/.env)', $env !== '', true];
$rows[] = ['.env файлыг PHP уншиж чадна', $env !== '' && is_readable($env), true];
$rows[] = ['.env-ийн эрх 600 (бусад хэрэглэгч уншихгүй)', $env !== '' && (fileperms($env) & 077) === 0, false];
$rows[] = ['.env нийтийн хавтаст БАЙХГҮЙ', !is_file(__DIR__ . '/.env'), true];
$rows[] = ['storage/ бичигдэх эрхтэй', is_dir($private . '/storage') && is_writable($private . '/storage'), true];
$rows[] = ['api/index.php байна', is_file(__DIR__ . '/api/index.php'), true];

$bad = count(array_filter($rows, fn ($r) => $r[2] && !$r[1]));
?><!doctype html>
<html lang="mn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Mixel — нийцэл шалгах</title>
<style>body{font-family:system-ui,sans-serif;max-width:640px;margin:2rem auto;padding:0 1rem;color:#1a1a1a}li{padding:.25rem 0}.ok{color:#15803d}.bad{color:#b91c1c;font-weight:600}.opt{color:#737373}.box{padding:.75rem 1rem;border-radius:8px;margin:1rem 0}</style></head>
<body>
<h1>Mixel — хостингийн нийцэл</h1>
<div class="box" style="background:<?= $bad ? '#fee2e2' : '#dcfce7' ?>"><?= $bad ? "Дутуу зүйл: $bad. Доорх улаан мөрүүдийг cPanel → Select PHP Version / File Manager-ээр засна уу." : 'Бүх шаардлага хангагдсан.' ?></div>
<ul>
<?php foreach ($rows as [$name, $ok, $req]): ?>
<li class="<?= $ok ? 'ok' : ($req ? 'bad' : 'opt') ?>"><?= $ok ? '✔' : ($req ? '✘' : '–') ?> <?= htmlspecialchars($name, ENT_QUOTES) ?></li>
<?php endforeach; ?>
</ul>
<p><strong>Шалгаж дуусаад энэ файлыг (enp-check.php) File Manager-ээс устгана уу.</strong></p>
</body></html>
