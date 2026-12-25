# Mixel ENP — cPanel дээр байршуулах (Git, Terminal-гүй)

`https://enp.mn` дээр **React + PHP** хувилбарыг cPanel-ийн **Git Version Control**-оор байршуулна.
Сервер дээр Node.js, npm, Composer, SSH, Terminal **хэрэггүй**: бэлэн build (`cpanel/build`, дотроо
`vendor/`-той) Git-д орсон байдаг.

> Имэйлийн DNS (MX, SPF, DKIM) болон Zone Editor-т **огт хүрэхгүй**.

Доорх `$HOME` нь таны home хавтас (жишээ: `/home/mixel`). File Manager-ийн зүүн дээд буланд харагдана.
**Cron болон `.env` дотор `$HOME` биш, бүтэн замаа бичнэ.**

## 0. Юу хаана байх вэ

| Зам | Агуулга | Вэбээс харагдах уу |
|---|---|---|
| `$HOME/repositories/enp` | Git repository (cPanel-ийн clone) | Үгүй |
| `$HOME/repositories/enp/.env` | **Production тохиргоо** (гараар үүсгэсэн, Git-д байхгүй) | Үгүй |
| `$HOME/enp.mn` | Document Root: `index.html`, `assets/`, `api/index.php`, `.htaccess` … | Тийм |
| `$HOME/enp-private/backend` | PHP код, `vendor/`, cron, SQL, `storage/logs` | Үгүй |
| `$HOME/enp-private/backend.prev` | Өмнөх хувилбар (буцаахад) | Үгүй |

Ажиллах дараалал: **Update from Remote** (GitHub → repository) → **Deploy HEAD Commit**
(`.cpanel.yml` → `cpanel/deploy.sh` → `enp.mn` ба `enp-private`).

**Яагаад Document Root-ийг `repositories/enp` болгож болохгүй вэ?** Тэр хавтсыг вэб сервер уншиж
чаддаггүй (`Server unable to read htaccess file` → 403), мөн `.git`, эх код, `.env` ил гарах эрсдэлтэй.

## 1. Эхлэхээс өмнө (нэг удаа)

1. **Нөөц:** phpMyAdmin → сангаа сонгоод **Export → Quick → SQL**. File Manager-ээс `enp.mn`, `.env`-ээ татаж авна.
2. **Хуучин Passenger/Node апп:** cPanel → **Application Manager** (эсвэл *Setup Node.js App*) → `enp.mn`
   бүртгэлтэй бол **устгана/зогсооно**. Энэ нь өмнөх «application startup error»-ын шалтгаан.
   `.htaccess` дахь үлдэгдэл Passenger мөрүүдийг deploy өөрөө цэвэрлэнэ (хуучин файл `enp-private/htaccess.prev`-д үлдэнэ).
3. **Domains** → `enp.mn` → Document Root = **`enp.mn`** (`$HOME/enp.mn`).

## 2. PHP хувилбар ба өргөтгөл

1. **MultiPHP Manager** → `enp.mn` → **PHP 8.3** (8.4 болно) → Apply.
2. **Select PHP Version → Extensions**:
   - **Заавал:** ctype, curl, dom, fileinfo, gd, iconv, json, libxml, mbstring, openssl, pdo,
     pdo_mysql, simplexml, xml, xmlreader, xmlwriter, zip, zlib
   - Байвал сайн: gmp, bcmath, intl, sodium

   Энэ цэс байхгүй, эсвэл өргөтгөл дутуу бол Datacom-ын тусламжид хандана.

## 3. MySQL сан

**A. Сан аль хэдийн ажиллаж байгаа бол:** юу ч импортлохгүй. PHP хувилбар Next.js-тэй ижил хүснэгт,
ID, нууц үгийн hash ашиглана. phpMyAdmin → `_prisma_migrations` хүснэгтэд эдгээр байгааг шалгана:
`20261222120000_mysql_baseline`, `20261223120000_btgt_sales`, `20261224120000_pwa_push_inbox`.
Сүүлийн хоёрын аль нэг дутуу бол **зөвхөн түүнийг** `cpanel/build/private/backend/database/prisma/`-аас импортлоно.

**B. Шинэ, хоосон сан бол:**
1. **MySQL Databases** → сан үүсгэх (жишээ `mixel_mixel_todo`) → хэрэглэгч үүсгэх (`mixel_app`) →
   *Add User To Database* → **ALL PRIVILEGES** (зөвхөн энэ санд).
