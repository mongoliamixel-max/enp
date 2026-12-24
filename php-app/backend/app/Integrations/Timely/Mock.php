<?php

declare(strict_types=1);

namespace App\Integrations\Timely;

use App\Support\Clock;

/**
 * MOCK Timely service (src/server/timely/mock.ts) — used when no API key is
 * configured (or TIMELY_MOCK=true). Every name is labelled "(туршилт)";
 * nothing touches the network and no real notification is ever sent.
 */
final class Mock
{
    public const COMPANY = ['id' => 0, 'name' => 'Туршилтын байгууллага (MOCK)'];

    private static array $seenKeys = [];
    private static int $nextId = 1;
    private static array $quota = ['sends' => ['limit' => 100, 'remaining' => 100], 'broadcasts' => ['limit' => 5, 'remaining' => 5], 'resetsAt' => ''];
    /** @var array<string,array|string> */
    private static array $days = [];

    public static function divisions(): array
    {
        return [['id' => 9001, 'name' => 'Борлуулалт (туршилт)'], ['id' => 9002, 'name' => 'Санхүү (туршилт)'], ['id' => 9003, 'name' => 'Агуулах (туршилт)']];
    }

    public static function workers(): array
    {
        [$a, $b, $c] = self::divisions();
        $w = fn ($id, $f, $pos, $div) => ['workerId' => $id, 'firstName' => $f, 'lastName' => 'Туршилт', 'phone' => null, 'position' => $pos, 'employmentStatus' => 'Үндсэн', 'division' => $div];
        return [
            $w(900001, 'Болд', 'Борлуулалтын менежер', $a),
            $w(900002, 'Сараа', 'Борлуулагч', $a),
            $w(900003, 'Дорж', 'Борлуулагч', $a),
            $w(900004, 'Оюун', 'Нягтлан бодогч', $b),
            $w(900005, 'Ганаа', 'Агуулахын ажилтан', $c),
        ];
    }

    public static function employees(): array
    {
        return ['workers' => self::workers(), 'invalid' => 0];
    }

    /** Behaves like POST /notifications (idempotency, unmatched, quota) without sending anything. */
    public static function send(array $input): array
    {
        if (isset(self::$seenKeys[$input['idempotencyKey']])) {
            return ['ok' => true, 'notificationId' => self::$seenKeys[$input['idempotencyKey']], 'recipientCount' => 0, 'unmatchedWorkerIds' => [], 'duplicate' => true, 'quota' => self::$quota];
        }
        $known = array_flip(array_column(self::workers(), 'workerId'));
        $unmatched = array_values(array_filter($input['workerIds'], fn ($id) => !isset($known[$id])));
        if (count($unmatched) === count($input['workerIds'])) {
            return ['ok' => false, 'httpStatus' => 422, 'kind' => 'no_match', 'message' => 'Мэдэгдэл хүлээн авах идэвхтэй ажилтан олдсонгүй (MOCK)', 'unmatchedWorkerIds' => $unmatched];
        }
        $id = self::$nextId++;
        self::$seenKeys[$input['idempotencyKey']] = $id;
        self::$quota['sends']['remaining'] = max(0, self::$quota['sends']['remaining'] - 1);
        return ['ok' => true, 'notificationId' => $id, 'recipientCount' => count($input['workerIds']) - count($unmatched), 'unmatchedWorkerIds' => $unmatched, 'duplicate' => false, 'quota' => self::$quota];
    }

    /** Tests: set exact attendance for a worker/day ("missing" | "error" | partial day). */
    public static function setDay(int $workerId, string $date, array|string $day): void
    {
        self::$days["$workerId:$date"] = $day;
    }

    public static function reset(): void
    {
        self::$days = [];
        self::$seenKeys = [];
        self::$nextId = 1;
        self::$quota['sends']['remaining'] = 100;
    }

    public static function attendance(int $workerId, string $from, string $to): array
    {
        $days = [];
        // One entry per day of the range (max 31); a day set to 'missing' is left out.
        for ($d = $from, $i = 0; $d <= $to && $i < 31; $d = Clock::addDays($d, 1), $i++) {
            $v = self::$days["$workerId:$d"] ?? null;
            if ($v === 'error') {
                throw new TimelyError('MOCK: Timely түр алдаа', 503, 'server');
            }
            if ($v !== 'missing') {
                $days[] = array_merge(['date' => $d, 'clockIn' => null, 'clockOut' => null, 'requests' => 'none'], is_array($v) ? $v : []);
            }
        }
        return ['workerId' => $workerId, 'days' => $days, 'invalid' => 0];
    }

    public static function requestTypes(): array
    {
        return [
            ['id' => 1, 'code' => 'mock_leave', 'name' => 'Чөлөө (туршилт)', 'groupCode' => 'unworked'],
            ['id' => 2, 'code' => 'mock_remote', 'name' => 'Зайнаас ажиллах (туршилт)', 'groupCode' => 'worked'],
        ];
    }
}
