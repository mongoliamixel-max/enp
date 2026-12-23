# Mixel To-Do

Mixel-ийн ажлын даалгавар, хүсэлт, Timely мэдэгдэл, ирцийн автомат сануулгыг нэг дор удирдах дотоод вэб апп. Компьютер болон гар утсанд ажиллана, утсанд апп шиг суулгаж болно (PWA).
Ажилтны мэдээлэл ба гадаад мэдэгдэл **Timely**-ээр дамжина. Viber, Telegram, WhatsApp, чатбот болон AI үйлчилгээ ашиглахгүй.

## Дэлгэрэнгүй заавар

| Баримт | Агуулга |
|---|---|
| [docs/LOCAL_SETUP_MN.md](docs/LOCAL_SETUP_MN.md) | Windows компьютер дээр MySQL/MariaDB-тай ажиллуулах, тест |
| [docs/CPANEL_DEPLOYMENT_MN.md](docs/CPANEL_DEPLOYMENT_MN.md) | Datacom cPanel (Application Manager / Passenger) дээр subdomain-д байршуулах, cron |
| [docs/TIMELY_INTEGRATION_MN.md](docs/TIMELY_INTEGRATION_MN.md) | Timely OpenAPI холболт, эрх (scope), мэдэгдэл, ирцийн сануулга, хязгаарлалт |
| [docs/btgt-integration.md](docs/btgt-integration.md) | BTGT GPS борлуулалтын дата: холболт, таталт, сувгийн ангилал, шинжилгээ, Excel, cron |

## Бүтэц

- **Next.js 15** (App Router, server actions) + React 19 + Tailwind 4. shadcn/ui хэв маягийн компонентуудыг төсөл дотор бичсэн (`src/components/ui`), гадаад UI сан ашиглаагүй.
- **MySQL / MariaDB** (utf8mb4, InnoDB) + Prisma. Шинэ сан: `database/database.sql`-ийг phpMyAdmin-д import хийнэ. Шинэчлэл: `npx prisma migrate deploy`.
- **Production эхлүүлэх файл:** `app.js` (Phusion Passenger). Static export ашиглахгүй.
- **Товлосон ажил:** cron → `npm run jobs:run` (товлосон мэдэгдэл, ажилтны синк, ирцийн сануулга, хугацааны сануулга, мэдэгдлийн дараалал). Өгөгдлийн сангийн түгжээтэй тул давхар ажиллахгүй.
- **Эрхийн шалгалт бүгд сервер дээр** (`src/server/access.ts`, `directory.ts`, `page-guards.ts`). Товч нуух нь зөвхөн тав тухад.
- **Мэдэгдэл:** өөрчлөлттэй нэг транзакцид outbox мөр → диспетчер Timely `POST /notifications` руу Idempotency-Key-тэй илгээнэ (`src/server/notifications/outbox.ts`).

## Эрх

| Эрх | Боломж |
|---|---|
| Ажилтан | Өөрийн ажлыг хүлээн авах, эхлүүлэх, дуусгах; хугацаа сунгах, өөрчлөх, асуудал мэдэгдэх хүсэлт |
| Менежер | Хариуцсан хэлтэс, шууд харьяа ажилтанд ажил өгөх, засах, цуцлах, шалгах; хүсэлт шийдэх |
| Системийн админ | `/management`: ажилтан, эрх, Timely тохиргоо, мэдэгдэл илгээх/товлох, түүх, системийн тохиргоо |

## Удирдлагын хэсэг (`/management`)

Ерөнхий удирдлага · Ажлын удирдлага · Ажилтнууд · Хандах эрх · Мэдэгдэл · Илгээсэн түүх · Үйлдлийн түүх · Системийн тохиргоо · Timely тохиргоо.
Зөвхөн системийн админд нээгдэнэ (бусдад 404). Хуучин `/admin` хаяг `/management` руу шилжинэ.

## Түгээмэл командууд (PowerShell)

```powershell
npm ci                    # хамаарал суулгах (prisma generate автоматаар)
npm run dev               # http://localhost:3000
npm run typecheck; npm run lint; npm test
npm run build; npm start  # production горимоор (app.js)
npm run test:e2e          # асаалттай апп-ыг Edge/Chrome-оор утас/компьютерийн өргөнөөр шалгах
npm run jobs:dry-run      # товлосон ажлыг юу ч илгээлгүй шалгах
npm run jobs:run          # товлосон ажлыг ажиллуулах (cron үүнийг дууддаг)
npm run db:sql            # migration-оос database/database.sql дахин үүсгэх
npm run admin:create -- "Овог Нэр"     # анхны админ + идэвхжүүлэх код
npm run cleanup:test-users             # туршилтын бүртгэлийн тайлан (өөрчлөхгүй)
npm run timely:check                   # Timely холболт, эрхийг шалгах (уншина, илгээхгүй)
```

## Гар утсанд суулгах (PWA)

- **Android (Chrome):** хаягаа нээх → ⋮ → *Апп суулгах* / *Нүүр дэлгэцэд нэмэх*.
- **iPhone (Safari):** хаягаа нээх → Хуваалцах → *Нүүр дэлгэцэд нэмэх* (Add to Home Screen).
- Апп дотор: *Бүртгэл → Апп суулгах* хэсэгт ижил заавар бий.

HTTPS шаардлагатай (localhost-оос бусад). Service worker зөвхөн лого, icon, `/_next/static` файлыг кэшлэнэ; хуудас, ажилтны өгөгдөл кэшлэхгүй. Гарахад төхөөрөмж дээрх кэш, хадгалсан өгөгдөл цэвэрлэгдэнэ.

## Android / iOS (Capacitor)

Native апп нь байршуулсан HTTPS сайтыг ачаалдаг бүрхүүл (`capacitor.config.ts`, `mobile-shell/`).

```powershell
$env:CAP_SERVER_URL = "https://todo.example.mn"
npx cap add android; npx cap sync android; npx cap open android   # Android Studio → Build
```
Шаардлага: Android Studio + JDK 21; iOS-д macOS, Xcode, Apple Developer бүртгэл. **Энэ төсөлд APK болон App Store апп бүтээгдээгүй, туршигдаагүй** — одоогоор PWA байдлаар ашиглана.

## Хязгаарлалт

- Timely мэдэгдэлд товч, deep link байхгүй (API дэмждэггүй). «API хүлээн авсан» нь утсанд хүрсэн, уншсан гэсэн үг биш.
- Timely-н шинэ хүсэлтийн мэдэгдэл: OpenAPI хүсэлтийн жагсаалт, батлах хүнийг өгдөггүй тул идэвхгүй (дэлгэрэнгүй TIMELY_INTEGRATION_MN.md).
- Файл хавсралт, чат, тайлан байхгүй (зориуд).
