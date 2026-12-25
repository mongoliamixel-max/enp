# (Хуучин, Node.js) Datacom Webhost Pro (cPanel) дээр байршуулах

> Энэ бол **хуучин Next.js хувилбарын** заавар (буцаах үед лавлана). Одоогийн PHP хувилбар: [CPANEL_DEPLOYMENT_MN.md](CPANEL_DEPLOYMENT_MN.md).

Энэ заавар Mixel To-Do-г **тусдаа subdomain** (жишээ нь `todo.mixel.mn`), **тусдаа хавтас**, **тусдаа MySQL сан**-д байршуулна. Одоо ажиллаж буй вэб сайтад хүрэхгүй. Доорх `USER`, `todo.mixel.mn`, сангийн нэрийг өөрийнхөөрөө солино.

> Хостинг дээр юу ч хийхээс өмнө cPanel-ийн *Backup* хэсгээс бүрэн нөөц авахыг зөвлөнө.

## 0. Нийцлийн шалгалт

| Шаардлага | Хаанаас шалгах |
|---|---|
| cPanel-д **Application Manager** (эсвэл *Setup Node.js App*) байгаа | cPanel → Software |
| Node.js **20.9+** (22 зөвлөнө) | Application Manager-ийн Node хувилбарын жагсаалт, эсвэл Terminal: `ls /opt/cpanel/ \| grep nodejs` |
| MySQL 5.7+/8 эсвэл MariaDB 10.4+ | cPanel → MySQL Databases (доод хэсэгт хувилбар) |
| Terminal эсвэл SSH (npm, build-д) | cPanel → Advanced → Terminal |
| Cron Jobs | cPanel → Advanced → Cron Jobs |
| Санах ой: build-д ~1.5–2 GB | Хостингийн багц; хүрэлцэхгүй бол 6-р алхмын тайлбар |

## 1. Subdomain ба SSL

1. cPanel → **Domains** → *Create A New Domain* → `todo.mixel.mn`. *Share document root* сонголтыг **унтраана**; document root жишээ нь `/home/USER/todo.mixel.mn` (апп өөрөө өөр хавтаст байна).
2. DNS нь Datacom дээр бол автоматаар үүснэ; өөр газар бол `todo` A бичлэгийг хостингийн IP руу заана.
3. cPanel → **SSL/TLS Status** → `todo.mixel.mn` → *Run AutoSSL*. HTTPS ажиллахаас нааш PWA суулгах боломжгүй.

## 2. Код байршуулах

Апп-ын хавтас: `/home/USER/mixel-todo` (public_html-ээс **гадна**).

**Git ашиглах бол** (cPanel → Git Version Control эсвэл Terminal):
```bash
cd ~ && git clone <таны-repo-хаяг> mixel-todo
```

**Архиваар** (компьютер дээрээ PowerShell):
```powershell
git archive --format=zip -o mixel-todo.zip HEAD
```
cPanel → File Manager → `/home/USER/mixel-todo` хавтас үүсгэж zip-ээ upload хийгээд *Extract*. `node_modules`, `.next`, `.env`, `prisma/*.db`-г **upload хийхгүй**.

## 3. MySQL сан

1. cPanel → **MySQL Databases**: шинэ сан `USER_mixeltodo`, шинэ хэрэглэгч `USER_mixelapp` (хүчтэй нууц үг), хэрэглэгчийг санд нэмэхдээ **ALL PRIVILEGES** (зөвхөн энэ санд).
2. cPanel → **phpMyAdmin** → зүүн талаас `USER_mixeltodo` → **Import** → `database/database.sql` → Go.
   - Файл `CREATE DATABASE`, `DROP` агуулахгүй, зөвхөн сонгосон санд хүснэгт үүсгэнэ.
   - Ажилтан, нууц үг, түлхүүр агуулахгүй (эрх, анхны тохиргоо л бий).
   - `_prisma_migrations` хүснэгтэд baseline бичлэг орсон тул дараа нь `prisma migrate deploy` санг «шинэчлэгдсэн» гэж танина.