2. **phpMyAdmin** → шинэ сангаа сонгох → **Import** → `database/database.sql`. Дүүрэн санд **бүү** импортло.

**Аль ч тохиолдолд:** дараа нь `php-app/backend/database/migrations/20261225_001_attendance_compliance.sql`-ийг
импортлоно. Зөвхөн 4 шинэ хүснэгт нэмнэ, давтан импортлоход аюулгүй. Импортлоогүй бол зөвхөн
*Ирцийн хяналт* хуудас ажиллахгүй.

(Файлуудыг GitHub-аас, эсвэл File Manager → `repositories/enp` дотроос татаж авна.)

## 4. `.env` файл

**Байршил:** `$HOME/repositories/enp/.env`. Апп болон cron хоёулаа эндээс уншина. cPanel-ийн *Environment
Variables* цэс, Composer, Terminal **шаардлагагүй**.

1. File Manager → баруун дээд **Settings → Show Hidden Files** асаана.
2. Бэлэн production `.env`-ээ `repositories/enp` хавтсанд **Upload** хийнэ. Шинээр үүсгэх бол **+ File** → `.env`.
   > ⚠️ `.env.example`-ийг **Rename хийж, засаж болохгүй** (Git өөрчлөлт гэж үзэж Deploy товч идэвхгүй
   > болно). Агуулгыг нь шинэ файл руу хуулна.
3. `.env` дээр баруун товч → **Change Permissions → 600** (зөвхөн User: Read, Write).

Хайх дараалал: `$HOME/repositories/enp/.env` → `$HOME/enp-private/.env`. Аль нэгийг л ашиглана.

**Хамгаалалт:** `.env` нь `.gitignore`-д байгаа тул *Update from Remote* түүнийг дарж бичихгүй, устгахгүй.
Deploy скрипт `.env`-ийг хуулахгүй, өөрчлөхгүй; `enp.mn` руу хэзээ ч орохгүй. Харин cPanel-д repository-г
**устгаад дахин clone хийвэл** `.env` хамт устаж болзошгүй — өмнө нь татаж ав.

Next.js-ийн `.env`-ийн нэрс **хэвээр** ажиллана:

| Нэр | Тайлбар |
|---|---|
| `APP_ENV` | `production` |
| `APP_URL` | `https://enp.mn` (төгсгөлд `/` үгүй) |
| `APP_SECRET` | 32+ тэмдэгт. Хуучин утгаа **хэвээр** үлдээнэ |
| `DATABASE_URL` | `mysql://ХЭРЭГЛЭГЧ:НУУЦ_ҮГ@localhost:3306/САН`. Нууц үгийн `@ : / # ? %` тэмдэгтийг URL-encode хийнэ (`@` → `%40`, `#` → `%23`) |
| `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` | `DATABASE_URL`-ийн оронд (encode хэрэггүй). Хоёулаа байвал `DATABASE_URL` давуу |
| `TIMELY_API_BASE_URL`, `TIMELY_API_KEY` | Timely холболт |
| `TIMELY_MOCK` | Production-д **`false`**. API key хоосон, энэ мөр байхгүй бол туршилтын хуурамч өгөгдөл гарна |
| `TIMELY_EMPLOYEE_SYNC_ENABLED`, `TIMELY_NOTIFICATIONS_ENABLED`, `TIMELY_AUTOMATION_ENABLED` | Эхлээд `false`, шалгасны дараа `true` |
| `WEB_PUSH_ENABLED`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Хуучин хос түлхүүрээ хэвээр. `NEXT_PUBLIC_VAPID_PUBLIC_KEY` нэр бас болно |
| `BTGT_*` | BTGT (зөвхөн унших). `BTGT_SESSION_ENCRYPTION_KEY` 16+ тэмдэгт |
| `CRON_ENABLED` | `false` бол cron юу ч хийхгүй |

Бүх хувьсагч: `php-app/deploy/private/.env.example`. PHP-д хэрэггүй хуучин нэрс (`SCHEDULER_ENABLED`,
`CRON_SECRET`, `APP_NAME`, `TZ`) үлдэж болно — нөлөөгүй.

## 5. Git repository ба салбар

cPanel → **Git Version Control** → `enp` → **Manage**:

