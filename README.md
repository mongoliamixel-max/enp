# Mixel To-Do

Ажлын даалгавар, хүсэлтийг нэг дор удирдах дотоод, гар утсанд зориулсан вэб апп (PWA).
Ажилтны мэдээлэл ба гадаад мэдэгдэл нь **Timely**-ээр дамжина. Viber, Telegram, чатбот хасагдсан (хуучин код `_archive/`-д).

## Бүтэц

- Next.js 15 (App Router, server actions) + React 19 + Tailwind 4, Prisma + SQLite (`prisma/dev.db`).
- Бүх эрхийн шалгалт серверт (`src/server/access.ts`, `tasks.ts`, `requests.ts`). Товч нуух нь зөвхөн тав тухад.
- Мэдэгдэл: бизнес өөрчлөлттэй нэг транзакцид outbox мөр үүснэ → диспетчер Timely `POST /notifications` руу Idempotency-Key-тэй илгээнэ (`src/server/notifications/outbox.ts`).
- Timely клиент: зөвхөн баримтжуулсан 4 endpoint (`src/server/timely/client.ts`). Түлхүүр зөвхөн серверт.

## Эрх

| Эрх | Боломж |
|---|---|
| Ажилтан | Өөрийн ажлыг хүлээн авах, эхлүүлэх, дуусгах; хугацаа сунгах / өөрчлөх / асуудал мэдэгдэх хүсэлт |
| Менежер | Өөрийн хэлтэс, шууд харьяа ажилтанд ажил өгөх, засах, цуцлах, шалгах; хүсэлт шийдэх |
| Системийн админ | Ажилтан, хэлтэс, эрх, идэвхжүүлэх код, Timely холболт, синк, мэдэгдлийн тохиргоо |

## Windows / VS Code дээр ажиллуулах

```powershell
npm install
Copy-Item .env.example .env      # дараа нь APP_SECRET, CRON_SECRET зэргийг бөглөнө
npx prisma migrate deploy        # өгөгдөл устгахгүй, зөвхөн шинэ migration
npm run db:seed                  # зөвхөн хөгжүүлэлтэд: туршилтын хэрэглэгчид
npm run dev                      # http://localhost:3000
```

Шалгах: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.

Хөгжүүлэлтийн нэвтрэх нэр: `admin`, `bat` (менежер), `saraa`, `temuulen`, `nomin`; нууц үг нь `.env`-ийн `SEED_DEMO_PASSWORD`.

## Анхны админ (production)

```powershell
npm run admin:create -- "Овог Нэр"     # эсвэл: npm run admin:create -- --login admin
```
Хэвлэгдсэн нэг удаагийн кодыг `<APP_URL>/activate` хуудсанд оруулж нэвтрэх нэр, нууц үгээ тохируулна (72 цаг хүчинтэй).
Бусад ажилтанд: **Удирдлага → Ажилтан → нэр → Идэвхжүүлэх код**. Нэр, утас, Timely ID-гаар шууд нэвтрэх боломжгүй.

## Timely холбох

1. Timely-ээс `company:read`, `employee:read`, `notification:send` эрхтэй түлхүүр авна.
2. `.env` дотор `TIMELY_API_KEY=timely_sk_...`, `TIMELY_MOCK=false`. Серверээ дахин асаана. (Түлхүүрийг `NEXT_PUBLIC_` хувьсагчид хэзээ ч бүү тавь.)
3. Шалгах: `npm run timely:check` (зөвхөн тоо хэвлэнэ) эсвэл **Удирдлага → Timely → Холболт шалгах**.
4. Синк: `TIMELY_EMPLOYEE_SYNC_ENABLED=true` → **Ажилтны синк**. Синк нь зөвхөн нэр, утас, албан тушаал, хэлтэс, ажлын төлөв авна (РД, ТТД, цалин, данс, ээлжийн амралт авахгүй). Хариу дутуу эсвэл алдаатай бол хэнийг ч хаахгүй; 2 удаагийн бүрэн синкт байхгүй бол л хаана.

## Мэдэгдэл туршиж идэвхжүүлэх

1. Анхдагчаар илгээхгүй — мэдэгдэл зөвхөн бүртгэгдэнэ (SIMULATED).
2. `.env`: `TIMELY_NOTIFICATIONS_ENABLED=true`, серверээ дахин асаана.
3. **Удирдлага → Мэдэгдэл**: туршилтын жагсаалтад өөрийгөө (≤5 хүн) нэмнэ → **Жинхэнэ мэдэгдэл идэвхжүүлэх** (`ИДЭВХЖҮҮЛЭХ` гэж бичнэ) → **Туршилтын мэдэгдэл**.
4. Бүх ажилтанд нээх: туршилтын горимыг унтраах (`БҮГД` гэж бичнэ). Өдрийн квот: идэвхтэй ажилтан бүрт 2 (хамгийн багадаа 100).

Мэдэгдлийн текст ерөнхий ("Танд шинэ ажлын даалгавар оноолоо…") — түгжээтэй дэлгэцэд нууц мэдээлэл гарахгүй.

## Гар утсанд суулгах (PWA)

- **Android (Chrome):** хаягаа нээх → ⋮ → *Апп суулгах* / *Нүүр дэлгэцэд нэмэх*.
- **iPhone (Safari):** хаягаа нээх → Хуваалцах → *Home Screen-д нэмэх*.
PWA суулгахад HTTPS шаардлагатай (localhost-оос бусад). Service worker нь зөвхөн лого, icon, `/_next/static` кэшлэнэ; хуудас, өгөгдлийг кэшлэхгүй.

## Android / iOS (Capacitor)

Апп нь сервер талын рендер ашигладаг тул native апп нь байршуулсан HTTPS сайтыг ачаалдаг бүрхүүл юм (`capacitor.config.ts`, `server.url`).

```powershell
$env:CAP_SERVER_URL = "https://таны-домэйн"
npx cap add android      # нэг удаа
npx cap sync android
npx cap open android     # Android Studio → Build → Generate Signed Bundle/APK
```
Шаардлага: Android Studio + JDK 21. **iOS:** macOS, Xcode 16+, Apple Developer бүртгэл (`npx cap add ios`, `npx cap open ios`). Энэ төсөлд native build хийгдээгүй, туршигдаагүй.

## Production

- `APP_ENV=production`, `APP_URL=https://...`, 32+ тэмдэгттэй `APP_SECRET` заавал (байхгүй бол сервер асахгүй).
- Олон instance эсвэл serverless дээр `SCHEDULER_ENABLED=false` болгоод `POST /api/cron/run`-ийг минут тутам `Authorization: Bearer <CRON_SECRET>`-тэй дуудна.
- PostgreSQL руу шилжихдээ `prisma/schema.prisma`-ийн `provider`-ийг сольж, шинэ migration үүсгэнэ.

## Хязгаарлалт

- Timely мэдэгдэлд товч, deep link байхгүй (API дэмждэггүй). "Хүлээн авсан" нь ажилтан уншсан гэсэн үг биш.
- Timely `GET /employees` зөвхөн идэвхтэй ажилтныг өгдөг; ажлаас гарсныг шууд мэдэх боломжгүй.
- Файл хавсралт, чат, тайлан байхгүй (зориуд).
