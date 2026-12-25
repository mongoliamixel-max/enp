# Mixel To-Do (PHP хувилбар) — Datacom WebHost Pro (cPanel) дээр байршуулах

Энэ заавар нь **React + PHP** хувилбарыг `https://enp.mn` дээр байршуулна.
Сервер дээр **Node.js, npm, SSH, Terminal, Application Manager шаардлагагүй**: бүх зүйлийг
cPanel-ийн **File Manager, MultiPHP Manager, Select PHP Version, phpMyAdmin, Cron Jobs, SSL/TLS Status**
хэрэгслээр хийнэ. Composer-ийн сангууд (`vendor/`) болон React build ZIP дотор бэлэн орсон.

> ⚠️ **Имэйлийн DNS-д хүрэхгүй.** `mail.mn`-ийн MX, SPF, DKIM, SMTP, IMAP болон бусад имэйлийн
> DNS бичлэгийг энэ ажлын явцад **огт өөрчлөхгүй**. Zone Editor-т юу ч засах шаардлагагүй.

## Агуулга

| # | Сэдэв | # | Сэдэв |
|---|---|---|---|
| 1 | PHP хувилбар (MultiPHP Manager) | 15 | PHP API зам |
| 2 | PHP өргөтгөл | 16 | .htaccess |
| 3 | Одоогийн аппын нөөц | 17 | HTTPS |
| 4 | ZIP-ийг компьютер дээр бэлтгэх | 18 | Cron Jobs |
| 5 | File Manager-ээр upload | 19 | Алдаа шалгах |
| 6 | ZIP задлах | 20 | Нэвтрэлт шалгах |
| 7 | Public / private салгах | 21 | Timely шалгах |
| 8 | enp.mn document root | 22 | BTGT шалгах |
| 9 | Production `.env` | 23 | Гар мэдэгдэл шалгах |
| 10 | `mixel_mixel_todo` сан | 24 | Товлосон мэдэгдэл шалгах |
| 11 | `mixel_app` хэрэглэгч | 25 | PWA шалгах |
| 12 | Сан импортлох (шаардлагатай үед) | 26 | Дараагийн шинэчлэлт |
| 13 | Одоогийн бичлэгийг хадгалах | 27 | Өмнөх хувилбар руу буцаах |
| 14 | phpMyAdmin-аар SQL migration | — | Хавсралт: cron дэлгэрэнгүй, асуудал шийдэх |

## Эцсийн бүтэц (сервер дээр)

```
/home/mixel/
├── Notification/                ← enp.mn-ийн document root (НИЙТИЙН)
│   ├── .htaccess                ← HTTPS, SPA fallback, /api → api/index.php, хамгаалалт
│   ├── index.html, offline.html, sw.js, manifest.webmanifest
│   ├── assets/  icons/  brand/  ← React build (hash-тай файлууд)
│   ├── api/index.php            ← цорын ганц PHP оролт (хувийн backend-ийг дуудна)
│   └── enp-check.php            ← нийцэл шалгагч (шалгаад УСТГАНА)
└── enp-private/                 ← ХУВИЙН (вэбээс хандах боломжгүй)
    ├── .env                     ← production тохиргоо (зөвхөн энд, эрх 600)
    ├── .env.example
    ├── .htaccess                ← "Require all denied" (нөөц хамгаалалт)
    ├── docs/CPANEL_PHP_DEPLOYMENT_MN.md
    └── backend/
        ├── app/ routes/ config/ bootstrap.php composer.json composer.lock
        ├── vendor/              ← Composer production сангууд (--no-dev)
        ├── cron/jobs.php        ← cron runner (зөвхөн CLI)
        ├── cron/migrate.php     ← аюулгүй SQL migration runner (зөвхөн CLI)
        ├── database/migrations/ ← шинэ хүснэгтийн SQL (устгах үйлдэлгүй)
        ├── database/prisma/     ← хуучин санд дутуу байж болох нэмэлт migration (лавлах)
        ├── database/schema/     ← ХООСОН санд зориулсан бүрэн бүтэц (лавлах)
        └── storage/             ← cache, rate limit, logs (бичих эрхтэй)
            └── logs/            ← php-error.log, cron.log
```

`api/index.php` хувийн backend-ийг дараах дарааллаар хайна: `MIXEL_PRIVATE_DIR` орчны хувьсагч →
`/home/mixel/enp-private/backend` (document root-ийн эцэг хавтас + `enp-private/backend`).
`.env`-ийг `/home/mixel/enp-private/.env`-ээс уншина (эсвэл `MIXEL_ENV_FILE`).

---

## 1. PHP хувилбар шалгах (MultiPHP Manager)

1. cPanel → **Software → MultiPHP Manager**.
2. Жагсаалтаас **enp.mn**-ийг олж, *PHP Version* баганыг харна.
3. **PHP 8.3** (эсвэл 8.4) биш бол enp.mn-ийн чагтыг тэмдэглэж → баруун дээд талын
   *PHP Version* жагсаалтаас **ea-php83** (эсвэл *PHP 8.3*) → **Apply**.
4. *Select PHP Version* (CloudLinux) хэрэгсэл байвал тэнд ч **8.3**-ыг сонгоно (хоёр хэрэгсэл хоёулаа
   байвал MultiPHP Manager-т **inherit / alt-php** гэж харагдвал Select PHP Version-ий тохиргоо үйлчилнэ).

