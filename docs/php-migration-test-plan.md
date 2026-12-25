# PHP шилжилтийн тестийн төлөвлөгөө ба хамрах хүрээ

Бүх тест **синтетик өгөгдөл**, `mixel_todo_test` сан (нэр нь `_test`-ээр төгсөөгүй бол тест эхлэхгүй),
Timely **MOCK**, BTGT **ариутгасан HTML fixture** ашиглана. Бодит мэдэгдэл илгээхгүй, BTGT/Timely-д
бичихгүй, үндсэн санд хүрэхгүй.

```bash
# PHP (php-app/backend), TEST_DATABASE_URL = ..._test
php vendor/bin/phpunit                 # 92 тест, 960 assertion
# Frontend (php-app/frontend)
npx tsc --noEmit && npx vitest run     # 14 тест
npm run build
# Багц + аюулгүй байдлын шалгалт + ZIP
npm run package:cpanel
```

## Node ↔ PHP ижил оролт / гаралт (детерминист дүрэм)

| Дүрэм | Харьцуулалт | Тест |
|---|---|---|
| bcrypt (bcryptjs `$2a$/$2b$`) | Node-ийн үүсгэсэн hash PHP-д таарна | `FoundationTest::testBcryptjsHashesVerifyInPhp` |
| Идэвхжүүлэх код (HMAC) | Node-ийн томьёотой ижил | `WorkTest::testActivationCodeFlowCompatibleWithNodeHmac` |
| Сесс | Next.js-ийн сесс токен PHP-д хүчинтэй | `AuthTest::testExistingNextJsSessionStaysValid` |
| `safeAppPath` / deep link | Ижил хүлээн авах/татгалзах жагсаалт | `FoundationTest::testSafeAppPath*`, vitest `client-libs` |
| Давтагдах товын дараагийн огноо | Node тестийн ижил тохиолдлууд | `ServicesTest::testOnce*/testWeekly*/testMonthly*/testInterval*` |
| Ирцийн сануулгын шат | Ижил цонх | `ServicesTest::testDueStageWindows` |
| BTGT HTML задлалт, мөнгөн дүн | Node-ийн ижил fixture → ижил тоо | `Unit\BtgtTest::testNumbers/testInvoice/testShipmentListAndOrders/testShopOrders`, `testDecimalArithmetic` |
| BTGT ангилал, Excel | Ижил ангилал, багана, формула хамгаалалт | `Unit\BtgtTest::testClassificationRangesAndExportSafety`, `Integration\BtgtTest::testAnalyticsClassificationAndExport` |

## Шаардлагын жагсаалт → тест

