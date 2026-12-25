<?php

declare(strict_types=1);

use App\Controllers\AccountController;
use App\Controllers\AuthController;
use App\Controllers\BtgtController as B;
use App\Controllers\ComplianceController as C;
use App\Controllers\ManagementController as M;
use App\Controllers\NotificationsController as N;
use App\Controllers\PushController;
use App\Controllers\TimelyController as T;
use App\Controllers\WorkController;
use App\Http\Router;

/*
 * API route table. Options:
 *   auth: public | user (default) | manager | admin
 *   csrf: false = Origin check only
 *   allowForcedChange: usable while mustChangePassword is pending
 * Inventory and migration status: docs/php-migration-inventory.md
 */
return static function (Router $r): void {
    // ---- authentication (src/app/actions/auth.ts)
    $r->get('/api/auth/me', [AuthController::class, 'me'], ['auth' => 'public']);
    $r->post('/api/auth/login', [AuthController::class, 'login'], ['auth' => 'public']);
    $r->post('/api/auth/logout', [AuthController::class, 'logout'], ['allowForcedChange' => true]);
    $r->post('/api/auth/activate', [AuthController::class, 'activate'], ['auth' => 'public']);
    $r->post('/api/account/password', [AuthController::class, 'changePassword'], ['allowForcedChange' => true]);

    // ---- shell / account
    $r->get('/api/shell', [AccountController::class, 'shell']);
    $r->get('/api/account', [AccountController::class, 'account']);
    $r->get('/api/management/me', [AccountController::class, 'managementMe'], ['auth' => 'admin']);

    // ---- work: tasks, requests, inbox (src/app/(app)/*, actions/work.ts)
    $r->get('/api/home', [WorkController::class, 'home']);
    $r->get('/api/tasks', [WorkController::class, 'tasks']);
    $r->post('/api/tasks', [WorkController::class, 'createTask']);
    $r->get('/api/tasks/new-form', [WorkController::class, 'taskNewForm']);
    $r->get('/api/tasks/{id}', [WorkController::class, 'task']);
    $r->post('/api/tasks/{id}', [WorkController::class, 'updateTask']);
    $r->get('/api/tasks/{id}/edit-form', [WorkController::class, 'taskEditForm']);
    $r->post('/api/tasks/{id}/cancel', [WorkController::class, 'cancelTask']);
    $r->post('/api/assignments/{id}/status', [WorkController::class, 'changeStatus']);
    $r->post('/api/assignments/{id}/review', [WorkController::class, 'review']);
    $r->get('/api/requests', [WorkController::class, 'requests']);
    $r->post('/api/requests', [WorkController::class, 'createRequest']);
    $r->get('/api/requests/form', [WorkController::class, 'requestForm']);
    $r->post('/api/requests/{id}/decide', [WorkController::class, 'decideRequest']);
    $r->post('/api/requests/{id}/cancel', [WorkController::class, 'cancelRequest']);
    $r->get('/api/notifications', [WorkController::class, 'inbox']);
    $r->post('/api/notifications/read-all', [WorkController::class, 'markAllRead']);
    $r->post('/api/notifications/{id}/read', [WorkController::class, 'markRead']);
    // ---- employee Web Push devices (actions/push.ts)
    $r->post('/api/push/subscribe', [PushController::class, 'subscribe']);
    $r->post('/api/push/unsubscribe', [PushController::class, 'unsubscribe']);
    $r->post('/api/push/test', [PushController::class, 'test']);
    $r->post('/api/push/devices/{id}/revoke', [PushController::class, 'revokeDevice']);

    // ---- management (SYSTEM_ADMIN): src/app/management/*, actions/admin.ts, actions/password.ts
    $admin = ['auth' => 'admin'];
    $r->get('/api/management/dashboard', [M::class, 'dashboard'], $admin);
    $r->get('/api/management/employees', [M::class, 'employees'], $admin);
    $r->post('/api/management/employees', [M::class, 'createEmployee'], $admin);
    $r->get('/api/management/employees/{id}', [M::class, 'employee'], $admin);
    $r->post('/api/management/employees/{id}/code', [M::class, 'issueCode'], $admin);
    $r->post('/api/management/employees/{id}/roles', [M::class, 'setRoles'], $admin);
    $r->post('/api/management/employees/{id}/scope', [M::class, 'setScope'], $admin);
    $r->post('/api/management/employees/{id}/manager', [M::class, 'setManager'], $admin);
    $r->post('/api/management/employees/{id}/flags', [M::class, 'setFlags'], $admin);
    $r->post('/api/management/employees/{id}/deactivate', [M::class, 'deactivate'], $admin);
    $r->post('/api/management/employees/{id}/reactivate', [M::class, 'reactivate'], $admin);
    $r->post('/api/management/employees/{id}/reset-password', [M::class, 'resetPassword'], $admin);
    $r->post('/api/management/employees/{id}/admin-reset-right', [M::class, 'adminResetRight'], $admin);
    $r->get('/api/management/departments', [M::class, 'departmentList'], $admin);
    $r->post('/api/management/departments', [M::class, 'createDepartment'], $admin);
    $r->get('/api/management/permissions', [M::class, 'permissions'], $admin);
    $r->get('/api/management/audit-logs', [M::class, 'auditLogs'], $admin);
    $r->get('/api/management/settings', [M::class, 'settings'], $admin);
    $r->post('/api/management/settings', [M::class, 'saveSettings'], $admin);
    $r->post('/api/management/jobs/run', [M::class, 'runJobs'], $admin);
    $r->get('/api/management/tasks', [M::class, 'tasks'], $admin);

    // ---- management → Timely
    $r->get('/api/management/timely', [T::class, 'page'], $admin);
    $r->post('/api/management/timely/test', [T::class, 'test'], $admin);
    $r->post('/api/management/timely/sync', [T::class, 'sync'], $admin);
    $r->post('/api/management/timely/sync-preview', [T::class, 'syncPreview'], $admin);
    $r->post('/api/management/timely/attendance-summary', [T::class, 'attendanceSummary'], $admin);
    $r->post('/api/management/timely/check-attendance', [T::class, 'checkAttendance'], $admin);
    $r->post('/api/management/timely/sync-settings', [T::class, 'syncSettings'], $admin);
    $r->post('/api/management/timely/notifications/activate', [T::class, 'activate'], $admin);
    $r->post('/api/management/timely/notifications/deactivate', [T::class, 'deactivate'], $admin);
    $r->post('/api/management/timely/test-mode', [T::class, 'testMode'], $admin);
    $r->post('/api/management/timely/allowlist', [T::class, 'allowlist'], $admin);
    $r->post('/api/management/timely/test-notification', [T::class, 'testNotification'], $admin);
    $r->post('/api/management/notifications/outbox/{id}/retry', [T::class, 'retryNotification'], $admin);
    $r->post('/api/management/notifications/batches/{id}/retry', [T::class, 'retryBatch'], $admin);
    $r->post('/api/management/notifications/resume-queue', [T::class, 'resumeQueue'], $admin);
    $r->post('/api/management/automation/{key}', [T::class, 'saveRule'], $admin);
    $r->post('/api/management/automation/{key}/preview', [T::class, 'previewRule'], $admin);

    // ---- management → attendance compliance (PHP only; Timely is read, never written)
    $r->get('/api/management/compliance', [C::class, 'page'], $admin);
    $r->post('/api/management/compliance/schedules', [C::class, 'saveSchedule'], $admin);
    $r->post('/api/management/compliance/schedules/{id}/toggle', [C::class, 'toggleSchedule'], $admin);
    $r->post('/api/management/compliance/assign', [C::class, 'assign'], $admin);
    $r->post('/api/management/compliance/settings', [C::class, 'saveSettings'], $admin);
    $r->post('/api/management/compliance/preview', [C::class, 'preview'], $admin);

    // ---- management → Notification Center
    $r->get('/api/management/notifications', [N::class, 'center'], $admin);
    $r->get('/api/management/notifications/new-form', [N::class, 'newForm'], $admin);
    $r->get('/api/management/notifications/history', [N::class, 'history'], $admin);
    $r->get('/api/management/notifications/rules', [N::class, 'rules'], $admin);
    $r->get('/api/management/notifications/devices', [N::class, 'devices'], $admin);
    $r->get('/api/management/notifications/schedules/{id}', [N::class, 'editForm'], $admin);
    $r->post('/api/management/notifications/send', [N::class, 'send'], $admin);
    $r->post('/api/management/notifications/schedules/{id}', [N::class, 'updateSchedule'], $admin);
    $r->post('/api/management/notifications/schedules/{id}/status', [N::class, 'scheduleStatus'], $admin);
    $r->post('/api/management/notifications/schedules/{id}/run', [N::class, 'runSchedule'], $admin);
    $r->post('/api/management/notifications/rules/{event}', [N::class, 'saveRule'], $admin);
    $r->post('/api/management/notifications/test-push', [N::class, 'testPush'], $admin);
    $r->post('/api/management/notifications/devices/{id}/revoke', [N::class, 'revokeDevice'], $admin);

    // ---- management → sales analytics / BTGT (all btgt.* permissions = SYSTEM_ADMIN)
    $r->get("/api/management/sales-analytics", [B::class, "page"], $admin);
    $r->get("/api/management/sales-analytics/live-orders", [B::class, "liveOrders"], $admin);
    $r->get("/api/management/sales-analytics/export", [B::class, "export"], $admin);
    $r->get("/api/management/sales-analytics/invoices/{id}", [B::class, "invoice"], $admin);
    $r->post("/api/management/btgt/test", [B::class, "test"], $admin);
    $r->post("/api/management/btgt/connect", [B::class, "connectAction"], $admin);
    $r->post("/api/management/btgt/reconnect", [B::class, "reconnect"], $admin);
    $r->post("/api/management/btgt/disconnect", [B::class, "disconnect"], $admin);
    $r->post("/api/management/btgt/settings", [B::class, "saveSettings"], $admin);
    $r->post("/api/management/btgt/sync/start", [B::class, "startSync"], $admin);
    $r->post("/api/management/btgt/sync/cancel", [B::class, "cancelSync"], $admin);
    $r->post("/api/management/btgt/sync/retry", [B::class, "retrySync"], $admin);
    $r->get("/api/management/btgt/sync/jobs/{id}", [B::class, "jobProgress"], $admin);
    $r->post("/api/management/btgt/channels/create", [B::class, "createChannel"], $admin);
    $r->post("/api/management/btgt/channels/rename", [B::class, "renameChannel"], $admin);
    $r->post("/api/management/btgt/channels/delete", [B::class, "deleteChannel"], $admin);
    $r->post("/api/management/btgt/departments/create", [B::class, "createDepartment"], $admin);
    $r->post("/api/management/btgt/departments/toggle", [B::class, "toggleDepartment"], $admin);
    $r->post("/api/management/btgt/employees/assign", [B::class, "assignEmployees"], $admin);
    $r->post("/api/management/btgt/employees/unassign", [B::class, "deleteEmployeeAssignment"], $admin);
    $r->post("/api/management/btgt/employees/map", [B::class, "mapEmployee"], $admin);
    $r->post("/api/management/btgt/customers/assign", [B::class, "assignCustomers"], $admin);
    $r->post("/api/management/btgt/customers/unassign", [B::class, "deleteCustomerAssignment"], $admin);
    $r->post("/api/management/btgt/products/brand", [B::class, "setBrand"], $admin);
    $r->post("/api/management/btgt/live-export/authorize", [B::class, "authorizeLiveExport"], $admin);
    $r->post("/api/management/btgt/explorer/study", [B::class, "study"], $admin);
    $r->post("/api/management/btgt/explorer/preview", [B::class, "preview"], $admin);

    // Notification deep link (not under /api; handles its own session redirect)
    $r->get('/n/{id}', [WorkController::class, 'openNotification'], ['auth' => 'public']);
};