> Вэбийн PHP ба cron-ийн (CLI) PHP **өөр байж болно**. CLI хувилбарыг 18-р хэсэгт тусад нь шалгана.

## 2. PHP өргөтгөл шалгах

**Шаардлагатай:** ctype, curl, dom, fileinfo, gd, iconv, json, libxml, mbstring, openssl, pdo,
pdo_mysql, simplexml, xml, xmlreader, xmlwriter, zip, zlib.
**Заавал биш (байвал сайн):** gmp, bcmath (Web Push хурдасна), intl, sodium.

1. cPanel → **Software → Select PHP Version** → **Extensions** таб.
2. Дээрх шаардлагатай өргөтгөлүүдийн чагтыг идэвхжүүлнэ (ихэнх нь анхнаасаа идэвхтэй). Өөрчлөлт шууд хадгалагдана.
   *(Select PHP Version байхгүй бол: MultiPHP INI Editor-оос өргөтгөл асаах боломжгүй — Datacom-ын тусламжид
   «ea-php83-д pdo_mysql, gd, zip, intl, gmp идэвхжүүлж өгнө үү» гэж хүсэлт илгээнэ.)*
3. Файлуудыг байршуулсны дараа (7-р алхам) **`https://enp.mn/enp-check.php`** нээнэ:
   бүх мөр ✔ ногоон байх ёстой. Энэ хуудас зөвхөн PHP хувилбар болон өргөтгөл, хавтас байгаа эсэхийг
   (тийм/үгүй) харуулна — нууц үг, зам, орчны хувьсагч, phpinfo харуулахгүй.
4. **Шалгаж дуусаад `enp-check.php`-г File Manager-ээс устгана.**

## 3. Одоогийн аппын нөөц авах

Юуг ч өөрчлөхөөс **өмнө**:

1. **Файлын нөөц:** cPanel → **File Manager** → `/home/mixel` → `Notification` хавтас дээр баруун товч →
   **Compress** → *Zip Archive* → нэр `Notification-backup-YYYYMMDD.zip` → Compress. Үүссэн zip-ийг сонгоод
   **Download** (компьютер дээрээ хадгална).
2. **Сангийн нөөц:** cPanel → **phpMyAdmin** → зүүн талаас `mixel_mixel_todo` → **Export** →
   *Quick*, *Format: SQL* → **Export**. Файлыг компьютер дээрээ хадгална.
   (Эсвэл cPanel → **Backup** → *Download a MySQL Database Backup* → `mixel_mixel_todo`.)
3. Хуучин Next.js аппын `.env`-ийг (хаана ч байсан) аюулгүй газар хадгална — дараагийн алхамд
   `APP_SECRET`, VAPID түлхүүр, Timely/BTGT утгуудыг **яг хэвээр** нь хуулна.
4. cPanel → **Backup** → *Download a Full Account Backup* (заавал биш, гэхдээ зөвлөнө).

## 4. ZIP-ийг компьютер дээр бэлтгэх

Хөгжүүлэгчийн компьютер дээр (Node.js 20+ / npm, PHP 8.3 + Composer суусан), төслийн хавтаснаас:

```powershell
cd php-app\frontend
npm ci                 # зөвхөн анх удаа эсвэл package-lock өөрчлөгдсөн үед
npm run package:cpanel
```

Скрипт дараахыг хийнэ: TypeScript шалгалт + React build → PHP backend хуулах →
`composer install --no-dev --optimize-autoloader` → `composer check-platform-reqs --no-dev` (PHP 8.3) →
аюулгүй байдлын шалгалт (жинхэнэ `.env`, нууц утга, PEM түлхүүр, dev сан, `node_modules`, `.git`,
Next.js эх код, устгах SQL байвал **зогсоно**) → ZIP.

Үр дүн:
- `php-app/release/enp-php-production.zip` — байршуулах багц (`public/` + `private/`)
- `php-app/release/enp-php-production.sha256` — шалгах нийлбэр
- `php-app/release/enp-php-production.files.txt` — доторх файлын жагсаалт

> ZIP-д `.env` **ороогүй**. Түүнийг сервер дээр 9-р алхамд үүсгэнэ.

## 5. File Manager-ээр upload хийх

1. cPanel → **File Manager** → `/home/mixel` (home; **`Notification` дотор БИШ**).
2. **+ Folder** → `enp-release-YYYYMMDD` (жишээ: `enp-release-20261225`) → тэр хавтсанд орно.
3. **Upload** → `enp-php-production.zip` сонгоно → 100% болтол хүлээнэ → *Go Back*.

## 6. ZIP задлах

1. `enp-php-production.zip` дээр баруун товч → **Extract** → зам `/home/mixel/enp-release-YYYYMMDD` → *Extract Files*.
2. Дотор нь `public/` ба `private/` хоёр хавтас гарна. ZIP файлыг устгаж болно.
3. File Manager → баруун дээд **Settings** → **Show Hidden Files (dotfiles)** чагтыг идэвхжүүлнэ
   (`.htaccess`, `.env.example` харагдана).

## 7. Public ба private файлыг салгах

**Анх удаа суулгах үед:**

