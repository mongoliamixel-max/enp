import { Sheet } from "@/components/ui/sheet";
import { Button, LinkButton } from "@/components/ui/button";
import { Icon } from "@/components/icons";

export type FilterField =
  | { type: "search"; name: string; label: string; value: string; placeholder?: string }
  | { type: "select"; name: string; label: string; value: string; options: { value: string; label: string }[] }
  | { type: "date"; name: string; label: string; value: string };

const control = "min-h-11 w-full rounded-[var(--radius-md)] border border-input bg-white px-3 text-[15px] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

function Fields({ fields, idPrefix }: { fields: FilterField[]; idPrefix: string }) {
  return (
    <>
      {fields.map((f) => (
        <label key={f.name} className="block min-w-0" htmlFor={`${idPrefix}-${f.name}`}>
          <span className="mb-1 block text-sm font-semibold text-muted-foreground">{f.label}</span>
          {f.type === "select" ? (
            <select id={`${idPrefix}-${f.name}`} name={f.name} defaultValue={f.value} className={control}>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : (
            <input id={`${idPrefix}-${f.name}`} name={f.name} type={f.type} defaultValue={f.value} placeholder={f.type === "search" ? f.placeholder : undefined} className={control} />
          )}
        </label>
      ))}
    </>
  );
}

/**
 * GET filter form (works without JavaScript, results are bookmarkable).
 * Desktop: one inline row. Phone: a "Шүүлтүүр" button opening a bottom sheet.
 */
export function FilterBar({ action, fields, active }: { action: string; fields: FilterField[]; active: number }) {
  return (
    <>
      <form action={action} method="get" className="mb-4 hidden items-end gap-3 rounded-[var(--radius-lg)] border border-border bg-white p-3 md:flex" role="search">
        <div className="grid flex-1 gap-3" style={{ gridTemplateColumns: `repeat(${Math.min(fields.length, 5)}, minmax(0, 1fr))` }}>
          <Fields fields={fields} idPrefix="d" />
        </div>
        <Button type="submit" variant="default" size="sm">
          Шүүх
        </Button>
        {active > 0 && (
          <LinkButton href={action} variant="ghost" size="sm">
            Цэвэрлэх
          </LinkButton>
        )}
      </form>
      <div className="mb-4 flex gap-2 md:hidden">
        <Sheet
          trigger={
            <>
              <Icon name="search" size={18} /> Хайх, шүүх{active > 0 ? ` (${active})` : ""}
            </>
          }
          triggerClassName="flex-1"
          title="Хайх, шүүх"
        >
          <form action={action} method="get" className="space-y-3" role="search">
            <Fields fields={fields} idPrefix="m" />
            <Button type="submit" className="w-full">
              Харуулах
            </Button>
          </form>
        </Sheet>
        {active > 0 && (
          <LinkButton href={action} variant="outline">
            Цэвэрлэх
          </LinkButton>
        )}
      </div>
    </>
  );
}
