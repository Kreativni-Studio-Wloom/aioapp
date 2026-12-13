import { ArrowUpRight } from "lucide-react";
import type { GenericTable } from "@/lib/sis/parse/misc";
import { docHref } from "../_lib/fmt";

/** SIS table as a real table on desktop and as label: value cards on mobile. `docs` turns row links into PDF-proxy links. */
export function DataTable({ table, docs = false }: { table: GenericTable; docs?: boolean }) {
  const rows = table.rows;
  const links = (r: GenericTable["rows"][number]) =>
    docs
      ? r.links.map((l, i) => (
          <a key={i} href={docHref(l.href)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-sm underline underline-offset-4 md:min-h-0">
            {l.text || "Stáhnout"}
            <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
        ))
      : null;
  return (
    <>
      <div className="hidden overflow-x-auto rounded-2xl bg-card md:block">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              {table.headers.map((h, i) => (
                <th key={i} className="px-4 py-2.5 font-medium">
                  {h}
                </th>
              ))}
              {docs && <th className="px-4 py-2.5" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri} className="border-b border-line last:border-0">
                {table.headers.map((_, ci) => (
                  <td key={ci} className="num px-4 py-2.5 align-top">
                    {r.cells[ci]}
                  </td>
                ))}
                {docs && <td className="px-4 py-2.5 align-top">{links(r)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="space-y-2 md:hidden">
        {rows.map((r, ri) => (
          <div key={ri} className="rounded-2xl bg-card p-4">
            <dl className="space-y-1 text-sm">
              {table.headers.map((h, ci) =>
                r.cells[ci] ? (
                  <div key={ci} className="flex justify-between gap-4">
                    <dt className="shrink-0 text-muted">{h}</dt>
                    <dd className="num min-w-0 text-right">{r.cells[ci]}</dd>
                  </div>
                ) : null,
              )}
            </dl>
            {docs && r.links.length > 0 && <div className="mt-2 flex flex-wrap gap-x-4 border-t border-line pt-1">{links(r)}</div>}
          </div>
        ))}
      </div>
    </>
  );
}