1. **Хувийн хэсэг:** `/home/mixel/enp-release-YYYYMMDD/private` хавтсыг **Rename** → зам нь
   `/home/mixel/enp-private` болохоор зөөнө (*Move* → `/home/mixel/enp-private`). Шалгах:
   `/home/mixel/enp-private/backend/bootstrap.php` байх ёстой.
2. **Нийтийн хэсэг:** одоогийн `/home/mixel/Notification`-ийг **Rename** → `Notification.prev-YYYYMMDD`
   (3-р алхамд нөөцөлсөн; буцаахад хэрэгтэй). Дараа нь `/home/mixel/enp-release-YYYYMMDD/public`-ийг
   **Rename/Move** → `/home/mixel/Notification`.
   *Хэрэв `Notification` дотор өөр сайтын файл (жишээ нь `.well-known`, бусад хуудас) байсан бол
   тэдгээрийг шинэ `Notification` руу хуулна. `.well-known` хавтсыг SSL-д хэрэглэдэг.*
3. **Эрх (Permissions):** File Manager → баруун товч → *Change Permissions*:
   - хавтас: `755`, файл: `644` (анхдагч хэвээр)
   - `/home/mixel/enp-private/backend/storage` болон доторх `logs`: `755` (PHP бичих ёстой; suPHP/
     CloudLinux дээр эзэмшигчийн эрхээр ажилладаг тул хангалттай)
   - `/home/mixel/enp-private/.env`: `600` (9-р алхамд)

> Хувийн хавтас document root-оос **гадна** байгаа тул вэбээс огт хандах боломжгүй. Нэмэлт
> хамгаалалт болгон `enp-private/.htaccess`, `backend/cron/.htaccess`, `storage/.htaccess` бүгд «Require all denied».

## 8. enp.mn-ийн document root

1. cPanel → **Domains** → `enp.mn` мөр → *Document Root* багана **`/home/mixel/Notification`** байгааг шалгана.
2. Өөр байвал: **Manage** → *New Document Root* → `Notification` → **Update**.
3. Энэ алхамд DNS (Zone Editor)-д юу ч өөрчлөхгүй — ялангуяа MX/SPF/DKIM бичлэгт хүрэхгүй.

## 9. Production `.env` үүсгэх

1. File Manager → `/home/mixel/enp-private` → `.env.example` дээр баруун товч → **Copy** →
   `/home/mixel/enp-private/.env` нэрээр хуулна.
2. `.env` → **Edit** → утгуудыг бөглөнө:

| Хувьсагч | Утга |
|---|---|
| `APP_ENV` | `production` |
| `APP_URL` | `https://enp.mn` |
| `APP_SECRET` | Хуучин Next.js-ийн `.env`-ийн **яг ижил** утга (32+ тэмдэгт). Өөрчилбөл хүчинтэй идэвхжүүлэх код ажиллахгүй |
| `DATABASE_URL` | `mysql://mixel_app:НУУЦ_ҮГ@localhost:3306/mixel_mixel_todo` (нууц үгэнд `@ : / # ? %` байвал percent-encode, эсвэл `DB_HOST/DB_DATABASE/DB_USERNAME/DB_PASSWORD` хувилбар) |
| `CRON_ENABLED` | Эхлээд `false` (18-р алхамд шалгасны дараа `true`) |
| `TIMELY_API_KEY` | `timely_sk_...` (хуучин тохиргооноос). **Зөвхөн энд** — VITE_ хувьсагч, frontend-д хэзээ ч биш |
| `TIMELY_MOCK` | `false` |
| `TIMELY_*_ENABLED` | Хуучин утгаараа (эхэндээ `false` байлгаж, шалгасны дараа асаахыг зөвлөнө) |
| `WEB_PUSH_ENABLED`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Хуучин VAPID хосыг **хэвээр** (өөрчилбөл төхөөрөмжүүд дахин бүртгүүлнэ). Хуучин `.env`-д `NEXT_PUBLIC_VAPID_PUBLIC_KEY` байсан бол түүнийг `VAPID_PUBLIC_KEY`-д тавина |
| `BTGT_*` | Хуучин утгаараа. `BTGT_SESSION_ENCRYPTION_KEY` 16+ тэмдэгт |

3. **Save Changes** → `.env` дээр баруун товч → *Change Permissions* → **600**.
4. `SEED_DEMO_PASSWORD`, `SHOW_TEST_ACCOUNTS`, `DEV_ALLOWED_ORIGINS`-ийг production-д бүү тохируул.

> BTGT-ийн хуучин Node сесс (v1) PHP-д уншигдахгүй — эхний синкээр тохируулсан бүртгэлээр автоматаар
> дахин нэвтэрнэ. Өгөгдөл алдагдахгүй.

## 10. Одоогийн `mixel_mixel_todo` санг ашиглах

PHP хувилбар Next.js-тэй **яг ижил хүснэгт, ID, бичлэг** ашиглана — шинэ сан үүсгэх шаардлагагүй.
`DATABASE_URL`-д `mixel_mixel_todo`-г заасан бол хангалттай. Хүснэгт нэр солих, өгөгдөл хөрвүүлэх зүйлгүй.

## 11. Одоогийн `mixel_app` хэрэглэгчийг ашиглах