> phpMyAdmin ашиглахгүй бол: 5-р алхмын дараа Terminal дээр `npx prisma migrate deploy` нь ижил үр дүнтэй.
> Хэрэв сан аль хэдийн хүснэгттэй боловч `_prisma_migrations` байхгүй бол (гараар үүсгэсэн): `npx prisma migrate resolve --applied 20261222120000_mysql_baseline`.

## 4. Орчны хувьсагч (`.env`)

Апп-ын хавтаст `/home/USER/mixel-todo/.env` файл үүсгэнэ (File Manager → New File), эрхийг **600** болгоно (Permissions). Cron-оор ажиллах скрипт ч энэ файлаас уншина.

```ini
APP_NAME="Mixel To-Do"
APP_ENV=production
APP_URL=https://todo.mixel.mn
TZ=Asia/Ulaanbaatar
APP_SECRET=<48+ санамсаргүй тэмдэгт>
DATABASE_URL="mysql://USER_mixelapp:НУУЦ_ҮГ@localhost:3306/USER_mixeltodo?connection_limit=5"
SCHEDULER_ENABLED=false
TIMELY_API_BASE_URL=https://api.timely.mn/openapi
TIMELY_API_KEY=<Timely түлхүүр — зөвхөн энд>
TIMELY_EMPLOYEE_SYNC_ENABLED=false
TIMELY_NOTIFICATIONS_ENABLED=false
TIMELY_AUTOMATION_ENABLED=false
```
- `APP_SECRET` үүсгэх (Terminal): `openssl rand -base64 48`
- Нууц үгэнд `@ : / # ? %` байвал URL-encode хийнэ.
- `SEED_DEMO_PASSWORD`, `SHOW_TEST_ACCOUNTS`-ийг production-д бүү тохируул.
- Timely-н гурван switch-ийг эхлээд `false` байлгаж, апп хэвийн ажилласны дараа нэг нэгээр асаана.
- Application Manager-ийн *Environment Variables* хэсэгт ижил утгыг давхар оруулж болно (тэнд оруулсан утга `.env`-ээс давуу).

## 5. Application Manager-т бүртгэх

cPanel → **Application Manager** → *Register Application*:

| Талбар | Утга |
|---|---|
| Application Name | `mixel-todo` |
| Deployment Domain | `todo.mixel.mn` |
| Base Application URL | `/` |
| Application Path | `mixel-todo` (home-оос харьцангуй) |
| Deployment Environment | Production |

Passenger нь `app.js`-ийг эхлүүлэх файлаар ашиглана; порт хостоос автоматаар оноогдоно (код тогтмол порт ашиглахгүй).

*(CloudLinux-ийн «Setup Node.js App» байвал: Application root `mixel-todo`, URL `todo.mixel.mn`, Startup file `app.js`, Node 20+/22.)*

## 6. Хамаарал суулгах, build

Terminal дээр (Node замыг 9-р алхмаас олно):

```bash
cd ~/mixel-todo
export PATH=/opt/cpanel/ea-nodejs22/bin:$PATH     # таны хувилбарын зам
node -v                                           # 20.9+ байх ёстой
npm ci                                            # prisma generate автоматаар ажиллана
npx prisma migrate status                         # "up to date" гэж гарна
NODE_OPTIONS=--max-old-space-size=2048 npm run build
mkdir -p logs
```
- Application Manager-ийн *Ensure dependencies* товч `npm install` ажиллуулдаг; build-ийг Terminal-аас хийнэ.
- Build санах ойн хязгаараар зогсвол (`Killed`): `--max-old-space-size=1536` болгож дахин оролдох, эсвэл хостингийн дэмжлэгээс түр санах ой нэмүүлэх. Build-ийг өөр (Linux) машин дээр хийж `.next`-ийг upload хийж болох ч Prisma engine-ийн платформ таарах ёстой тул сервер дээр build хийхийг зөвлөнө.

