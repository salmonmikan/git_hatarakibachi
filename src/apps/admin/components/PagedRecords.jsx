import { useState } from "react";
import { RecordList } from "./RecordList";

const collator = new Intl.Collator("ja", { numeric: true });

export default function PagedRecords({ title, rows, controls, fields, children }) {
    const [sort, setSort] = useState("0-desc");
    const [size, setSize] = useState(25);
    const [page, setPage] = useState(1);
    const [field, order] = sort.split("-");
    const value = fields[field].value;
    const sorted = [...rows].sort((a, b) => {
        const left = value(a);
        const right = value(b);
        if (!left || !right) return Number(!left) - Number(!right);
        return collator.compare(left, right) * (order === "asc" ? 1 : -1);
    });
    const pages = Math.max(1, Math.ceil(rows.length / size));
    const current = Math.min(page, pages);
    const start = (current - 1) * size;
    const end = Math.min(start + size, rows.length);

    return (
        <RecordList title={title} count={rows.length} controls={
            <div className="records__filters" onChange={() => setPage(1)}>
                {controls}
                <select aria-label="並び順" value={sort} onChange={(e) => setSort(e.target.value)}>
                    {fields.map(({ label }, i) => ["asc", "desc"].map((direction) => {
                        const key = i + "-" + direction;
                        const suffix = i === 0 ? (direction === "asc" ? "古い順" : "新しい順")
                            : (direction === "asc" ? "昇順" : "降順");
                        return <option key={key} value={key}>{label}（{suffix}）</option>;
                    }))}
                </select>
            </div>
        }>
            {children(sorted.slice(start, end))}
            <nav className="records__pager" aria-label={title + "のページ送り"}>
                <select aria-label="表示件数" value={size} onChange={(e) => {
                    setSize(Number(e.target.value));
                    setPage(1);
                }}>
                    {[10, 25, 50].map((n) => <option key={n} value={n}>{n}件ずつ</option>)}
                </select>
                <span aria-live="polite">{rows.length ? start + 1 : 0}–{end} / {rows.length}件</span>
                <div>
                    <button type="button" disabled={current <= 1} onClick={() => setPage(current - 1)}>前へ</button>
                    <span>{current} / {pages}</span>
                    <button type="button" disabled={current >= pages} onClick={() => setPage(current + 1)}>次へ</button>
                </div>
            </nav>
        </RecordList>
    );
}