1. cPanel → **MySQL Databases** → *Current Users* хэсэгт `mixel_app` байгааг,
   *Current Databases* хэсэгт `mixel_mixel_todo`-д `mixel_app` *Privileged Users*-т байгааг шалгана.
2. Эрх: **SELECT, INSERT, UPDATE, DELETE, CREATE, INDEX, ALTER, LOCK TABLES** хангалттай
   (ALL PRIVILEGES — зөвхөн энэ санд — бас болно). Шинэ хэрэглэгч үүсгэх, нууц үг солих шаардлагагүй.
3. Нууц үгээ мэдэхгүй бол хуучин `.env`-ийн `DATABASE_URL`-аас авна. (Солих шаардлагатай бол MySQL
   Databases → *Change Password* — гэхдээ тэгвэл хуучин аппын тохиргоо ч солигдох ёстойг анхаар.)

## 12. Сан импортлох (зөвхөн шаардлагатай үед)

Ихэнх тохиолдолд **импорт хийх шаардлагагүй** (10-р хэсэг). Зөвхөн дараах тохиолдолд:

- **Өгөгдлийг өөр серверээс зөөх бол:** хуучин серверийн phpMyAdmin → Export (SQL) → энэ хостын
  phpMyAdmin → `mixel_mixel_todo` (**хоосон** байх ёстой) → **Import** → файл → *Go*.
  Хэрэв `mixel_mixel_todo`-д аль хэдийн хүснэгт байгаа бол **импорт хийхгүй** — давхар/дарж бичих эрсдэлтэй.
- **Цоо шинэ, хоосон сан бол:** phpMyAdmin → сан → **Import** →
  `enp-private/backend/database/schema/database.sql` (компьютер дээрээ ZIP-ээс авч upload).
  Энэ файл `CREATE DATABASE`, `DROP` агуулахгүй, ажилтан/нууц үг агуулахгүй. Дараа нь
  14-р алхмын migration-ийг хийнэ. Эхний админыг үүсгэх: хөгжүүлэгчийн компьютер дээрээс
  `npm run admin:create` (сангийн хаяг production-д түр заасан үед) — эсвэл хөгжүүлэгчтэй зөвлөнө.

## 13. Одоогийн бичлэгийг хадгалах

- PHP хувилбар ямар ч хүснэгтийг **устгах, цэвэрлэх, нэр солих** үйлдэл хийхгүй.
- Шинэ migration зөвхөн `CREATE TABLE IF NOT EXISTS` (4 шинэ хүснэгт). Runner нь DROP, TRUNCATE,
  DELETE, UPDATE, RENAME, ADD-гүй ALTER агуулсан файлыг **татгалзана**.
- **Хуучин хувилбарын сан эсэхийг шалгах:** phpMyAdmin → `mixel_mixel_todo` → `_prisma_migrations`
  хүснэгт → *Browse*. `migration_name` баганад дараах **3** мөр (`finished_at` хоосон биш) байх ёстой:
  1. `20261222120000_mysql_baseline`
  2. `20261223120000_btgt_sales`
  3. `20261224120000_pwa_push_inbox`

  2 эсвэл 3 дутуу бол (зөвхөн тэр дутуу нэгийг) phpMyAdmin → **Import** →
  `enp-private/backend/database/prisma/<нэр>.sql`. Эдгээр нь зөвхөн шинэ хүснэгт/багана нэмэх
  (устгах үйлдэлгүй) SQL. Тодорхойгүй бол **импорт хийлгүй** хөгжүүлэгчтэй зөвлөнө.

## 14. phpMyAdmin-аар SQL migration хийх (устгах үйлдэлгүй)

Ирцийн хяналтын 4 шинэ хүснэгт нэмнэ. Хоёр аргын **аль нэгийг**:

**А. phpMyAdmin (зөвлөнө):**
1. Компьютер дээрээ ZIP-ээс `private/backend/database/migrations/20261225_001_attendance_compliance.sql`-ийг гаргана.
2. cPanel → **phpMyAdmin** → зүүн талаас **`mixel_mixel_todo`** сонгоно (заавал!) → **Import** →
   файл → *Format: SQL* → **Go**.
3. «Import has been successfully finished» гарна. Давтан импортлоход ч аюулгүй (`IF NOT EXISTS`, `INSERT IGNORE`).
4. Шалгах: `attendance_schedules`, `attendance_schedule_assignments`, `attendance_compliance_results`,
   `schema_migrations` хүснэгт үүссэн, `schema_migrations`-д `20261225_001_attendance_compliance` мөр байна.

**Б. Cron-оор нэг удаа:** 18-р алхмын аргаар (PHP CLI замаа олсны дараа) түр cron нэмнэ:
```
/opt/cpanel/ea-php83/root/usr/bin/php /home/mixel/enp-private/backend/cron/migrate.php >> /home/mixel/enp-private/backend/storage/logs/migrate.log 2>&1
```
Ажилласны дараа (`migrate.log`-д «хийгдлээ» гарна) энэ cron-ыг **устгана**. Урьдчилан харах: `migrate.php --dry-run`.

Migration хийгдээгүй үед апп ажиллана; зөвхөн *Ирцийн хяналт* хуудас «хүснэгт үүсээгүй» гэж анхааруулна.

