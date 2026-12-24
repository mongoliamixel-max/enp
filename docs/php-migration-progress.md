# PHP шилжилт ба ирцийн автоматжуулалт — явцын тэмдэглэл

> Тасалдсан тохиолдолд дараагийн session энэ файлаас үргэлжлүүлнэ. Нууц үг, түлхүүр, хувийн мэдээлэл энд бичихгүй.

## Одоогийн төлөв (2026-12-24)

| Шат | Төлөв |
|---|---|
| 1. Тасалдсан ажлыг сэргээх | ✅ Шалгасан: өмнөх session **код бичээгүй** (зөвхөн уншсан). Timely боломжийн шинжилгээ дууссан → `docs/timely-capability-matrix.md`. Хэрэгжүүлэлт D3-ын дагуу PHP-д (шат 10) |
| 2. Inventory | ✅ `docs/php-migration-inventory.md` |
| 3. Салбар | ✅ `php-migration` (`main` хөндөгдөөгүй) |
| 4. React + Vite суурь | 🟡 Vite/TS/Tailwind, alias (`next/link`, `next/navigation` shim), API клиент (CSRF, 401, огноо сэргээх), action adapter, refresh bus, router (бүх 29 зам), App/Management layout, session guard, login/activate/account/нууц үг хуудсууд. Management хуудсууд шат 7–12-т |
| 5. PHP API суурь | ✅ Router, Kernel, JSON хариу, алдааны боловсруулалт, CSRF, rate limit (файлд), audit, redact |
| 6. DB + нэвтрэлт | ✅ PDO (UTC, ms), DATABASE_URL задлагч, bcrypt нийцтэй, Next.js сесс нийцтэй, login/logout/me/нууц үг солих, албадан солих gate |
| 7. Ажилтан, эрх | 🟡 PHP API ✅ (`ManagementController`: dashboard, ажилтан CRUD/эрх/хамрах хүрээ/идэвхгүй болгох, хэлтэс, эрхийн хуудас, audit, тохиргоо, ажлын тойм; `PasswordAdmin` step-up, сесс/push цуцлах). React хуудсууд ⬜ |
| 8. Ажил, хүсэлт | ✅ PHP: Tasks, Requests, Directory, Outbox::enqueue, Rules, Templates, Settings; React: нүүр, ажлууд, даалгавар, хүсэлт, мэдэгдлийн inbox, `/n/{id}` |
| 9. Timely | 🟡 PHP API ✅ (`TimelyController`, Sync, SyncPreview, тест/идэвхжүүлэх/allowlist/дахин илгээх; зөвхөн баримтжсан endpoint). React хуудас ⬜ |
| 10. Ирцийн автомат | 🟡 `Automation/Attendance` (A–E дүрэм, dry run, анхдагчаар унтраалттай) ✅; локал хуваарийн нэмэлт SQL/UI ⬜ |
| 11. BTGT | 🟡 PHP ✅: Urls (SSRF/зөвхөн унших), Http (cookie jar, гар чиглүүлэлт, 429), Client (CAPTCHA/MFA зогсоно, шифрлэгдсэн сесс v2), Parse (DomCrawler), Decimal, Store, Classify, Sync (DB queue, lock), Analytics, Export (PhpSpreadsheet), Explorer, `BtgtController` + маршрут. React tab-ууд API руу ⬜ |
| 12. Notification Center | 🟡 PHP API ✅ (center/new/edit/rules/devices/history, хуваарьт мэдэгдэл, Dispatcher). React хуудас ⬜ |
| 13. Web Push | ✅ PHP (`WebPush`, `PushController`, endpoint allowlist, 404/410 цуцлах) |
| 14. Cron | 🟡 `Jobs/Scheduler` (lock, dry run, алхмууд) ✅; `cron/jobs.php` CLI ⬜ |
| 15–17 | ⬜ |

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

Сүүлийн үр дүн: **78 тест, 596 assertion — бүгд амжилттай** (Unit: Foundation, Services, Btgt 17; Integration: Auth, Work, Management 10, Btgt 8). BTGT тестүүд зөвхөн ариутгасан fixture ашиглана — бодит BTGT хүсэлт илгээхгүй.

## Хийгдсэн файлууд (php-app/backend)

`composer.json/lock`, `phpunit.xml`, `bootstrap.php`, `public/index.php`, `routes/api.php`,
`app/Kernel.php`, `app/Http/{Request,Response,Router,HttpError}.php`, `app/Security/{Csrf,RateLimiter}.php`,
`app/Support/{Env,Db,Clock,Uuid,Audit,Links,Redact}.php`, `app/Auth/{Actor,Access,Passwords,Sessions,AuthService}.php`,
`app/Controllers/AuthController.php`, `tests/{bootstrap.php,DbTestCase.php,Unit/FoundationTest.php,Integration/AuthTest.php}`.

## Олдсон, засварласан

- PHP `trim()` NUL тэмдэгтийг арилгадаг тул `safeAppPath("/tasks\0")` нэвтэрч байсан → зөвхөн хоосон зай trim хийдэг болгосон (тестээр илэрсэн).

## Дараагийн яг алхам

1. React management хуудсууд (`php-app/frontend/src/pages/management/`): Dashboard, Employees, EmployeeNew, Employee, Permissions, AuditLogs, Settings, Tasks, Timely, notifications/*, sales-analytics (tab-ууд `GET /api/management/sales-analytics?tab=…`), invoice — router-т холбох.
2. Шат 14: `cron/jobs.php` (CLI-only, `--dry-run`, lock, хязгаартай).
3. Шат 10 үлдэгдэл, 15 (frontend тест/build), 16 (`package:cpanel` ZIP, SQL migration, compatibility checker), 17 (`docs/CPANEL_PHP_DEPLOYMENT_MN.md`, `.env.example`).

## Шийдвэр хүлээж буй

- Байхгүй (D1–D6 — `docs/php-migration-decisions.md`).

## Мэдэгдэж буй асуудал

- IDE дээр `.env.example`-ийн хадгалаагүй/хуучин хувилбарт жинхэнэ мэт түлхүүр харагдсан. Диск болон git түүхэнд **байхгүй** (шалгасан). Тэр буферийг хадгалахгүй байх.
- Checkpoint commit-ууд `php-migration` салбарт (push хийхгүй).
