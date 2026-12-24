"use client";

import { useEffect, useRef, useState } from "react";
import { authorizeLiveExport } from "@/app/actions/btgt";
import { readOrderRange, facets, filterOrders, numericKeys, orderColumns, orderKeys, type CustomerOrder, type OrderFilters } from "@/lib/customer-orders";
import { liveWorkbook } from "@/lib/customer-orders-excel";
import { formatSyncTimestamp } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";

type Snapshot = { rows: CustomerOrder[]; from: string; to: string; at: string };
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const size = 50;

export function LiveOrders({ today, canExport }: { today: string; canExport: boolean }) {
  const current = useRef<AbortController | null>(null);
  const [range, setRange] = useState({ from: today, to: today });
  const [data, setData] = useState<Snapshot>();
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [minimum, setMinimum] = useState("");
  const [filters, setFilters] = useState<OrderFilters>({});
  const [page, setPage] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    current.current = controller;
    async function read() {
      try {
        const signal = controller.signal;
        const rows = await readOrderRange(range.from, range.to, async (from, to) => {
          for (;;) {
            signal.throwIfAborted();
            const res = await fetch("/api/management/sales-analytics/live-orders?" + new URLSearchParams({ from, to }), {
              cache: "no-store", signal,
            });
            if (res.status === 413) return null;
            if (res.status === 429) {
              signal.throwIfAborted();
              setProgress("Хүсэлтийн хязгаарт хүрлээ. Нэг минутын дараа автоматаар үргэлжилнэ.");
              await new Promise<void>((resolve, reject) => {
                const stop = () => { clearTimeout(timer); reject(signal.reason); };
                const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, 61000);
                signal.addEventListener("abort", stop, { once: true });
              });
              continue;
            }
            const result = await res.json();
            if (!res.ok) throw new Error(result.message || "GPS.mn холболтоо шалгана уу.");
            if (!Array.isArray(result.rows) || result.from !== from || result.to !== to) throw new Error("GPS.mn хариуг шалгана уу.");
            return result.rows;
          }
        }, (start, count) => {
          if (!signal.aborted) setProgress(`${start} — ${range.to} · ${count} захиалга уншлаа`);
        });
        if (signal.aborted) return;
        setData({ ...range, rows, at: new Date().toISOString() });
        setPage(0);
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error && e.name === "Error" ? e.message : "Жагсаалтыг уншиж чадсангүй. Дахин оролдоно уу.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void read();
    return () => controller.abort();
  }, [range]);

  const rows = filterOrders(data?.rows ?? [], search, filters, minimum);
  function reset() {
    setMinimum(""); setFilters({});
    setSearch("");
    setPage(0);
  }
  async function download() {
    if (!data || !rows.length) return;
    setSaving(true);
    setError("");
    try {
      if (!await authorizeLiveExport(data.from, data.to, rows.length)) return setError("Excel татах хүсэлт хэт олон байна. Түр хүлээнэ үү.");
      const buf = await liveWorkbook(rows);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      a.download = `GPS-orders-${data.from}_${data.to}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch {
      setError("Excel файл бэлтгэж чадсангүй. Эрхээ шалгаад дахин оролдоно уу.");
    } finally { setSaving(false); }
  }

  return <section aria-label="GPS.mn захиалгын жагсаалт" className="space-y-3">
    <form className="flex flex-wrap items-end gap-2" onSubmit={e => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      setProgress("");
      setLoading(true);
      setData(undefined);
      setError("");
      reset();
      setRange({ from: String(fd.get("from")), to: String(fd.get("to")) });
    }}>
      <label className="text-xs">Эхлэх огноо<Input type="date" name="from" defaultValue={today} max={today} required /></label>
      <label className="text-xs">Дуусах огноо<Input type="date" name="to" defaultValue={today} max={today} required /></label>
      <Button type="submit" disabled={loading || saving}>{loading ? "Уншиж байна…" : "GPS.mn-ээс шинэчлэх"}</Button>
      {loading && <Button type="button" variant="outline" onClick={() => {
        current.current?.abort();
        setLoading(false);
        setError("Уншилтыг зогсоолоо.");
      }}>Зогсоох</Button>}
      {canExport && <Button type="button" variant="outline" className="sm:ml-auto" disabled={!rows.length || saving} onClick={download}>
        {saving ? "Бэлтгэж байна…" : `Excel татах (${rows.length})`}
      </Button>}
    </form>
    {loading && <p role="status" className="text-xs text-muted-foreground">{progress || "GPS.mn-ээс уншиж байна…"}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {data && <>
      <p className="text-xs text-muted-foreground">{data.from} — {data.to} · Уншсан цаг {formatSyncTimestamp(data.at)} · GPS.mn-ээс шууд уншсан</p>
      <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-7">
        <label className="col-span-2 text-xs">Харилцагчийн нэр, код
          <Input type="search" value={search} placeholder="Хайх" onChange={e => { setSearch(e.target.value); setPage(0); }} />
        </label>
        {facets.map(key => <label key={key} className="min-w-0 text-xs">{orderColumns[key]}
          <select className="block h-10 w-full rounded-md border border-border bg-white px-2 text-sm" value={filters[key] ?? ""}
            onChange={e => { setFilters({ ...filters, [key]: e.target.value }); setPage(0); }}>
            <option value="">Бүгд</option>
            {[...new Set(data.rows.map(row => row[key]).filter(Boolean))].sort().map(value => <option key={value}>{value}</option>)}
          </select>
        </label>)}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2 text-xs">Доод дүн ₮
          <Input className="w-32" type="number" min="0" value={minimum} placeholder="Бүгд" onChange={e => { setMinimum(e.target.value); setPage(0); }} />
        </label>
        <strong>{rows.length} / {data.rows.length} захиалга</strong>
        <span>Захиалгын дүн {number.format(rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0))} ₮</span>
        <button type="button" className="text-primary underline" onClick={reset}>Шүүлт цэвэрлэх</button>
      </div>
      {!rows.length ? <p>Тохирох захиалга алга.</p> :
        <Table className="whitespace-nowrap tabular-nums">
          <THead><TR>{orderKeys.map(k => <TH key={k} className={numericKeys.has(k) ? "text-right" : ""}>{orderColumns[k]}</TH>)}</TR></THead>
          <TBody>{rows.slice(page * size, (page + 1) * size).map((row, i) =>
            <TR key={i}>{orderKeys.map(k => <TD key={k} className={numericKeys.has(k) ? "text-right" : ""}>
              {numericKeys.has(k) && row[k] && Number.isFinite(Number(row[k])) ? number.format(Number(row[k])) : row[k] || "—"}
            </TD>)}</TR>)}</TBody>
        </Table>}
      {rows.length > size && <div className="flex items-center justify-end gap-3">
        <Button variant="outline" size="sm" disabled={!page} onClick={() => setPage(page - 1)}>Өмнөх</Button>
        {page + 1} / {Math.ceil(rows.length / size)}
        <Button variant="outline" size="sm" disabled={(page + 1) * size >= rows.length} onClick={() => setPage(page + 1)}>Дараах</Button>
      </div>}
    </>}
  </section>;
}
