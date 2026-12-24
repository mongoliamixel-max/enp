# PHP шилжилт ба ирцийн автоматжуулалт — явцын тэмдэглэл

> Тасалдсан тохиолдолд дараагийн session энэ файлаас үргэлжлүүлнэ. Нууц үг, түлхүүр, хувийн мэдээлэл энд бичихгүй.

## Одоогийн төлөв (2026-12-24)

| Шат | Төлөв |
|---|---|
| 1. Тасалдсан ажлыг сэргээх | ✅ Шалгасан: өмнөх session **код бичээгүй** (зөвхөн уншсан). Timely боломжийн шинжилгээ дууссан → `docs/timely-capability-matrix.md`. Хэрэгжүүлэлт D3-ын дагуу PHP-д (шат 10) |
| 2. Inventory | ✅ `docs/php-migration-inventory.md` |
| 3. Салбар | ✅ `php-migration` (`main` хөндөгдөөгүй) |
| 4. React + Vite суурь | ✅ Vite/TS/Tailwind, alias, API клиент (CSRF, 401, огноо сэргээх), action adapter, refresh bus, router (бүх зам + `/management/compliance`), layout, session guard, бүх хуудас API-аас өгөгдөл авдаг. `npm run build` → `php-app/frontend/dist` |
| 5. PHP API суурь | ✅ Router, Kernel, JSON хариу, алдааны боловсруулалт, CSRF, rate limit (файлд), audit, redact |
| 6. DB + нэвтрэлт | ✅ PDO (UTC, ms), DATABASE_URL задлагч, bcrypt нийцтэй, Next.js сесс нийцтэй, login/logout/me/нууц үг солих, албадан солих gate |
| 7. Ажилтан, эрх | ✅ PHP API + React: Dashboard, Employees, EmployeeNew, Employee, Permissions, AuditLogs, Settings, Tasks |
| 8. Ажил, хүсэлт | ✅ PHP: Tasks, Requests, Directory, Outbox::enqueue, Rules, Templates, Settings; React: нүүр, ажлууд, даалгавар, хүсэлт, мэдэгдлийн inbox, `/n/{id}` |
| 9. Timely | ✅ PHP API + React `TimelyPage` (зөвхөн баримтжсан endpoint, API түлхүүр зөвхөн серверийн .env-д) |
| 10. Ирцийн автомат | ✅ `Automation/Attendance` (сануулга) + `Automation/Compliance` (A–E, F/G/H боломжгүй гэж тэмдэглэсэн, I хэсэгчлэн), локал баталгаажсан хуваарь, `database/migrations/20261225_001_attendance_compliance.sql` (зөвхөн CREATE TABLE IF NOT EXISTS), `cron/migrate.php`, React `CompliancePage`, анхдагчаар унтраалттай + dry run |
| 11. BTGT | ✅ PHP (Urls/Http/Client/Parse/Decimal/Store/Classify/Sync/Analytics/Export/Explorer) + React tab-ууд API руу хөрвүүлсэн (`SalesAnalyticsPage`, `InvoicePage`) |
| 12. Notification Center | ✅ PHP API + React: Center, New, Edit, Rules, Devices, History |
| 13. Web Push | ✅ PHP (`WebPush`, `PushController`, endpoint allowlist, 404/410 цуцлах) |
| 14. Cron | ✅ `Jobs/Scheduler` + `cron/jobs.php` (CLI-only guard, `--dry-run`, `--check`, `CRON_ENABLED=false`, lock, хугацааны хязгаар, давталтгүй) + `cron/.htaccess` |
| 15. Тест | 🟡 PHPUnit 87/854, vitest 14, tsc, build ✅ |
| 16. Багцлах | ⬜ |
| 17. Баримт | ⬜ |

## Орчин

- PHP 8.3.38 NTS (winget, хэрэглэгчийн хавтас), Composer 2.11.4 (installer гарын үсэг шалгасан).
  Зам: `%LOCALAPPDATA%\Microsoft\WinGet\Packages\PHP.PHP.NTS.8.3_Microsoft.Winget.Source_8wekyb3d8bbwe\` (`php.exe`, `composer.phar`, `composer.bat`). Шинэ терминалд PATH-д байна.
- `php.ini` (тэр хавтаст): curl, fileinfo, gd, gmp, intl, mbstring, openssl, pdo_mysql, sodium, zip, bcmath; `date.timezone = Asia/Ulaanbaatar`.
- Composer platform: PHP 8.3.0. Сангууд: minishlink/web-push 9.0.4, phpoffice/phpspreadsheet 3.10.11, phpunit 11.5 (dev).
- `composer check-platform-reqs --no-dev` шаардах өргөтгөл: ctype, curl, dom, fileinfo, gd, iconv, json, libxml, mbstring, openssl, pdo, pdo_mysql, simplexml, xml, xmlreader, xmlwriter, zip, zlib. (**gmp, sodium шаардлагагүй**)

## Тест

```bash
# Git Bash, төслийн үндсэн хавтаснаас (TEST_DATABASE_URL-ийг .env-ээс _test нэртэйгээр гаргана; хэвлэхгүй)
export TEST_DATABASE_URL="$(node -e "require('dotenv').config({quiet:true});const u=process.env.DATABASE_URL||'';process.stdout.write(u.replace(/\/([A-Za-z0-9_]+)(\?.*)?$/,(m,db,q)=>'/mixel_todo_test'+(q||'')))")"
cd php-app/backend && php vendor/bin/phpunit
```

Сүүлийн үр дүн: **87 тест, 854 assertion — бүгд амжилттай** (+ PagesApiTest 3, ComplianceTest 6). Frontend: `npx tsc --noEmit`, `npx vitest run` (14), `npm run build` амжилттай. BTGT/Timely тестүүд зөвхөн fixture/MOCK — бодит хүсэлт илгээхгүй.

## Хийгдсэн файлууд (php-app/backend)

`composer.json/lock`, `phpunit.xml`, `bootstrap.php`, `public/index.php`, `routes/api.php`,
`app/Kernel.php`, `app/Http/{Request,Response,Router,HttpError}.php`, `app/Security/{Csrf,RateLimiter}.php`,
`app/Support/{Env,Db,Clock,Uuid,Audit,Links,Redact}.php`, `app/Auth/{Actor,Access,Passwords,Sessions,AuthService}.php`,
`app/Controllers/AuthController.php`, `tests/{bootstrap.php,DbTestCase.php,Unit/FoundationTest.php,Integration/AuthTest.php}`.

## Олдсон, засварласан

- PHP `trim()` NUL тэмдэгтийг арилгадаг тул `safeAppPath("/tasks\0")` нэвтэрч байсан → зөвхөн хоосон зай trim хийдэг болгосон (тестээр илэрсэн).

## Дараагийн яг алхам

1. Шат 16: `npm run package:cpanel` → `enp-php-production.zip` (public/ + private/), production `composer install --no-dev`, нийцлийн шалгагч (нууцгүй).
2. Шат 17: `docs/CPANEL_PHP_DEPLOYMENT_MN.md`, production `.env.example`.
3. Эцсийн тайлан.

## Шийдвэр хүлээж буй

- Байхгүй (D1–D6 — `docs/php-migration-decisions.md`).

## Мэдэгдэж буй асуудал

- IDE дээр `.env.example`-ийн хадгалаагүй/хуучин хувилбарт жинхэнэ мэт түлхүүр харагдсан. Диск болон git түүхэнд **байхгүй** (шалгасан). Тэр буферийг хадгалахгүй байх.
- Checkpoint commit-ууд `php-migration` салбарт (push хийхгүй).
