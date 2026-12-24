# Next.js → React + Vite + PHP шилжилтийн бүртгэл (inventory)

Эх сурвалж: `main` салбарын `542b492` commit-ийн бодит код (автоматаар цуглуулж, гараар нэгтгэсэн). Шилжилтийн явцад төлөвийг шинэчилнэ.

**Хэмжээ:** 29 хуудас, 3 route handler, 95 server action, 38 Prisma модель, ~8 500 мөр серверийн TS, ~8 650 мөр TSX, ~3 100 мөр тест (183 тест).

**Төлөвийн тэмдэглэгээ:** ⬜ эхлээгүй · 🟨 хийгдэж буй · ✅ PHP + React дууссан, тесттэй · ⚠ хязгаарлалттай

## 1. Нэвтрэлт, бүртгэл

| Анхны route | Анхны action / route | Анхны service | Модель | Эрх | React route | PHP endpoint | PHP service | Төлөв | Тест |
|---|---|---|---|---|---|---|---|---|---|
| `/login` | `loginAction` | `server/auth` (verifyLogin, createSession, rate limit) | Employee, Session, AuditLog | нийтийн | `/login` | `POST /api/auth/login` | `Auth\AuthService` | ⬜ | auth.test.ts |
| (бүх хуудас) | `logoutAction` | destroySession (+push revoke) | Session, PushSubscription | нэвтэрсэн | — | `POST /api/auth/logout` | AuthService | ⬜ | auth.test.ts |
| `/activate` | `activationAction` | `server/activation` | EmployeeInvitation, Employee | нийтийн (код) | `/activate` | `GET /api/activation/check`, `POST /api/activation` | `Auth\ActivationService` | ⬜ | auth.test.ts |
| `/account` | `changePasswordAction` | auth | Employee, Session | нэвтэрсэн | `/account` | `POST /api/account/password` | AuthService | ⬜ | auth.test.ts |
| `/account/password` | changePasswordAction (албадан) | auth (mustChangePassword gate) | Employee | нэвтэрсэн | `/account/password` | дээрх + middleware gate | `Middleware\Auth` | ⬜ | password-admin.test.ts |
| middleware | `src/middleware.ts` | x-mixel-path, нэвтрээгүй → /login?next= | — | — | React guard + PHP 401 | бүх `/api/*` | `Middleware\Auth` | ⬜ | pwa.test.ts |

## 2. Ажил, хүсэлт

| Анхны route | Action | Service | Модель | Эрх | React | PHP | Төлөв | Тест |
|---|---|---|---|---|---|---|---|---|
| `/` | — | `tasks.homeData` | Task, TaskAssignee, Request | нэвтэрсэн | `/` | `GET /api/home` | ⬜ | tasks.test.ts |
| `/tasks` | — | myAssignments, tasksCreatedBy | Task, TaskAssignee | нэвтэрсэн | `/tasks` | `GET /api/tasks` | ⬜ | tasks.test.ts |
| `/tasks/new` | `createTaskAction` | createTask, pickerPeople | Task, TaskAssignee, TaskEvent, Notification, InboxNotification | менежер | `/tasks/new` | `POST /api/tasks`, `GET /api/directory?purpose=assign` | ⬜ | tasks.test.ts |
| `/tasks/:id` | changeStatusAction, reviewAction, cancelTaskAction | taskForViewer, changeMyStatus, reviewAssignment, cancelTask | + outbox | нэвтэрсэн / эзэмшигч | `/tasks/:id` | `GET /api/tasks/{id}`, `POST /api/assignments/{id}/status`, `POST /api/assignments/{id}/review`, `POST /api/tasks/{id}/cancel` | ⬜ | tasks.test.ts |
| `/tasks/:id/edit` | `updateTaskAction` | updateTask, canManageTask | + outbox | эзэмшигч | `/tasks/:id/edit` | `PUT /api/tasks/{id}` | ⬜ | tasks.test.ts |
| `/requests`, `/requests/new` | createRequestAction, decideRequestAction, cancelRequestAction | `server/requests` | Request, TaskAssignee, outbox | нэвтэрсэн | `/requests`, `/requests/new` | `GET/POST /api/requests`, `POST /api/requests/{id}/decide`, `/cancel` | ⬜ | requests.test.ts |

## 3. Апп доторх мэдэгдэл, PWA, Web Push

