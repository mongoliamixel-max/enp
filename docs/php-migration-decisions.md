# PHP шилжилтийн шийдвэрүүд

| # | Огноо | Шийдвэр | Шалтгаан / эх сурвалж |
|---|---|---|---|
| D1 | 2026-12-24 | Production PHP **8.3+** (enp.mn, MultiPHP Manager) — хэрэглэгч баталгаажуулсан | Composer `config.platform.php` = 8.3 |
| D2 | 2026-12-24 | cPanel Application Manager-т Node.js **байхгүй** (хэрэглэгч шалгасан) → PHP руу шилжинэ | Хостингийн хязгаарлалт |
| D3 | 2026-12-24 | Ирцийн зөрчлийн автоматжуулалтыг **зөвхөн PHP**-д хийнэ (Next.js-д давхар бичихгүй) | Хэрэглэгчийн сонголт; давхар ажил багасгах |
| D4 | 2026-12-24 | Локал хөгжүүлэлтэд PHP 8.3 + Composer (winget, хэрэглэгчийн зөвшөөрлөөр) | PHP тест, `vendor/`, ZIP бэлтгэх |
| D5 | 2026-12-24 | Timely-д ажлын хуваарь, хүсэлтийн төлөв, батлагч байхгүй → локал хуваарь; F/G/H дүрэм боломжгүй гэж тэмдэглэнэ | `docs/timely-capability-matrix.md` |
| D6 | 2026-12-24 | Хүнд framework ашиглахгүй: PDO + Composer, жижиг router | Даалгаврын §8 |
| D7 | 2026-12-24 | BTGT HTML задлалт: cheerio-гийн оронд **symfony/dom-crawler + css-selector** (MIT, нэмэлт PHP өргөтгөлгүй — dom/libxml) | Ижил CSS selector, header-ээр багана олох логик хэвээр |
| D8 | 2026-12-24 | BTGT сессийн шифр: PHP-д scrypt байхгүй тул шинэ формат **"v2"** (AES-256-GCM, HKDF-SHA256 түлхүүр, мөн BTGT_SESSION_ENCRYPTION_KEY). Node-ийн "v1" сесс уншигдахгүй → `null` → тохируулсан бүртгэлээр дахин нэвтэрнэ (өгөгдөл алдагдахгүй) | Хостингийн PHP-д нэмэлт өргөтгөл шаардахгүй |
| D9 | 2026-12-24 | Мөнгөн дүнг float-гүй: жижиг цэвэр-PHP `App\Btgt\Decimal` (bcmath заавал биш) | Хостинг дээр bcmath баталгаагүй |
| D10 | 2026-12-24 | Node-ийн `continueActiveSync` (урт процесс) порт хийгдээгүй: cron бүр **нэг** хязгаартай багц; дараагийн cron үргэлжлүүлнэ | Shared hosting дээр урт процесс/хязгааргүй давталт хориотой |
| D11 | 2026-12-24 | Excel экспорт: ExcelJS stream-ийн оронд PhpSpreadsheet → хувийн temp файл → stream, дараа нь устгана | Ижил sheet/багана/формат, формула-injection хамгаалалт |
| D12 | 2026-12-24 | Ирцийн хяналтын шинэ 4 хүснэгт (`attendance_schedules`, `attendance_schedule_assignments`, `attendance_compliance_results`, `schema_migrations`) — Prisma schema-д нэмэхгүй, зөвхөн PHP. `App\Support\Migrations` нь DROP/TRUNCATE/DELETE/UPDATE/ADD-гүй ALTER-ийг татгалзана; `cron/migrate.php` эсвэл phpMyAdmin импорт | Одоо байгаа өгөгдөлд хүрэхгүй, давтан ажиллуулахад аюулгүй |
| D13 | 2026-12-24 | Timely ажлын хуваарь өгдөггүй тул хуваарийг админ локалд үүсгэж ажилтан бүрт "шалгасан" баталгаатайгаар ононо; баталгаажаагүй ажилтныг шалгахгүй. F/G/H дүрэм API-д өгөгдөлгүй тул "боломжгүй" гэж харуулна | Зохиомол Timely endpoint/талбар хэрэглэхгүй |
