<?php

declare(strict_types=1);

namespace App\Btgt;

/** Decimal-safe parsing of numbers shown in BTGT HTML (src/server/btgt/numbers.ts). */
final class Numbers
{
    /** "102,400" -> "102400", "1 234.50₮" -> "1234.5", "12,5" -> "12.5". null for empty/non-numeric. */
    public static function parseAmount(?string $raw): ?string
    {
        if ($raw === null) {
            return null;
        }
        $s = preg_replace('/[\s\x{00a0}\x{202f}]/u', '', $raw);
        $s = trim(preg_replace('/₮|MNT|төг\.?|ш\.?$/iu', '', $s));
        if ($s === '' || $s === '-' || $s === '—') {
            return null;
        }
        $neg = false;
        if (preg_match('/^\(.*\)$/u', $s)) {
            $neg = true;
            $s = substr($s, 1, -1);
        }
        if (str_starts_with($s, '-')) {
            $neg = !$neg;
            $s = substr($s, 1);
        }
        if (str_contains($s, ',') && str_contains($s, '.')) {
            $s = str_replace(',', '', $s);
        } elseif (str_contains($s, ',')) {
            $s = preg_match('/^\d{1,3}(,\d{3})+$/', $s) ? str_replace(',', '', $s) : preg_replace('/,/', '.', $s, 1);
        }
        if (!preg_match('/^\d+(\.\d+)?$/', $s) && !preg_match('/^\.\d+$/', $s)) {
            return null;
        }
        $d = Decimal::canon($s);
        return $neg && $d !== '0' ? Decimal::neg($d) : $d;
    }

    public static function parseQty(?string $raw): string
    {
        return self::parseAmount($raw) ?? '0';
    }

    /** DB numeric (string|int|float|null) -> float for display/Excel. */
    public static function num(mixed $v): float|int
    {
        if ($v === null) {
            return 0;
        }
        if (is_int($v) || is_float($v)) {
            return $v;
        }
        if (is_string($v) && is_numeric($v)) {
            return str_contains($v, '.') ? (float) $v : (int) $v;
        }
        return 0;
    }
}