## 7. Эхлүүлэх, шалгах

1. Application Manager → апп → **Restart** (код/`.env` өөрчлөгдөх бүрт).
2. `https://todo.mixel.mn/login` нээгдэх ёстой.
3. Анхны админ (Terminal): `npm run admin:create -- "Овог Нэр"` → гарсан кодоор `https://todo.mixel.mn/activate`.
4. `https://todo.mixel.mn/management/timely` → *Холболт шалгах*.

**Лог:** Application Manager → апп → logs, эсвэл `~/mixel-todo/logs/`; Passenger алдаа: cPanel → *Errors*. Сервер асахгүй бол `[env] ERROR` мөрийг хайна (жишээ нь APP_SECRET богино, APP_URL https биш, DATABASE_URL буруу).

## 8. Cron (товлосон ажил)

cPanel → **Cron Jobs** → *Add New Cron Job* → **5 минут тутам** (`*/5 * * * *`):

```bash
cd /home/USER/mixel-todo && PATH=/opt/cpanel/ea-nodejs22/bin:$PATH npm run -s jobs:run >> logs/cron.log 2>&1
```
- Нэг ажиллахад: товлосон мэдэгдэл → ажилтны синк (хугацаа болсон бол) → ирсэн/явсан цагийн сануулга → хугацааны сануулга → мэдэгдлийн дараалал.
- Давхар эхэлбэл нэг нь «LOCKED» болж алгасна (өгөгдлийн сангийн түгжээ). Хэн ч нэвтрээгүй үед ажиллана.
- Сануулгын анхдагч цагууд (09:05, 09:20, 18:10, 18:30) 5 минутын хуваарьтай таарна. Өөр цаг сонговол дараагийн cron-оор (5 мин дотор) илгээгдэнэ.
- Шалгах: `npm run -s jobs:dry-run` (юу ч илгээхгүй), `tail -n 50 logs/cron.log`, эсвэл `/management/settings` → *Товлосон ажил*.
- `logs/cron.log` томорвол үе үе хоосолно: `: > logs/cron.log`.

## 9. Node.js-ийн замыг олох

```bash
ls -d /opt/cpanel/ea-nodejs*/bin        # Application Manager (EasyApache) — жишээ: /opt/cpanel/ea-nodejs22/bin
ls -d /opt/alt/alt-nodejs*/root/usr/bin # CloudLinux "Setup Node.js App"
which node; node -v                     # Terminal-д аль хэдийн PATH-д байвал
```
CloudLinux дээр апп-ын хуудсанд харагдах `source /home/USER/nodevenv/mixel-todo/22/bin/activate` командыг `cd`-ийн дараа cron-д нэмж болно.

## 10. Шинэчлэх

```bash
cd ~/mixel-todo
git pull                          # эсвэл шинэ архив extract
export PATH=/opt/cpanel/ea-nodejs22/bin:$PATH
npm ci
npx prisma migrate deploy         # шинэ migration л ажиллана, өгөгдөл устгахгүй
NODE_OPTIONS=--max-old-space-size=2048 npm run build
```
Дараа нь Application Manager → **Restart**.

## 11. Нөөц ба буцаах

- **Сан:** phpMyAdmin → `USER_mixeltodo` → Export (Quick, SQL) өдөр бүр/шинэчлэлийн өмнө; эсвэл cPanel → Backup → *Download a MySQL Database Backup*.
- **Код:** Git commit/tag; архив ашигласан бол өмнөх zip-ээ хадгална.
- **Буцаах:** өмнөх кодоо сэргээгээд `npm ci && npm run build` → Restart. Migration-ийг буцаах шаардлагатай бол шинэчлэлийн өмнөх SQL нөөцөөс сэргээнэ.
- `.env` файлыг тусад нь аюулгүй газар хадгална (Git-д хэзээ ч бүү оруул).
