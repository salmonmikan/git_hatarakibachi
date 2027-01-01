import { useState } from "react";
import { Outlet } from "react-router-dom";
import { useAdminCtx } from "../hooks/useAdminCtx";
import PagedRecords from "../components/PagedRecords";
import { RecordLink } from "../components/RecordList";

export default function AdminUpdateInfo() {
    const [query, setQuery] = useState("");
    const ctx = useAdminCtx();
    const { data, error, loading } = ctx.lists.updates;


    if (error) return <div className="admin-view">Error: {error}</div>;

    const search = query.trim().toLowerCase();
    const rows = data.filter((d) =>
        [d.update_date, d.update_title, d.categories].join(" ").toLowerCase().includes(search)
    );
    return (
        <>
            {loading && <div role="status">読み込み中…</div>}
            <PagedRecords
                title="更新情報"
                rows={rows}
                fields={[
                    { label: "更新日", value: (row) => row.update_date },
                    { label: "タイトル", value: (row) => row.update_title },
                    { label: "カテゴリ", value: (row) => String(row.categories ?? "") },
                ]}
                controls={<input type="search" aria-label="更新情報を検索" placeholder="検索" value={query} onChange={(e) => setQuery(e.target.value)} />}
            >
                {(visible) => visible.map((d) => {
                    const title = d.update_title || `update#${d.id}`;
                    const date = d.update_date || "no date";
                    const category = Array.isArray(d.categories) ? d.categories.join(", ") : d.categories;

                    return (
                        <RecordLink key={d.id} id={d.id}>
                            <span className="records__body">
                                <small>{date}&emsp;{category}</small>
                                <b>{title}</b>
                            </span>
                        </RecordLink>
                    );
                })}
            </PagedRecords>

            <Outlet context={ctx} />
        </>
    );
}