| Анхны | Action | Service | Модель | React | PHP | Төлөв | Тест |
|---|---|---|---|---|---|---|---|
| `/notifications` | markReadAction, markAllReadAction | — | InboxNotification | `/notifications` | `GET /api/notifications`, `POST /api/notifications/{id}/read`, `POST /api/notifications/read-all` | ⬜ | push-notifications.test.ts |
| `/n/:id` (route.ts) | — | ownership, safeAppPath | InboxNotification | — (PHP redirect, SPA биш) | `GET /n/{id}` → PHP | ⬜ | notify-links.test.ts |
| `/account` (PwaSetup) | registerPushAction, unregisterPushAction, revokeDeviceAction, sendTestPushAction | `push/webpush` | PushSubscription, outbox | `/account` | `POST /api/push/subscriptions`, `DELETE /api/push/subscriptions`, `DELETE /api/push/devices/{id}`, `POST /api/push/test` | ⬜ | push-notifications.test.ts |
| `public/sw.js`, manifest, иконууд | — | — | — | хэвээр (static) | — | ⬜ | pwa.test.ts |
| Web Push илгээгч | — | dispatchWebPush (web-push npm) | Notification, PushSubscription | — | cron | `Notifications\WebPushDispatcher` (minishlink/web-push) | ⬜ | push-notifications.test.ts |

## 4. Удирдлага (admin)

| Анхны route | Action | Service | Модель | React | PHP | Төлөв |
|---|---|---|---|---|---|---|
| `/management` | — | health.systemHealth | олон | `/management` | `GET /api/management/overview` | ⬜ |
| `/management/employees` | previewSyncAction, syncEmployeesAction, resetPasswordAction | prisma, timely/sync, password-admin | Employee, Department, Role | `/management/employees` | `GET /api/management/employees`, `POST /api/management/timely/sync[/preview]`, `POST /api/management/employees/{id}/password` | ⬜ |
| `/management/employees/new` | createEmployeeAction | employees | Employee | `/management/employees/new` | `POST /api/management/employees` | ⬜ |
| `/management/employees/:id` | issueCodeAction, setRolesAction, setScopeAction, setManagerAction, setFlagsAction, deactivateAction, reactivateAction, resetPasswordAction, adminResetRightAction | employees, activation, password-admin | Employee, EmployeeRole, ManagerScope, EmployeeInvitation | `/management/employees/:id` | `GET/PATCH /api/management/employees/{id}`, `POST .../code`, `.../roles`, `.../scope`, `.../manager`, `.../flags`, `.../deactivate`, `.../reactivate`, `.../password`, `.../admin-reset-right` | ⬜ |
| `/management/permissions` | — | prisma | Role, EmployeeRole | `/management/permissions` | `GET /api/management/permissions` | ⬜ |
| `/management/tasks` | — | prisma | Task | `/management/tasks` | `GET /api/management/tasks` | ⬜ |
| `/management/audit-logs` | — | prisma | AuditLog, IntegrationLog | `/management/audit-logs` | `GET /api/management/audit-logs` | ⬜ |
| `/management/settings` | createDepartmentAction, runJobsAction, saveSystemSettingsAction; BTGT тохиргоо, btgtStudyAction, btgtPreviewAction | settings, env, btgt/config, btgt/explorer | SystemSetting, Department | `/management/settings` | `GET/PUT /api/management/settings`, `POST /api/management/departments`, `POST /api/management/jobs/run`, `POST /api/management/btgt/explorer/*` | ⬜ |

## 5. Notification Center

| Анхны route | Action | Service | Модель | React | PHP | Төлөв |
|---|---|---|---|---|---|---|
| `/management/notifications` | scheduleStatusAction, retryBatchAction, runScheduleNowAction | schedules | ScheduledNotification(+Recipient), Notification | `/management/notifications` | `GET /api/management/schedules`, `POST /api/management/schedules/{id}/status`, `/run-now`, `POST /api/management/notifications/batches/{id}/retry` | ⬜ |
| `/management/notifications/new` | sendNotificationAction, composerTestPushAction | schedules.sendNow/createSchedule, composerAudience | + Inbox, Push | `/management/notifications/new` | `POST /api/management/notifications/send`, `POST /api/management/schedules`, `GET /api/management/notifications/audience`, `POST /api/management/notifications/test-push` | ⬜ |
| `/management/notifications/:id/edit` | updateScheduleAction | updateSchedule | | `.../:id/edit` | `PUT /api/management/schedules/{id}` | ⬜ |
| `/management/notifications/rules` | saveEventRuleAction | rules | SystemSetting | `.../rules` | `GET/PUT /api/management/notification-rules[/{event}]` | ⬜ |
| `/management/notifications/devices` | adminRevokeDeviceAction | webpush | PushSubscription | `.../devices` | `GET /api/management/push-devices`, `DELETE .../{id}` | ⬜ |
| `/management/notifications/history` | retryBatchAction, retryNotificationAction | outbox | Notification, InboxNotification | `.../history` | `GET /api/management/notifications/history[?batch=]`, `POST .../{id}/retry` | ⬜ |

