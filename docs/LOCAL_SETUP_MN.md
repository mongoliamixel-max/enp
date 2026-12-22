# Windows компьютер дээр ажиллуулах

## 1. Шаардлага

- **Node.js 20.9+** (22 эсвэл 24 LTS зөвлөнө): https://nodejs.org → `node -v`
- **MySQL 8** эсвэл **MariaDB 10.6+**. Аль нэгийг суулгана:
  - MariaDB: https://mariadb.org/download → Windows MSI. Суулгахдаа root нууц үг тохируулж, 3306 портыг үлдээнэ.
  - MySQL: https://dev.mysql.com/downloads/installer → *Server only*.
  - XAMPP ашигладаг бол түүний MariaDB-г ашиглаж болно.
- VS Code (заавал биш).

## 2. Өгөгдлийн сан ба хэрэглэгч үүсгэх

HeidiSQL, MySQL Workbench эсвэл `mysql -u root -p` дээр (нууц үгийг өөрийнхөөрөө солино):

```sql
CREATE DATABASE mixel_todo CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'mixel_app'@'localhost' IDENTIFIED BY 'ӨӨРИЙН_НУУЦ_ҮГ';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, DROP ON mixel_todo.* TO 'mixel_app'@'localhost';

-- Тест ажиллуулах бол тусдаа сан (нэр нь _test-ээр төгсөнө, тест бүр өгөгдлийг нь устгана):
CREATE DATABASE mixel_todo_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, DROP ON mixel_todo_test.* TO 'mixel_app'@'localhost';
```

> `DROP` эрх нь зөвхөн Prisma migration-д хэрэгтэй (тест санд ч). Хүсвэл migration хийсний дараа хурааж авч болно.

## 3. `.env` тохируулах

Таны одоогийн `.env` файлд Timely түлхүүр байгаа тул **файлыг бүхэлд нь бүү соль** — зөвхөн дараах мөрүүдийг засна/нэмнэ:

```ini
DATABASE_URL="mysql://mixel_app:ӨӨРИЙН_НУУЦ_ҮГ@127.0.0.1:3306/mixel_todo?connection_limit=5"
TIMELY_AUTOMATION_ENABLED=false
SCHEDULER_ENABLED=true          # зөвхөн npm run dev үед; production-д false
```

Нууц үгэнд `@ : / # ? %` тэмдэгт байвал URL-encode хийнэ (жишээ нь `@` → `%40`).
Шинээр эхэлж байгаа бол: `Copy-Item .env.example .env` гээд бөглөнө. Бусад хувьсагчийн тайлбар `.env.example`-д бий.

## 4. Суулгах, сан бэлдэх

```powershell
cd C:\Users\user\Desktop\Project-notification
npm ci
npx prisma migrate deploy        # хүснэгтүүдийг үүсгэнэ (database/database.sql-тэй ижил)
npx prisma migrate status        # "Database schema is up to date!" гэж гарна
```

Өмнөх SQLite өгөгдлөө (`prisma/dev.db`) MySQL руу хуулах (зөвхөн хоосон санд, нэг удаа):

```powershell
npm run db:import-sqlite              # туршилт: юу хуулахыг харуулна, өөрчлөхгүй
npm run db:import-sqlite -- --apply   # хуулна
```
SQLite файлыг уншина, өөрчлөхгүй. Сесс хуулагдахгүй тул бүгд дахин нэвтэрнэ.

## 5. Ажиллуулах

```powershell
npm run dev
```
- Апп: **http://localhost:3000**
- Удирдлага: **http://localhost:3000/management** (системийн админ)

Админ байхгүй бол: `npm run admin:create -- "Овог Нэр"` → гарсан кодоор http://localhost:3000/activate хуудсанд нэвтрэх нэр, нууц үгээ тохируулна.

Production горимоор шалгах: `npm run build` → `$env:APP_URL="http://localhost:3000"; npm start`.

## 6. Туршилтын бүртгэл цэвэрлэх

```powershell
npm run cleanup:test-users                    # тайлан (өөрчлөхгүй)
npm run cleanup:test-users -- --apply         # backups/ дотор JSON нөөц хадгалж, идэвхгүй болгоно
```
Системийн админ эрхтэй бүртгэлийг автоматаар өөрчлөхгүй (MANUAL_REVIEW). Түүхтэй бүртгэлийг устгахгүй, зөвхөн хаана.

## 7. Мэдэгдэл, автоматжуулалтыг аюулгүй турших

1. Timely түлхүүргүй эсвэл `TIMELY_MOCK=true` үед бүх зүйл «Туршилт (MOCK)» горимд ажиллана — Timely руу юу ч илгээхгүй.
2. `/management/notifications/new` — хүлээн авагч сонгоод илгээхэд түүхэнд «Туршилт (илгээгээгүй)» гэж бүртгэгдэнэ (жинхэнэ мэдэгдэл идэвхжээгүй үед).
3. Жинхэнэ туршилт: `.env`-д `TIMELY_NOTIFICATIONS_ENABLED=true` → апп-ыг дахин асаах → `/management/timely` → *Жинхэнэ мэдэгдэл идэвхжүүлэх* (ИДЭВХЖҮҮЛЭХ гэж бичнэ) → туршилтын жагсаалтад өөрийгөө нэмэх → *Туршилтын мэдэгдэл илгээх* → өөрийгөө сонгож баталгаажуулна. Нэг мэдэгдэл Timely-н өдрийн квотоос хасагдана (CRM-тэй хуваалцдаг).
4. Ирцийн сануулга: `/management/timely` → карт бүрийн *Туршиж үзэх* — юу ч илгээлгүй хэдэн хүнд очих байсныг тоолно (түлхүүрт `attendance:read` хэрэгтэй).
5. Товлосон ажил: `npm run jobs:dry-run`.

## 8. Тест

```powershell
$env:TEST_DATABASE_URL="mysql://mixel_app:ӨӨРИЙН_НУУЦ_ҮГ@127.0.0.1:3306/mixel_todo_test"
npm run typecheck
npm run lint
npm test
npm run build
# Апп асаалттай үед (өөр терминалд npm start):
npm run test:e2e -- --base=http://localhost:3000
```
`test:e2e` суулгасан Edge/Chrome-ыг ашиглан бүх хуудсыг утас (390px) ба компьютер (1366px) өргөнөөр нээж, хэвтээ гүйлгээ, харагдах ID, алдааны хуудас, эрхийн хамгаалалтыг шалгана. Зураг `ui-check-output/`-д хадгалагдана.