## 15. PHP API зам

- Хөтөч `https://enp.mn/api/...` болон мэдэгдлийн холбоос `https://enp.mn/n/<id>` руу хандана.
- `.htaccess` эдгээрийг `Notification/api/index.php` руу дамжуулна; энэ файл
  `/home/mixel/enp-private/backend/bootstrap.php`-ийг дуудна.
- Хувийн хавтсыг өөр газар байрлуулсан бол `Notification/.htaccess`-ийн эхэнд нэмнэ:
  `SetEnv MIXEL_PRIVATE_DIR /home/mixel/өөр-хавтас/backend` (шаардлагагүй бол бүү нэм).
- Шалгах: `https://enp.mn/api/auth/me` → `{"ok":true,"data":{"user":null}}` (нэвтрээгүй үед).
  «Серверийн тохиргоо дутуу байна» гэвэл `enp-private/backend` зам буруу.

## 16. `.htaccess`

`Notification/.htaccess` ZIP-д бэлэн. Үүрэг:
- HTTP → HTTPS 301; `/admin` → `/management`.
- `/api/*`, `/n/<id>` → `api/index.php`; бусад PHP файл (enp-check.php-ээс бусад) → 403.
- React Router: байхгүй замыг `index.html` руу (хуудсыг refresh хийхэд 404 гарахгүй).
- Хавтасны жагсаалт хаалттай (`Options -Indexes`); dotfile (`.env`, `.git`…) болон `.sql`, `.log`,
  `composer.json`, `error_log` зэрэг файлд хандахыг хориглоно.
- Next.js-тэй ижил аюулгүй байдлын header (CSP, X-Frame-Options DENY, nosniff, Referrer-Policy,
  Permissions-Policy, HSTS); `sw.js`, `index.html`, manifest кэшлэхгүй; `/assets/` 1 жил кэшлэнэ.

Засах шаардлагагүй. **500 алдаа** гарвал: `.htaccess`-ийн `Options -Indexes -MultiViews` мөрийг
`Options -Indexes` болгож үзнэ (зарим хост MultiViews-ийг хориглодог).

## 17. HTTPS

1. cPanel → **Security → SSL/TLS Status** → `enp.mn` ба `www.enp.mn` → **Run AutoSSL** (ногоон цоож болтол).
2. `http://enp.mn` нээхэд `https://` руу автоматаар шилжинэ (`.htaccess`).
3. PWA суулгалт, Web Push, аюулгүй cookie зөвхөн HTTPS-ээр ажиллана.
4. Domains хэсэгт *Force HTTPS Redirect* сонголт байвал асааж болно (давхар байхад асуудалгүй).

## 18. Cron Jobs

### 18.1 PHP CLI замыг олох (Terminal-гүйгээр)

Вэб PHP ба CLI PHP өөр байж болох тул **cron-оор** шалгана:

1. cPanel → **Advanced → Cron Jobs** → *Add New Cron Job* → *Common Settings*: **Once Per Five Minutes**.
2. Command:
   ```
   for p in /opt/cpanel/ea-php83/root/usr/bin/php /usr/local/bin/ea-php83 /opt/alt/php83/usr/bin/php /usr/local/bin/php /usr/bin/php; do [ -x "$p" ] && echo "$p => $($p -r 'echo PHP_VERSION, " ", PHP_SAPI;')"; done > /home/mixel/enp-private/backend/storage/logs/php-cli.txt 2>&1
   ```
3. 5–10 минут хүлээгээд File Manager → `enp-private/backend/storage/logs/php-cli.txt` → *View*.
   **`8.3.x cli`** гэж гарсан мөрийн замыг сонгоно (ихэвчлэн `/opt/cpanel/ea-php83/root/usr/bin/php`).
   `cgi-fcgi` гэсэн зам **тохирохгүй**.
4. Энэ түр cron-ыг **Delete**.

### 18.2 Тохиргоог шалгах (`--check`, юу ч өөрчлөхгүй)

Түр cron (5 минут тутам), доорх `PHP_CLI`-г 18.1-д олсон замаар солино:
```
PHP_CLI /home/mixel/enp-private/backend/cron/jobs.php --check >> /home/mixel/enp-private/backend/storage/logs/cron-check.log 2>&1
```
`cron-check.log`-д PHP хувилбар, өргөтгөл, `storage` бичих эрх, `.env` олдсон эсэх, сантай холбогдсон
эсэх, migration, тохиргооны асуудлыг **[OK]/[ДУТУУ]** гэж (утгагүйгээр) харуулна. Бүгд OK болтол засаад, cron-ыг устгана.

### 18.3 Dry run (юу ч илгээхгүй, хадгалахгүй)

```
PHP_CLI /home/mixel/enp-private/backend/cron/jobs.php --dry-run >> /home/mixel/enp-private/backend/storage/logs/cron.log 2>&1
```
`cron.log`-д `DRY-RUN SUCCESS ... scheduledNotifications=ok ...` гарвал бэлэн. Устгана.

### 18.4 Байнгын cron (админ шалгасны дараа л)

