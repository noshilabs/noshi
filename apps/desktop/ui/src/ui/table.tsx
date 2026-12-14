// ni-desktop-ui — the data table every list uses: TanStack Table for columns and sorting, TanStack Virtual for long
// lists (only the rows in view are in the DOM), real <table> semantics, sticky headers, a selected row, and the
// keyboard: ↑/↓ move between rows, Enter opens one. Columns can drop out at phone width.

import {
  type ColumnDef, flexRender, getCoreRowModel, getSortedRowModel, type Row, type SortingState, useReactTable,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { type KeyboardEvent, type ReactNode, useMemo, useRef, useState } from 'react';
import { cn } from './cn';
import { useNarrow } from './hooks';
import { Glyph } from './icons/glyphs';

declare module '@tanstack/react-table' {
  // oxlint-disable-next-line no-unused-vars
  interface ColumnMeta<TData, TValue> {
    align?: 'right';
    /** A CSS width: "120px", "18%". Columns without one share the rest. */
    width?: string;
    /** Left out at phone width. */
    wide?: boolean;
    muted?: boolean;
  }
}

export interface DataTableProps<T> {
  data: T[];
  /** Column value types vary per column. */
  columns: ColumnDef<T, any>[];
  getRowId: (row: T) => string;
  label: string;
  selectedId?: string | null;
  onOpen?: (row: T) => void;
  /** Rendered as the only row when there is no data. */
  empty?: ReactNode;
  loading?: boolean;
  dense?: boolean;
  /** Render only the rows in view: for lists that can be long. */
  virtual?: boolean;
  initialSort?: SortingState;
  className?: string;
}

export function DataTable<T>({
  data, columns, getRowId, label, selectedId, onOpen, empty, loading, dense, virtual, initialSort, className,
}: DataTableProps<T>) {
  const narrow = useNarrow();
  const [sorting, setSorting] = useState<SortingState>(initialSort ?? []);
  const visible = useMemo(() => (narrow ? columns.filter((c) => !c.meta?.wide) : columns), [columns, narrow]);
  const table = useReactTable({
    data,
    columns: visible,
    state: { sorting },
    onSortingChange: setSorting,
    getRowId,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });
  const rows = table.getRowModel().rows;
  const wrap = useRef<HTMLDivElement>(null);
  const rowHeight = dense ? 28 : 32;
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => wrap.current,
    estimateSize: () => rowHeight,
    overscan: 14,
    enabled: !!virtual,
  });
  const items = virtual ? virtualizer.getVirtualItems() : null;
  const padTop = items && items.length ? items[0]!.start : 0;
  const padBottom = items && items.length ? virtualizer.getTotalSize() - items[items.length - 1]!.end : 0;
  const shown: Row<T>[] = items ? items.map((i) => rows[i.index]!) : rows;
  const [focusId, setFocusId] = useState<string | null>(null);
  const tabbableId = focusId ?? selectedId ?? rows[0]?.id ?? null;

  const focusRow = (index: number) => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, index))];
    if (!row) return;
    setFocusId(row.id);
    if (virtual) virtualizer.scrollToIndex(rows.indexOf(row), { align: 'auto' });
    requestAnimationFrame(() => {
      wrap.current?.querySelector<HTMLTableRowElement>(`tr[data-row-id="${CSS.escape(row.id)}"]`)?.focus();
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTableRowElement>) => {
    const id = (e.target as HTMLElement).closest('tr')?.dataset.rowId;
    const index = rows.findIndex((r) => r.id === id);
    if (index < 0) return;
    if (e.key === 'ArrowDown' || e.key === 'j') {
      e.preventDefault();
      focusRow(index + 1);
    } else if (e.key === 'ArrowUp' || e.key === 'k') {
      e.preventDefault();
      focusRow(index - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusRow(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusRow(rows.length - 1);
    } else if ((e.key === 'Enter' || e.key === ' ') && onOpen) {
      e.preventDefault();
      onOpen(rows[index]!.original);
    }
  };

  return (
    <div className={cn('table-wrap', className)} ref={wrap}>
      <table className={cn('table', dense && 'table--dense')} aria-label={label} aria-rowcount={rows.length + 1}>
        <colgroup>
          {table.getVisibleLeafColumns().map((c) => (
            <col key={c.id} style={c.columnDef.meta?.width ? { width: c.columnDef.meta.width } : undefined} />
          ))}
        </colgroup>
        <thead>
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id}>
              {hg.headers.map((h) => {
                const meta = h.column.columnDef.meta;
                const sort = h.column.getIsSorted();
                const canSort = h.column.getCanSort() && h.column.columnDef.enableSorting !== false;
                return (
                  <th
                    key={h.id}
                    scope="col"
                    className={cn(meta?.align === 'right' && 'is-num')}
                    aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined}
                  >
                    {h.isPlaceholder ? null : canSort ? (
                      <button type="button" className="table__sort" onClick={h.column.getToggleSortingHandler()}>
                        {flexRender(h.column.columnDef.header, h.getContext())}
                        {sort === 'asc' ? <Glyph name="up" /> : sort === 'desc' ? <Glyph name="down" /> : null}
                      </button>
                    ) : (
                      flexRender(h.column.columnDef.header, h.getContext())
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {loading &&
            Array.from({ length: 6 }, (_, i) => (
              <tr key={`s${i}`}>
                {visible.map((_c, j) => (
                  <td key={j} aria-hidden="true">
                    <span className="skeleton" style={{ width: `${[64, 48, 72, 40, 56][(i + j) % 5]}%` }} />
                  </td>
                ))}
              </tr>
            ))}
          {!loading && rows.length === 0 && (
            <tr className="table__empty">
              <td colSpan={visible.length}>{empty ?? 'Nothing here yet.'}</td>
            </tr>
          )}
          {padTop > 0 && (
            <tr className="table__spacer" aria-hidden="true">
              <td colSpan={visible.length} style={{ height: padTop }} aria-hidden="true" />
            </tr>
          )}
          {!loading &&
            shown.map((row) => {
              const interactive = !!onOpen;
              return (
                <tr
                  key={row.id}
                  data-row-id={row.id}
                  data-interactive={interactive}
                  aria-current={selectedId === row.id ? 'true' : undefined}
                  tabIndex={interactive ? (row.id === tabbableId ? 0 : -1) : undefined}
                  onClick={interactive ? () => {
                    setFocusId(row.id);
                    onOpen!(row.original);
                  } : undefined}
                  onFocus={() => setFocusId(row.id)}
                  onKeyDown={interactive ? onKeyDown : undefined}
                >
                  {row.getVisibleCells().map((cell) => {
                    const meta = cell.column.columnDef.meta;
                    return (
                      <td key={cell.id} className={cn(meta?.align === 'right' && 'is-num', meta?.muted && 'is-muted')}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          {padBottom > 0 && (
            <tr className="table__spacer" aria-hidden="true">
              <td colSpan={visible.length} style={{ height: padBottom }} aria-hidden="true" />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