| Шаардлага | Тест | Төлөв |
|---|---|---|
| Нэвтрэлтийн нийцэл, сесс | `AuthTest` (6) | ✅ |
| bcrypt | `testBcryptjsHashesVerifyInPhp` | ✅ |
| Эрх, зөвшөөрөлгүй хандалт | `ManagementTest::testManagementIsAdminOnly…`, `WorkTest::testOutOfScope…`, `testEmployeeStatusFlowReviewAndIdor`, `BtgtTest::testAccessIsAdminOnly…`, `ComplianceTest::testApiIsAdminOnly…` | ✅ |
| Ажилтны удирдлага | `testCreateEmployeeAndDepartmentAndRoles`, `testDeactivate…` | ✅ |
| Админы нууц үг сэргээх | `testAdminPasswordResetRequiresStepUpAndRevokesEverything`, `testResetPermission` | ✅ |
| Даалгавар үүсгэх / дуусгах | `testManagerCreatesTask…`, `testEmployeeStatusFlowReviewAndIdor`, `testUpdateAndCancel` | ✅ |
| Хүсэлт батлах | `testRequestExtendDeadlineApproveOnce` | ✅ |
| Timely ирц задлах | `ComplianceTest::testEvaluate…` (Mock хүрээ), `ManagementTest::testSettingsAndSyncPreviewAndMockSync` | ✅ |
| Ажлын хуваарь (локал, баталгаажсан) | `ComplianceTest::testApiIsAdminOnlyAndRequiresVerification` | ✅ |
| Ирсэн цаг дутуу (A) / явсан цаг дутуу (B) / өдөр бүтэн (C) | `testClassifyDayNeverTurnsUnknownIntoViolation`, `testEvaluateStores…` | ✅ |
| Бямба гарагийн хуваарь | `testClassifyDay…` (weekdays 1–6) | ✅ |
| Батлагдсан / хүлээгдэж буй чөлөө | Timely хүсэлт байвал (`present`) → `HAS_REQUEST`, зөрчил биш | ✅ |
| Тодорхойгүй API мэдээлэл | `unknown` → `UNVERIFIED`; алдаа/хоосон → `DATA_UNAVAILABLE` | ✅ |
| Цалингийн бэлэн байдал (I) | `Compliance::timesheetList` — Timely API-д цагийн тайлан хаах endpoint байхгүй тул **хэсэгчлэн** | 🟡 хэсэгчлэн |
| Мэдэгдэл үүсгэх, давхардал | `testScheduleLifecycleAndCronSendsOnce`, `testWeekAndRepeatRulesAndNotificationGating` (dedupe), `testPastDeadlineAndRuleChannelBoth`, `testDisabledRuleSendsNothing` | ✅ |
| Давтагдах тов | `ServicesTest` 4 тест | ✅ |
| Cron давхцал (lock) | `testJobsDryRunWritesOnlyTheRunRecordAndLockPreventsOverlap`, `BtgtTest::testLeaseResumeRateLimitCancelAndLock` | ✅ |
| Cron вэбээс хаалттай, унтраах | `PagesApiTest::testCronRunnerRefusesWebAndHonoursDisableSwitch` | ✅ |
| BTGT сесс | `BtgtTest::testEncryptedSessionPersistedAndReused`, `Unit\BtgtTest::testSessionExpiryReloginOnce…` | ✅ |
| BTGT HTML, нэхэмжлэлийн дүн, борлуулалтын шинжилгээ, Excel | `Unit\BtgtTest` (17), `Integration\BtgtTest` (8) | ✅ |
| PWA бүртгэл, Web Push payload | `testWebPushDeliveryUsesOnlyOwnActiveDevices`, `testPushEndpointGuard`, vitest `pwa-security` | ✅ |
| Мэдэгдлийн deep link | `testInboxDeepLinkMarksReadAndNeverLeaksOthers`, vitest `notify-links` | ✅ |
| CSRF | `AuthTest::testCsrfAndOriginAreEnforced` | ✅ |
| SQL injection | `DeployTest::testSqlInjectionAttemptsAndUnknownRoutesAreHarmless` (+ бүх query PDO prepared) | ✅ |
| Хуудсыг шууд refresh / SPA fallback | `DeployTest::testPublicHtaccessRoutesApiAndProtectsFiles` + багцын smoke test (`/management/tasks` → index.html 200) | ✅ |
| API алдааны хариу | `DeployTest` (404 JSON envelope), `PagesApiTest` | ✅ |
| Нууц задрахгүй | `PagesApiTest::testManagementPageEndpointsAnswerWithoutSecrets`, `DeployTest`, vitest bundle scan, `package:cpanel` scan | ✅ |
| Устгах SQL байхгүй | `ComplianceTest::testMigrationGuardRefusesDestructiveSql`, `DeployTest::testShippedSqlIsNonDestructive` | ✅ |

## Багцын smoke test (гараар, 2026-12-25)

ZIP-ийг cPanel-ийн бүтэц (`Notification/` + `enp-private/`)-ээр задалж, test сантай, PHP built-in server +
`.htaccess`-ийг дуурайсан router-оор: `/api/auth/me` 200 JSON, `/n/<id>` 303, `/management/tasks` 200 (SPA),
manifest/sw.js 200, `/.env` 403, `enp-check.php` бүгд ✔, `cron/jobs.php --dry-run` SUCCESS, `migrate.php --dry-run` OK.

## Шалгаагүй (production дээр гараар шалгана)

- Бодит Apache/LiteSpeed дээрх `.htaccess` (Datacom-ын AllowOverride тохиргоо) — заавар 16, 19.
- Бодит Timely API, бодит BTGT сервер, бодит push үйлчилгээ (FCM/APNs) — заавар 21–25.
- Datacom-ын CLI PHP зам — заавар 18.1.