1. **Хуучин Next.js-ийн cron-ыг унтраах** (доорх 18.5).
2. `.env` → `CRON_ENABLED=true`.
3. Cron Jobs → *Add New Cron Job* → **Once Per Five Minutes** (`*/5 * * * *`):
   ```
   PHP_CLI /home/mixel/enp-private/backend/cron/jobs.php >> /home/mixel/enp-private/backend/storage/logs/cron.log 2>&1
   ```
   Жишээ (зам таны серверт өөр байж болно — 18.1-ээр шалгасан замаа тавина):
   `/opt/cpanel/ea-php83/root/usr/bin/php /home/mixel/enp-private/backend/cron/jobs.php >> /home/mixel/enp-private/backend/storage/logs/cron.log 2>&1`

| Зүйл | Утга |
|---|---|
| PHP CLI | 8.3+ **cli** SAPI (18.1) |
| Ажлын хавтас | Шаардлагагүй — скрипт өөрийн байрлалаас зам тооцно (`cd` хэрэггүй) |
| `.env` | `/home/mixel/enp-private/.env` (автоматаар) |
| Лог | `/home/mixel/enp-private/backend/storage/logs/cron.log` (cron гаралт), `php-error.log` (PHP алдаа) |
| Давтамж | 5 минут тутам. Сануулгын анхдагч цагууд (09:05, 09:20, 18:10, 18:30) 5 минутын хуваарьтай таарна |
| Түгжээ | `job_locks` хүснэгтийн `scheduler` мөр (10 минутын TTL). Давхар эхэлбэл хоёр дахь нь `LOCKED` гэж алгасна. Нэг ажиллалт 9 минутаас хэтрэхгүй; хязгааргүй давталтгүй |
| Гарах код | 0 = SUCCESS/LOCKED/унтраалттай, 1 = алхам алдаатай, 2 = алдаа, 3 = CLI биш PHP |
| Унтраах | `.env` → `CRON_ENABLED=false` (cron-ыг устгахгүйгээр зогсоно; лог-д «алгаслаа»). Эсвэл Cron Jobs → *Delete* |

- Ирцийн хяналтын автомат шалгалт **анхдагчаар унтраалттай**, мэдэгдэл илгээх нь тусдаа
  баталгаажуулалт шаарддаг (*Ирцийн хяналт* хуудас).
- `/management/settings` → *Товлосон ажил* хэсэгт сүүлийн ажиллалт, алхам бүрийн төлөв харагдана.
- `cron.log` томорвол File Manager → Edit → бүгдийг устгаад Save (эсвэл файлыг устгана — дахин үүснэ).

### 18.5 Хуучин Next.js-тэй давхардлаас сэргийлэх

Хуучин апп өөр газар (өөр сервер, компьютер, Application Manager) ажиллаж байсан бол:
1. Хуучин cron мөрийг (`npm run -s jobs:run` / `scripts/jobs-run.ts`) **устгана**. Хуучин `.env`-д
   `SCHEDULER_ENABLED=true` байсан бол (процесс доторх товлогч) `false` болгоно.
2. Хуучин аппыг зогсооно (Stop) — нэг сантай хоёр апп зэрэг ажиллахгүй байх нь зөв.
3. Нэмэлт хамгаалалт (гэхдээ унтраах шаардлагыг орлохгүй): PHP runner хуучин Node runner-тэй **ижил**
   `scheduler` түгжээг ашигладаг тул зэрэг ажиллахгүй; мэдэгдэл бүр `dedupeKey` (UNIQUE) -тэй тул нэг
   үйл явдлын мэдэгдэл хоёр удаа үүсэхгүй.

## 19. Алдаа шалгах

| Хаана | Юу |
|---|---|
| `enp-private/backend/storage/logs/php-error.log` | PHP алдаа (апп алдааны мессежээс нууц утгыг redact хийж бичнэ) |
| `enp-private/backend/storage/logs/cron.log` | cron ажиллалт бүр |
| cPanel → **Metrics → Errors** | Apache-ийн сүүлийн алдаа (500, .htaccess) |
| `/management/settings` | *Системийн төлөв*: тохиргооны асуудал (зөвхөн нэр), сан, Timely, push |
| `/management/audit-logs` → *Систем* | Интеграцийн лог |

Түгээмэл асуудал:
- **Цагаан хуудас / 500** → Metrics → Errors; `.htaccess` (16-р хэсэг); PHP хувилбар 8.3 эсэх.
- **«Серверийн тохиргоо дутуу байна»** → `enp-private/backend` зам (15-р хэсэг).
- **API 500, лог-д «Өгөгдлийн сангийн тохиргоо алга»** → `.env` зам, нэр (`.env.txt` биш), `DATABASE_URL`.
- **«Access denied for user»** → `mixel_app` нууц үг / санд эрх (11-р хэсэг).
- **Хуудсыг refresh хийхэд 404** → `.htaccess` хуулагдаагүй (Show Hidden Files).
- **`Notification/api/error_log` файл үүссэн** → устгана; `storage/logs` бичих эрхийг шалгана.

## 20. Нэвтрэлт шалгах

1. `https://enp.mn` → нэвтрэх хуудас (Монгол хэлээр).
2. Одоо байгаа ажилтны **хуучин нэр, нууц үгээр** нэвтэрнэ — bcrypt hash нийцтэй, нууц үг солих шаардлагагүй.
   Хуучин апп ижил домэйн дээр байсан бол Next.js-д нэвтэрсэн сесс ч хүчинтэй хэвээр (ижил `sessions` хүснэгт).