1. **Basic Information → Checked-Out Branch**: `.cpanel.yml` болон `cpanel/build` агуулсан салбар байх ёстой.
2. **Pull or Deploy** таб → **Update from Remote**.
3. *Deploy HEAD Commit* идэвхгүй бол: сонгосон салбарт `.cpanel.yml` алга, эсвэл сервер дээр Git-ийн файл
   гараар засагдсан байна (7-р хэсгийн хүснэгт).

## 6. Эхний deploy

1. **Deploy HEAD Commit** дарна (хэдэн арван секунд). *Last Deployment Information* шинэчлэгдэнэ.
2. File Manager → `$HOME/enp-private/backend/storage/logs/deploy.log` нээнэ. Дотор нь:
   - PHP, өргөтгөл, `.env`, сан, migration — `[OK]` / `[ДУТУУ]`
   - **таны серверт таарсан бэлэн Cron команд** (8-р хэсэг)

   Дэлгэрэнгүй лог: `$HOME/.cpanel/logs/` доторх `vc_…_git_deploy.log`.
3. Түр `index.html` аппын жинхэнэ хуудсаар **солигдсон** байна. `.well-known` болон бусад файл хэвээр.
4. **SSL/TLS Status → `enp.mn` → Run AutoSSL**. HTTPS ажиллахаас нааш нэвтрэлт, PWA ажиллахгүй.
5. `https://enp.mn/api/auth/me` → `{"ok":true,"data":{"user":null}}` гарвал API, `.env` уншигдаж байна.
6. `https://enp.mn` → хуучин нэвтрэх нэр, нууц үгээр орно.

`.env` байхгүй үед л `https://enp.mn/enp-check.php` шалгах хуудас гарна; `.env` тавиад дахин deploy
хийхэд өөрөө алга болно. Дахин харах бол `$HOME/enp-private/enable-check` нэртэй хоосон файл үүсгээд deploy хийнэ.

### Шинэ сангийн эхний админ

Хэрэглэгчгүй шинэ сан бол cron-оор **нэг удаа** (`PHP_ЗАМ`, `HOME`-ийг `deploy.log`-оос авна):

```
PHP_ЗАМ HOME/enp-private/backend/cron/create-admin.php "Овог Нэр" >> HOME/enp-private/backend/storage/logs/admin.log 2>&1
```

`admin.log`-д гарсан нэг удаагийн кодоор `https://enp.mn/activate` дээр нэвтрэх нэр, нууц үгээ үүсгэнэ.
Дараа нь **cron болон `admin.log`-оо устгана**. Идэвхтэй админ байвал энэ скрипт юу ч хийхгүй.

## 7. Дараагийн шинэчлэлтүүд

**Хөгжүүлэгчийн компьютер дээр:**

```powershell
cd php-app\frontend
npm run package:cpanel     # React build + production vendor → cpanel/build
npm run check:cpanel       # build шинэ эсэхийг шалгана
```
Дараа нь `cpanel/build`-ийг эх кодын хамт commit хийж push хийнэ.

**cPanel дээр:** **Update from Remote** → **Deploy HEAD Commit**. Энэ хоёр товч код шинэчлэхэд **хангалттай**.
(*Update from Remote* дангаараа сайтыг өөрчлөхгүй.)

Нэмэлт алхам шаардах тохиолдол:

| Тохиолдол | Юу хийх |
|---|---|
| Шинэ SQL migration (`deploy.log`: «дутуу») | phpMyAdmin → Import |
| Шинэ `.env` хувьсагч | File Manager-ээр нэмнэ |
| Deploy товч идэвхгүй, «uncommitted changes» | `repositories/enp` доторх Git-ийн файлыг гараар засаж/устгасан. Буцааж анхны байдалд оруулна (`.env` нөлөөлөхгүй) |

`repositories/enp`, `enp.mn`, `enp-private/backend` доторх файлыг сервер дээр гараар **бүү зас** — дараагийн
deploy дарж бичнэ. `enp.mn/assets` дотор хуучин build файлууд үлддэг; хоргүй.

### Буцаах

- **Код:** GitHub дээр `git revert` → *Update from Remote* → *Deploy HEAD Commit*.
- **Яаралтай (зөвхөн backend):** File Manager → `enp-private` → `backend`-ийг `backend.bad`, `backend.prev`-ийг `backend` болгож Rename.
- Сангийн өөрчлөлт зөвхөн хүснэгт **нэмдэг** тул буцаах шаардлагагүй.

## 8. Cron: товлосон мэдэгдэл ба Timely синк

