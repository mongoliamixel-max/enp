<?php

declare(strict_types=1);

namespace App\Btgt;

/**
 * Exact decimal arithmetic on canonical strings ("-1234.5"), so money is never
 * a float (replaces decimal.js / Prisma.Decimal). Pure PHP: no bcmath needed.
 * Canonical form = decimal.js toString() for these magnitudes: no exponent,
 * no trailing fractional zeros, "0" for zero.
 */
final class Decimal
{
    /** @return array{0:bool,1:string,2:string} [negative, integer digits, fraction digits] */
    private static function split(string $v): array
    {
        $v = trim($v);
        $neg = str_starts_with($v, '-');
        $v = ltrim($v, '+-');
        if (!preg_match('/^(\d*)(?:\.(\d*))?$/', $v, $m)) {
            throw new \InvalidArgumentException("Not a decimal: $v");
        }
        $int = ltrim($m[1], '0');
        $frac = rtrim($m[2] ?? '', '0');
        return [$neg && ($int !== '' || $frac !== ''), $int, $frac];
    }

    public static function canon(string $v): string
    {
        [$neg, $int, $frac] = self::split($v);
        $s = ($int === '' ? '0' : $int) . ($frac !== '' ? ".$frac" : '');
        return $neg ? "-$s" : $s;
    }

    public static function isZero(string $v): bool
    {
        return self::canon($v) === '0';
    }

    public static function neg(string $v): string
    {
        $c = self::canon($v);
        return $c === '0' ? '0' : (str_starts_with($c, '-') ? substr($c, 1) : "-$c");
    }

    /** Scaled integer digit string (no sign) with $scale fractional digits. */
    private static function scaled(string $int, string $frac, int $scale): string
    {
        $d = ltrim($int . str_pad($frac, $scale, '0'), '0');
        return $d === '' ? '0' : $d;
    }

    private static function cmpAbs(string $a, string $b): int
    {
        return strlen($a) <=> strlen($b) ?: strcmp($a, $b);
    }

    private static function addAbs(string $a, string $b): string
    {
        $r = '';
        $carry = 0;
        for ($i = strlen($a) - 1, $j = strlen($b) - 1; $i >= 0 || $j >= 0 || $carry; $i--, $j--) {
            $s = ($i >= 0 ? (int) $a[$i] : 0) + ($j >= 0 ? (int) $b[$j] : 0) + $carry;
            $r = ($s % 10) . $r;
            $carry = intdiv($s, 10);
        }
        return ltrim($r, '0') ?: '0';
    }

    /** $a >= $b */
    private static function subAbs(string $a, string $b): string
    {
        $r = '';
        $borrow = 0;
        for ($i = strlen($a) - 1, $j = strlen($b) - 1; $i >= 0; $i--, $j--) {
            $s = (int) $a[$i] - ($j >= 0 ? (int) $b[$j] : 0) - $borrow;
            $borrow = $s < 0 ? 1 : 0;
            $r = ($s + ($borrow ? 10 : 0)) . $r;
        }
        return ltrim($r, '0') ?: '0';
    }

    private static function unscale(string $digits, int $scale, bool $neg): string
    {
        $digits = str_pad($digits, $scale + 1, '0', STR_PAD_LEFT);
        $s = $scale ? substr($digits, 0, -$scale) . '.' . substr($digits, -$scale) : $digits;
        $c = self::canon($s);
        return $neg && $c !== '0' ? "-$c" : $c;
    }

    public static function add(string $a, string $b): string
    {
        [$na, $ia, $fa] = self::split($a);
        [$nb, $ib, $fb] = self::split($b);
        $scale = max(strlen($fa), strlen($fb));
        $x = self::scaled($ia, $fa, $scale);
        $y = self::scaled($ib, $fb, $scale);
        if ($na === $nb) {
            return self::unscale(self::addAbs($x, $y), $scale, $na);
        }
        $c = self::cmpAbs($x, $y);
        if ($c === 0) {
            return '0';
        }
        return $c > 0 ? self::unscale(self::subAbs($x, $y), $scale, $na) : self::unscale(self::subAbs($y, $x), $scale, $nb);
    }

    public static function mul(string $a, string $b): string
    {
        [$na, $ia, $fa] = self::split($a);
        [$nb, $ib, $fb] = self::split($b);
        $x = self::scaled($ia, $fa, strlen($fa));
        $y = self::scaled($ib, $fb, strlen($fb));
        $res = array_fill(0, strlen($x) + strlen($y), 0);
        for ($i = strlen($x) - 1; $i >= 0; $i--) {
            for ($j = strlen($y) - 1; $j >= 0; $j--) {
                $p = (int) $x[$i] * (int) $y[$j] + $res[$i + $j + 1];
                $res[$i + $j + 1] = $p % 10;
                $res[$i + $j] += intdiv($p, 10);
            }
        }
        $digits = ltrim(implode('', $res), '0') ?: '0';
        return self::unscale($digits, strlen($fa) + strlen($fb), $na !== $nb);
    }

    public static function eq(string $a, string $b): bool
    {
        return self::canon($a) === self::canon($b);
    }

    /** @param iterable<?string> $values */
    public static function sum(iterable $values): string
    {
        $acc = '0';
        foreach ($values as $v) {
            if ($v !== null) {
                $acc = self::add($acc, (string) $v);
            }
        }
        return $acc;
    }
}