3. Админаар нэвтэрч `/management` нээгдэж байгааг; энгийн ажилтанд `/management` хаалттай байгааг шалгана.
4. Нэг IP-ээс 15 минутад 30-аас олон оролдлого хийвэл түр хязгаарлалт (rate limit) ажиллана.
5. Албадан нууц үг солих, идэвхжүүлэх код, админы нууц үг сэргээх (step-up) хуучин шигээ ажиллана.
   Мастер нууц үг, нөөц «арын хаалга» байхгүй.

## 21. Timely шалгах

1. `/management/timely` (*Timely тохиргоо*) → түлхүүрийн эх сурвалж «Серверийн орчны хувьсагч (.env)».
2. **Холболт шалгах** → амжилттай, эрхийн (scope) жагсаалт гарна. Зөвхөн баримтжсан Timely OpenAPI
   endpoint-ууд ашиглагдана; Timely-д ирц/хүсэлт бичих, батлах үйлдэл **байхгүй**.
3. Ажилтны синкийг эхлээд *урьдчилан харах* → дараа нь баталгаажуулна.
4. Туршилтын горимд (зөвшөөрсөн жагсаалт) нэг хүнд туршилтын мэдэгдэл илгээж шалгаад, дараа нь
   `TIMELY_NOTIFICATIONS_ENABLED=true` болгоно.

## 22. BTGT шалгах

1. `/management/sales-analytics` (*Борлуулалтын шинжилгээ*) → **Тохиргоо** таб: BTGT хаяг, нэвтрэх
   нэр/нууц үг тохируулсан эсэх (утгыг харуулахгүй), сессийн түлхүүр OK.
2. **Дата шинэчлэх** таб → холболт шалгах → жижиг огнооны хүрээгээр синк эхлүүлнэ. Синк cron бүрт хязгаартай
   багцаар үргэлжилнэ (урт процессгүй).
3. *Ерөнхий тайлан, GPS захиалга, Бүтээгдэхүүн, Сувгаар, Худалдааны төлөөлөгч, Харилцагч, Падаан* табууд, Excel экспорт ажиллаж байгааг шалгана.
4. BTGT нь **зөвхөн унших** горим — app.gps.mn-д юу ч бичихгүй. CAPTCHA/MFA гарвал синк зогсож мэдэгдэнэ.

## 23. Гар мэдэгдэл шалгах

1. `/management/notifications` → **Шинэ мэдэгдэл** → хүлээн авагчаар **зөвхөн өөрийгөө** сонгоно → илгээнэ.
2. `/notifications` (inbox)-д ирсэн, (push идэвхтэй бол) утсанд мэдэгдэл гарсныг шалгана.
3. Мэдэгдэл дээр дарахад зөвхөн `/n/<id>` хуудас нээгдэнэ — ямар ч үйлдэл автоматаар хийгдэхгүй.
4. *Илгээсэн түүх* хэсэгт илгээлт харагдана.

## 24. Товлосон мэдэгдэл шалгах

1. Cron ажиллаж байгаа эсэхийг (18.4) `/management/settings` → *Товлосон ажил*-аас шалгана.
2. Шинэ мэдэгдэл → **товлох** → 10 минутын дараах цаг, хүлээн авагч: өөрөө.
3. Тэр цагаас хойш ≤5 минутад ирнэ. `cron.log`-д `scheduledNotifications=ok`.
4. Давтагдах товыг үүсгэвэл дараагийн огноо зөв тооцоологдсоныг жагсаалтаас шалгана.

## 25. PWA шалгах

1. Утсаар (Chrome/Android эсвэл Safari/iOS 16.4+) `https://enp.mn` → нэвтэрнэ.
2. Android: цэс → **Install app / Нүүр дэлгэцэнд нэмэх**. iOS: Share → **Add to Home Screen**.
3. Нүүр дэлгэцээс нээгээд **Бүртгэл → Мэдэгдэл идэвхжүүлэх** → зөвшөөрнө.
4. `/management/notifications/devices` дээр төхөөрөмж бүртгэгдсэн.
5. 23-р алхмаар өөртөө мэдэгдэл илгээж утсанд ирэхийг шалгана.
6. Сүлжээгүй үед `offline.html` харагдана; ажилтны/компанийн өгөгдөл кэшлэгдэхгүй.
7. Гарах (logout) үед төхөөрөмжийн push бүртгэл болон кэш цэвэрлэгдэнэ.

> Шинэ хувилбар суулгахад service worker `mixel-static-v3` болж хуучин Next.js-ийн кэшийг автоматаар цэвэрлэнэ.

## 26. Дараагийн шинэчлэлт (шинэ ZIP)