**Нэг** cron бүгдийг хийнэ: товлосон мэдэгдэл, Timely ажилтны синк, ирсэн/явсан цагийн сануулга, ирцийн
хяналт, Timely хүсэлтийн мэдэгдэл, BTGT синк, хугацааны сануулга, илгээх дараалал.

1. Командыг `deploy.log`-оос **хуулна**. Хэлбэр (home нь `/home/mixel` үед):
   ```
   /opt/cpanel/ea-php83/root/usr/bin/php /home/mixel/enp-private/backend/cron/jobs.php >> /home/mixel/enp-private/backend/storage/logs/cron.log 2>&1
   ```
2. Эхлээд `jobs.php`-ийн ард ` --dry-run` нэмж нэг удаа ажиллуулна. `cron.log`-д `DRY-RUN SUCCESS` гарах ёстой
   (юу ч илгээхгүй). Дараа нь тэр cron-ыг устгана.
3. **Хуучин Next.js-ийн cron/сервер хаа нэгтээ ажиллаж байвал зогсооно** — давхар илгээхээс сэргийлнэ.
4. **Cron Jobs** → **Once Per Five Minutes** (`*/5 * * * *`) → командаа `--dry-run`-гүй тавина.

- `.env`-ийг автоматаар олно; `cd` болон хувьсагч бичих хэрэггүй.
- Давхар эхэлбэл нэг нь `LOCKED` гэж алгасна.
- Түр зогсоох: `.env` → `CRON_ENABLED=false`.
- `deploy.log`-д PHP CLI олдоогүй бол Datacom-оос «PHP 8.3 **CLI**-ийн бүтэн зам»-ыг асууна. `cgi-fcgi` тохирохгүй.

## 9. Ажиллаж байгааг шалгах

- [ ] `https://enp.mn` — нэвтрэх хуудас; `/tasks` дээр refresh хийхэд 404 гарахгүй
- [ ] `https://enp.mn/.env` → 403; `http://enp.mn` → `https`
- [ ] Хуучин нууц үгээр нэвтэрсэн; энгийн ажилтан `/management` нээж чадахгүй
- [ ] `/management/timely` → **Холболт шалгах**
- [ ] `/management/notifications/new` → **зөвхөн өөртөө** мэдэгдэл; 10 минутын дараа товлосон мэдэгдэл
- [ ] `/management/sales-analytics` → BTGT холболт
- [ ] Утсанд суулгаж (Add to Home Screen) → Бүртгэл → Мэдэгдэл идэвхжүүлэх
- [ ] `/management/settings` → *Товлосон ажил* сүүлийн 5 минутад ажилласан

## 10. Асуудал шийдэх

| Шинж | Шийдэл |
|---|---|
| 403 `unable to read htaccess file` | Document Root буруу. `$HOME/enp.mn` байх ёстой |
| Passenger / «application startup error» | Application Manager-аас `enp.mn` бүртгэлийг устгана (1-р хэсэг) |
| Хуучин түр хуудас хэвээр | Deploy хийгээгүй, эсвэл өөр салбар сонгосон. Ctrl+F5 |
| Бүх хуудас 500 | cPanel → **Errors**. `Options not allowed here` бол `php-app/deploy/public/.htaccess`-ийн `Options` мөрийг устгаж дахин build/deploy |
| «Серверийн тохиргоо дутуу байна» | `$HOME/enp-private/backend` алга — deploy логоо үзнэ |
| API 500 | `enp-private/backend/storage/logs/php-error.log`; ихэвчлэн `.env`-ийн `DATABASE_URL` эсвэл сангийн эрх |
| AutoSSL амжилтгүй | `/.well-known/`-ийг апп хаадаггүй. DNS A бичлэг хостинг руу заасан эсэхийг Datacom-оор шалгуулна |
| Deploy амжилтгүй | `$HOME/.cpanel/logs/vc_…_git_deploy.log` → `[deploy] АЛДАА:` мөр |

## Нөөц арга: ZIP

Git ажиллахгүй бол `php-app/release/enp-php-production.zip` (`npm run package:cpanel` үүсгэнэ)-ийг `$HOME`-д
задалж, `public/`-ийн агуулгыг `$HOME/enp.mn`, `private/backend`-ийг `$HOME/enp-private/backend` руу хуулна.
`.env`-ийн байршил ижил. Хуучин Node.js хувилбарын заавар: [CPANEL_NODE_DEPLOYMENT_MN.md](CPANEL_NODE_DEPLOYMENT_MN.md).