## 6. Timely

| Анхны | Action | Service | React | PHP | Төлөв |
|---|---|---|---|---|---|
| `/management/timely` | testConnectionAction, syncEmployeesAction, previewSyncAction, attendanceSummaryAction, checkAttendanceAction, saveSyncSettingsAction, activate/deactivateNotificationsAction, setTestModeAction, setAllowlistAction, sendTestNotificationAction, resumeQueueAction, saveAutomationRuleAction, previewAutomationAction | timely/client, service, sync, sync-preview, mock, automation/attendance | `/management/timely` | `/api/management/timely/*` | `Integrations\Timely\*` | ⬜ |
| **Шинэ:** ирцийн зөрчлийн автомат сануулга (D3: зөвхөн PHP) | — | — | `/management/timely` доторх хэсэг | `/api/management/attendance-compliance/*` | `Automation\AttendanceCompliance\*` | ⬜ ⚠ F/G/H боломжгүй |

## 7. BTGT, борлуулалтын шинжилгээ

| Анхны | Action / route | Service | React | PHP | Төлөв |
|---|---|---|---|---|---|
| `/management/sales-analytics` | btgt.ts (21 action) | btgt/analytics, classify, store, sync, client, http, parse, crypto, numbers, urls, permissions | `/management/sales-analytics` | `/api/management/btgt/*` | ⬜ |
| `/management/sales-analytics/invoices/:id` | — | analytics.invoiceDetail | `.../invoices/:id` | `GET /api/management/btgt/invoices/{id}` | ⬜ |
| `/api/management/sales-analytics/export` | route.ts | btgt/export (Excel stream) | — | `GET /api/management/sales-analytics/export` (PhpSpreadsheet) | ⬜ |
| `/api/management/sales-analytics/live-orders` | route.ts | BtgtClient | — | `GET /api/management/sales-analytics/live-orders` | ⬜ |

## 8. Ар талын ажил (scheduler → PHP cron)

| Ажил | Анхны | PHP | Төлөв |
|---|---|---|---|
| Мэдэгдлийн дараалал (Timely + Web Push) | scheduler.runJobs → outbox.dispatchNotifications | `cron/jobs.php` → `Notifications\Dispatcher` | ⬜ |
| Товлосон мэдэгдэл | processDueSchedules | `Notifications\ScheduleProcessor` | ⬜ |
| Хугацааны сануулга | queueDeadlineReminders | `Tasks\DeadlineReminders` | ⬜ |
| Ирцийн сануулга (одоо байгаа) | automation/attendance | `Automation\AttendanceReminders` | ⬜ |
| Timely ажилтны синк | timely/sync | `Integrations\Timely\EmployeeSync` | ⬜ |
| BTGT синк | btgt/sync | `Integrations\Btgt\SyncRunner` | ⬜ |
| **Шинэ:** TIMELY_ATTENDANCE_COMPLIANCE | — | `Automation\AttendanceCompliance\Job` | ⬜ |

## 9. Өгөгдлийн сан (38 модель)

Хүснэгт, баганын нэр **өөрчлөхгүй**. Prisma-гийн автоматаар бөглөдөг утгуудыг (`@default(cuid())`, `@default(uuid())`, `@updatedAt`) PHP repository-д гараар бөглөнө — дэлгэрэнгүй `docs/php-migration-decisions.md`.

## 10. Тест

Одоогийн 19 тест файлыг (183 тест) PHPUnit-д ижил сценариогоор хуулбарлана. Тест бүр тусдаа `_test` өгөгдлийн санд.