1. Компьютер дээр: `npm run package:cpanel` → шинэ ZIP (4-р алхам).
2. Нөөц: phpMyAdmin Export (3-р алхам).
3. Upload + Extract → `/home/mixel/enp-release-YYYYMMDD/` (5–6).
4. Солих (сайт хэдхэн секунд л тасарна):
   - `/home/mixel/Notification` → Rename → `Notification.prev-YYYYMMDD`;
     шинэ `public` → Move → `/home/mixel/Notification` (`.well-known` байсан бол хуулна).
   - `/home/mixel/enp-private/backend` → Rename → `backend.prev-YYYYMMDD`;
     шинэ `private/backend` → Move → `/home/mixel/enp-private/backend`.
   - `/home/mixel/enp-private/.env` **хөндөхгүй** (backend-ийн гадна тул хэвээр үлдэнэ).
     Шинэ `.env.example`-ийг харьцуулж, шинэ хувьсагч нэмэгдсэн бол `.env`-д нэмнэ.
5. `database/migrations/`-д шинэ `.sql` байвал 14-р алхмаар импортлоно (cron `--check` нь дутуу
   migration-ийг харуулна).
6. `https://enp.mn` → Ctrl+F5; 20, 23-р алхмаар товч шалгана.
7. Хуучин `*.prev-*` хавтсуудыг 1–2 долоо хоног хадгалаад устгана.

`storage/` дотор зөвхөн cache, rate limit, лог байдаг — шинэ backend-д хоосноор эхлэхэд асуудалгүй.

## 27. Өмнөх хувилбар руу буцаах

**PHP-ийн өмнөх хувилбар руу:**
1. `/home/mixel/Notification` → Rename → `Notification.bad-YYYYMMDD`; `Notification.prev-YYYYMMDD` → Rename → `Notification`.
2. `/home/mixel/enp-private/backend` → `backend.bad-YYYYMMDD`; `backend.prev-YYYYMMDD` → `backend`.
3. Migration-ууд зөвхөн шинэ хүснэгт нэмдэг тул санг буцаах шаардлагагүй (хуучин код шинэ хүснэгтийг үл тоомсорлоно).

**Хуучин Next.js хувилбар руу (шаардлагатай бол):**
1. Байнгын PHP cron-ыг устгах эсвэл `CRON_ENABLED=false`.
2. `Notification`-ийг 3-р алхмын `Notification.prev-…` / нөөц zip-ээр сэргээнэ; хуучин аппыг
   өмнөх байршуулалтын аргаар (`docs/CPANEL_DEPLOYMENT_MN.md`) эхлүүлж, хуучин cron-оо сэргээнэ.
3. Сан хоёр хувилбарт ижил — өгөгдөл хадгалагдана. PHP-ийн нэмсэн 4 хүснэгтийг Next.js үл тоомсорлоно
   (устгах шаардлагагүй).
4. Зөвхөн өгөгдөл гэмтсэн онцгой тохиолдолд phpMyAdmin → Import → 3-р алхмын SQL нөөц
   (**анхаар**: нөөцөөс хойшхи бичлэгүүд алдагдана — хөгжүүлэгчтэй зөвлөсний дараа).

Git дээр хуучин Next.js код `main` салбарт хэвээр, PHP хувилбар `php-migration` салбарт байна.

---

## Хавсралт А. Аюулгүй байдлын товч

- Нийтийн хавтаст зөвхөн build файл, `api/index.php`, `.htaccess` (+ түр `enp-check.php`). Код, `vendor`, `.env`, SQL, лог, cron — хувийн хавтаст.
- Нууц (Timely түлхүүр, VAPID private key, BTGT нууц үг, DB нууц үг) зөвхөн `/home/mixel/enp-private/.env`-д; хөтөч рүү очдоггүй (`VITE_PUBLIC_` угтвартай хувьсагч л frontend-д ордог, тийм хувьсагч ашиглагдаагүй).
- Cron runner вэбээс ажиллахгүй (URL-аар дуудвал 404).
- `enp-check.php` болон `cron --check` утга, зам, нууц харуулахгүй.

## Хавсралт Б. Байршуулалтын шалгах хуудас (checklist)

- [ ] 3. Файл + сангийн нөөц татсан
- [ ] 1–2. enp.mn PHP 8.3, өргөтгөлүүд идэвхтэй
- [ ] 5–7. ZIP задалж `Notification` / `enp-private` байрлуулсан, Show Hidden Files-ээр `.htaccess` харагдсан
- [ ] 8. Document root `/home/mixel/Notification`
- [ ] 9. `.env` бөглөсөн (APP_SECRET, VAPID хуучнаараа), эрх 600, `CRON_ENABLED=false`
- [ ] 2. `enp-check.php` бүгд ✔ → файлыг устгасан
- [ ] 13. `_prisma_migrations` 3 мөр
- [ ] 14. Ирцийн хяналтын migration импортолсон
- [ ] 17. AutoSSL, http→https
- [ ] 15. `/api/auth/me` JSON буцаана
- [ ] 20. Хуучин нууц үгээр нэвтэрсэн, эрхүүд зөв
- [ ] 18.1–18.3. PHP CLI зам олсон, `--check` OK, `--dry-run` SUCCESS, түр cron-уудыг устгасан
- [ ] 18.5. Хуучин Next.js cron/апп зогссон
- [ ] 18.4. `CRON_ENABLED=true`, байнгын cron 5 мин тутам
- [ ] 21–25. Timely, BTGT, гар мэдэгдэл, товлосон мэдэгдэл, PWA шалгасан
- [ ] `storage/logs/php-error.log`-д шинэ алдаа алга
- [ ] DNS / имэйлийн бичлэгт хүрээгүй
